import type { Account, Transaction } from '@/types'
import { toMajor, toMinor } from '@/lib/utils/money'
import { findRefundSignFixes } from '@/lib/utils/refund-installments'
import { addMonthsIso } from './classify'
import { merchantKey } from './merchant'
import type { ParsedStatement, StatementLine } from './statement'

/* ── Kart farkını açıklama ───────────────────────────────────────────────────
   Kart borcu bankanın ekstresiyle tutmadığında (bank-diff.ts) farkın NEREDEN
   geldiğini bulur. SAF: ekstre + kayıtlar → nedenler listesi.

   Fark iki parçaya ayrılır:
   • Önceki dönemlerden gelen: bankanın devrettiği borç (dönem borcu − bu
     dönemin satırları) ↔ sistemde önceki kesim tarihindeki borç.
   • Bu dönemde oluşan: ekstre satırları ↔ sistemde (önceki kesim, bu kesim]
     arasındaki kayıtlar. Satırlar kayıtlarla etkisi birebir aynı olanlardan
     başlayarak eşleştirilir; artakalanlar nedenlere çevrilir:
       – ters yönde / farklı tutarda girilmiş kayıt (aynı yer, yakın tarih),
       – iki kez girilmiş kayıt (eşleşmiş bir kaydın birebir ikizi),
       – kaymış taksit (bankanın bu ekstreye yazdığı taksit sistemde sonraki
         döneme düşmüş ya da tersi),
       – eksik satır (ekstrede var, sistemde yok),
       – fazla kayıt (sistemde var, ekstrede yok).
   Önceki dönem parçası için geçmişte bilinen bozulmalar (işareti karışık
   taksitli iade) aranır; kalanı "önceki dönemlerden" diye tek satırda söylenir.

   Etki (impact) hep "sistemde fazla" yönündedir: + sistem borcu bankanınkinden
   o kadar fazla, − o kadar eksik. Nedenlerin etkileri + açıklanamayan =
   sistem − banka.

   Otomatik düzeltme yalnız güvenli kayıtlara önerilir: borca bağlı (debtId),
   çoklu kategori paylı ve alanlar arası transfer kayıtları "Aç" ile elle
   düzeltilir (AGENTS.md). */

export type DiffCauseKind =
  | 'sign' | 'amount' | 'duplicate' | 'shift-in' | 'shift-out'
  | 'missing' | 'extra' | 'refund-group' | 'previous'

export interface TxPatch { txId: string; patch: Partial<Pick<Transaction, 'amount' | 'date'>> }

export type DiffFix =
  /** Kayıtları yerinde düzelt (tutar / tarih) */
  | { type: 'patch'; patches: TxPatch[] }
  /** Kayıtları sil (taksitli ikizde grubun tüm taksitleri) */
  | { type: 'delete'; txIds: string[] }
  /** Yeni işlem formunu ekstre satırıyla doldurup aç */
  | { type: 'add'; prefill: { type: 'expense' | 'income' | 'transfer'; amount: number; description: string; date: string; toAccountId?: string } }
  /** Kaydı düzenleme formunda aç (otomatik dokunulmayan kayıt) */
  | { type: 'open'; txId: string }

export interface DiffCause {
  /** Kararlı kimlik: düzeltilen neden yeniden hesaplanınca kaybolur */
  id: string
  kind: DiffCauseKind
  /** Kesin: tutar ve kayıt birebir eşleşti · olası: tahmin */
  sure: boolean
  title: string
  text: string
  /** TL, + sistemde fazla / − sistemde eksik */
  impact: number
  fix: DiffFix | null
  fixLabel: string | null
}

export interface DiffExplanation {
  /** Sistem − banka (TL) */
  total: number
  bank: number
  system: number
  date: string
  causes: DiffCause[]
  /** Nedenlerle açıklanamayan kısım (TL, aynı yön) */
  unexplained: number
}

type Stmt = Pick<ParsedStatement, 'type' | 'summary' | 'statementDate' | 'prevStatementDate' | 'provisional' | 'mapped' | 'lines'>

const minor = toMinor
const dayNum = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000)
const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
const dayDiff = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))
const fmtTl = (m: number) => `₺${(Math.abs(m) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'][+iso.slice(5, 7) - 1]}`

/** Kaydın kart borcuna etkisi (kuruş): + borç artar */
export function debtEffect(t: Transaction, cardId: string): number {
  const a = minor(t.amount)
  if (t.type === 'transfer') return t.toAccountId === cardId ? -a : t.accountId === cardId ? a : 0
  if (t.accountId !== cardId) return 0
  return t.type === 'income' ? -a : a
}

/** Kayda otomatik dokunulabilir mi (borç, pay, alanlar arası değil) */
const safe = (t: Transaction) => !t.debtId && !t.categorySplits?.length && !t.workspaceTransferId

const txName = (t: Transaction) => t.description || t.merchant || 'Kayıt'
const lineName = (l: StatementLine) => l.description.replace(/\s+/g, ' ').trim()
const sameMerchant = (l: StatementLine, t: Transaction) => {
  const k = merchantKey(l.description)
  return !!k && (merchantKey(t.merchant ?? '') === k || merchantKey(t.description) === k)
}

/** Kaydın tutarını, borca etkisi `effect` (kuruş) olacak şekilde verir */
function amountFor(t: Transaction, effect: number): number | null {
  if (t.type === 'expense') return toMajor(effect)
  if (t.type === 'income') return toMajor(-effect)
  return null
}

export function explainCardDiff(
  st: Stmt,
  account: Pick<Account, 'id' | 'type' | 'initialBalance' | 'currency'> | null | undefined,
  transactions: readonly Transaction[],
): DiffExplanation | null {
  if (!account || account.currency !== 'TRY' || account.type !== 'credit_card') return null
  if (st.type !== 'credit_card' || !st.summary || st.provisional || st.mapped) return null
  const card = account.id
  const cut = st.statementDate
  const prev = st.prevStatementDate ?? addMonthsIso(cut, -1)
  const live = transactions.filter(t => !t.deleted_at && debtEffect(t, card) !== 0)

  const initDebt = -minor(account.initialBalance ?? 0)
  const debtAt = (upTo: string) => live.reduce((s, t) => (t.date <= upTo ? s + debtEffect(t, card) : s), initDebt)

  const lines = st.lines.filter(l => l.kind !== 'carry' && l.kind !== 'bonus' && l.amount !== null && minor(l.amount) !== 0)
  const bankDebt = minor(st.summary.debt)
  const bankPrev = bankDebt - lines.reduce((s, l) => s + minor(l.amount!), 0)
  const sysDebt = debtAt(cut)
  const sysPrev = debtAt(prev)
  const total = sysDebt - bankDebt
  const causes: DiffCause[] = []

  // ── Bu dönem: satır ↔ kayıt eşleştirme ──
  const period = live.filter(t => t.date > prev && t.date <= cut)
  const eff = new Map(period.map(t => [t.id, debtEffect(t, card)]))
  const matched = new Map<string, StatementLine>()   // txId → satır
  const lineDone = new Set<number>()

  {
    const cands: { l: StatementLine; t: Transaction; score: number }[] = []
    for (const l of lines) {
      const le = minor(l.amount!)
      for (const t of period) {
        const te = eff.get(t.id)!
        if (l.installment) {
          if (Math.abs(te - le) > 5 || Math.sign(te) !== Math.sign(le)) continue
          if (t.isInstallment && t.installIndex !== l.installment.index) continue
          cands.push({ l, t, score: (t.isInstallment ? 0 : 20) + Math.abs(te - le) / 100 + (sameMerchant(l, t) ? 0 : 3) })
        } else {
          if (te !== le) continue
          cands.push({ l, t, score: (l.date ? Math.min(dayDiff(l.date, t.date), 30) : 0) + (sameMerchant(l, t) ? 0 : 3) + (t.isInstallment ? 10 : 0) })
        }
      }
    }
    cands.sort((a, b) => a.score - b.score)
    for (const c of cands) {
      if (lineDone.has(c.l.index) || matched.has(c.t.id)) continue
      lineDone.add(c.l.index)
      matched.set(c.t.id, c.l)
    }
  }

  let openLines = lines.filter(l => !lineDone.has(l.index))
  let openTx = period.filter(t => !matched.has(t.id))
  const take = (l: StatementLine | null, t: Transaction | null) => {
    if (l) openLines = openLines.filter(x => x !== l)
    if (t) openTx = openTx.filter(x => x !== t)
  }

  // 1) Aynı yer, yakın tarih, farklı tutar / ters yön
  for (const l of [...openLines]) {
    const le = minor(l.amount!)
    const t = openTx
      .filter(x => (x.type === 'expense' || x.type === 'income') &&
        (l.installment
          ? x.isInstallment && x.installIndex === l.installment.index && sameMerchant(l, x)
          : sameMerchant(l, x) || (eff.get(x.id) === -le && (!l.date || dayDiff(l.date, x.date) <= 4))) &&
        (l.installment || !l.date || dayDiff(l.date, x.date) <= 4))
      .sort((a, b) => Math.abs(eff.get(a.id)! + le) - Math.abs(eff.get(b.id)! + le))[0]
    if (!t) continue
    const te = eff.get(t.id)!
    const flip = Math.sign(te) !== Math.sign(le)
    const amount = amountFor(t, le)
    const ok = safe(t) && amount !== null
    take(l, t)
    causes.push({
      id: `${flip ? 'sign' : 'amount'}:${t.id}`,
      kind: flip ? 'sign' : 'amount',
      sure: te === -le || sameMerchant(l, t),
      title: flip ? (le < 0 ? 'Ters yönde iade' : 'Ters yönde kayıt') : 'Tutar farklı',
      text: flip
        ? le < 0
          ? `${txName(t)} ${fmtTl(te)} harcama olarak girilmiş. Bankada ${fmtTl(le)} iade (alacak).`
          : `${txName(t)} ${fmtTl(te)} iade olarak girilmiş. Bankada ${fmtTl(le)} harcama.`
        : `${txName(t)} · ${fmtDay(t.date)} sistemde ${fmtTl(te)}, bankada ${fmtTl(le)}.`,
      impact: toMajor(te - le),
      fix: ok ? { type: 'patch', patches: [{ txId: t.id, patch: { amount: amount! } }] } : { type: 'open', txId: t.id },
      fixLabel: ok ? (flip ? (le < 0 ? 'İadeye çevir' : 'Harcamaya çevir') : 'Bankadaki tutarı yaz') : 'Aç',
    })
  }

  // 2) İki kez girilmiş: eşleşmiş bir kaydın birebir ikizi
  const matchedTx = period.filter(t => matched.has(t.id))
  for (const t of [...openTx]) {
    const te = eff.get(t.id)!
    const twin = matchedTx.find(m => eff.get(m.id) === te && dayDiff(m.date, t.date) <= 4 &&
      (t.isInstallment
        ? m.isInstallment && m.installGroupId !== t.installGroupId && m.installTotal === t.installTotal && m.installIndex === t.installIndex
        : !m.isInstallment))
    if (!twin) continue
    // Ekstrede bu tutardan kaç satır var, sistemde kaç kayıt: fazla olan kadar ikiz
    const bankCount = lines.filter(l => minor(l.amount!) === te).length
    const sysCount = period.filter(x => eff.get(x.id) === te).length
    if (sysCount <= bankCount) continue
    const group = t.installGroupId ? live.filter(x => x.installGroupId === t.installGroupId) : [t]
    const ok = group.every(safe)
    const sure = merchantKey(twin.description) === merchantKey(t.description) || (!!t.recipientId && t.recipientId === twin.recipientId)
    take(null, t)
    causes.push({
      id: `duplicate:${t.id}`,
      kind: 'duplicate',
      sure,
      title: 'İki kez girilmiş',
      text: t.isInstallment
        ? `${txName(t)} ${fmtTl(te)} taksitli alımı iki kez var (${t.installIndex}/${t.installTotal}). Ekstrede bir kez; fazla olanın tüm taksitleri silinir.`
        : `${txName(t)} ${fmtTl(te)} · ${fmtDay(t.date)} iki kez var. Ekstrede bir kez.`,
      impact: toMajor(te),
      fix: ok ? { type: 'delete', txIds: group.map(x => x.id) } : { type: 'open', txId: t.id },
      fixLabel: ok ? 'Birini sil' : 'Aç',
    })
  }

  // 3) Kaymış taksit — banka bu ekstreye yazmış, sistemde sonraki dönemde
  const shiftedIn: Transaction[] = []
  for (const l of [...openLines]) {
    const le = minor(l.amount!)
    const t = live
      .filter(x => x.date > cut && dayNum(x.date) - dayNum(cut) <= 40 && x.isInstallment &&
        Math.abs(debtEffect(x, card) - le) <= 5 && Math.sign(debtEffect(x, card)) === Math.sign(le) &&
        (!l.installment || x.installIndex === l.installment.index))
      .sort((a, b) => (sameMerchant(l, a) ? 0 : 1) - (sameMerchant(l, b) ? 0 : 1) || a.date.localeCompare(b.date))[0]
    if (!t) continue
    const later = live.filter(x => x.installGroupId && x.installGroupId === t.installGroupId && (x.installIndex ?? 0) >= (t.installIndex ?? 0))
    const shift = dayNum(cut) - dayNum(t.date)
    const ok = later.every(safe)
    take(l, null)
    shiftedIn.push(t)
    causes.push({
      id: `shift-in:${t.id}`,
      kind: 'shift-in',
      sure: !!l.installment && sameMerchant(l, t),
      title: 'Kaymış taksit',
      text: `${txName(t)} taksit ${t.installIndex}/${t.installTotal} · ${fmtTl(le)} sistemde ${fmtDay(t.date)} tarihli, banka bu ekstreye yazmış.`,
      impact: toMajor(-le),
      fix: ok ? { type: 'patch', patches: later.map(x => ({ txId: x.id, patch: { date: isoOf(dayNum(x.date) + shift) } })) } : { type: 'open', txId: t.id },
      fixLabel: ok ? 'Bu ekstreye al' : 'Aç',
    })
  }

  // 3a) Banka önceki ekstreye yazmış, sistemde bu dönemde kalmış taksit (aynı
  // grubun daha ileri bir taksidi bu ekstrede): toplam doğrudur, yalnız dönem
  // sınırı kaymıştır. Bu dönemde "fazla", önceki dönemde "eksik" görünmesin.
  let absorbed = 0
  for (const t of [...openTx]) {
    if (!t.isInstallment || !t.installGroupId) continue
    const ahead = (x: Transaction) => x.installGroupId === t.installGroupId && (x.installIndex ?? 0) > (t.installIndex ?? 0)
    if (!matchedTx.some(ahead) && !shiftedIn.some(ahead)) continue
    take(null, t)
    absorbed += eff.get(t.id)!
  }

  // 3b) Kaymış taksit — sistemde bu dönemde, banka sonraki ekstreye bırakmış:
  // aynı grubun iki taksidi bu döneme düşmüş, banka birini yazmış
  for (const t of [...openTx]) {
    if (!t.isInstallment || !t.installGroupId) continue
    const sibling = matchedTx.find(m => m.installGroupId === t.installGroupId)
    if (!sibling || (sibling.installIndex ?? 0) > (t.installIndex ?? 0)) continue
    const later = live.filter(x => x.installGroupId === t.installGroupId && (x.installIndex ?? 0) >= (t.installIndex ?? 0))
    const shift = dayNum(cut) + 1 - dayNum(t.date)
    const ok = later.every(safe)
    take(null, t)
    causes.push({
      id: `shift-out:${t.id}`,
      kind: 'shift-out',
      sure: true,
      title: 'Kaymış taksit',
      text: `${txName(t)} taksit ${t.installIndex}/${t.installTotal} · ${fmtTl(eff.get(t.id)!)} sistemde bu döneme düşmüş; banka sonraki ekstreye bırakmış.`,
      impact: toMajor(eff.get(t.id)!),
      fix: ok ? { type: 'patch', patches: later.map(x => ({ txId: x.id, patch: { date: isoOf(dayNum(x.date) + shift) } })) } : { type: 'open', txId: t.id },
      fixLabel: ok ? 'Sonraki ekstreye taşı' : 'Aç',
    })
  }

  // 4) Eksik satırlar
  for (const l of openLines) {
    const le = minor(l.amount!)
    const what = l.kind === 'fee' ? 'faiz / ücret satırı' : l.kind === 'payment' ? 'kart ödemesi' : l.kind === 'refund' || le < 0 ? 'iade' : 'harcama'
    const date = l.date && l.date > prev && l.date <= cut ? l.date : cut
    causes.push({
      id: `missing:${l.index}`,
      kind: 'missing',
      sure: false,
      title: 'Eksik satır',
      text: `Ekstrede "${lineName(l)}" ${fmtTl(le)}${l.date ? ` · ${fmtDay(l.date)}` : ''} var, sistemde yok (${what}).`,
      impact: toMajor(-le),
      fix: {
        type: 'add',
        prefill: l.kind === 'payment'
          ? { type: 'transfer', amount: toMajor(-le), description: lineName(l), date, toAccountId: card }
          : { type: 'expense', amount: toMajor(le), description: lineName(l), date },
      },
      fixLabel: 'Ekle',
    })
  }

  // 5) Fazla kayıtlar
  for (const t of openTx) {
    const te = eff.get(t.id)!
    causes.push({
      id: `extra:${t.id}`,
      kind: 'extra',
      sure: false,
      title: 'Ekstrede yok',
      text: `${txName(t)} ${fmtTl(te)} · ${fmtDay(t.date)} sistemde ${te < 0 ? 'karta alacak olarak' : ''} var, bu ekstrede yok. Tarihi ya da kartı yanlış olabilir.`.replace('  ', ' '),
      impact: toMajor(te),
      fix: { type: 'open', txId: t.id },
      fixLabel: 'Aç',
    })
  }

  // ── Önceki dönemler ──
  let prevGap = sysPrev + absorbed - bankPrev
  if (prevGap !== 0) {
    const touched = new Set(causes.flatMap(c => c.fix?.type === 'patch' ? c.fix.patches.map(p => p.txId) : c.fix?.type === 'delete' ? c.fix.txIds : []))
    for (const f of findRefundSignFixes(live).fixes) {
      if (f.accountId !== card || f.currency !== 'TRY') continue
      const before = f.changes.filter(c => c.tx.date <= prev && !touched.has(c.tx.id))
      if (!before.length) continue
      const impact = before.reduce((s, c) => s + (minor(c.from) - minor(c.to)), 0)
      prevGap -= impact
      causes.push({
        id: `refund-group:${f.groupId}`,
        kind: 'refund-group',
        sure: true,
        title: 'Taksitli iade borca dönmüş',
        text: `${f.description}: iadenin ${before.map(c => c.tx.installIndex).join(', ')}. taksidi borç olarak kayıtlı (ör. ${fmtTl(minor(before[0].from))} yerine ${fmtTl(minor(before[0].to))} iade).`,
        impact: toMajor(impact),
        fix: { type: 'patch', patches: f.changes.map(c => ({ txId: c.tx.id, patch: { amount: c.to } })) },
        fixLabel: 'İadeye çevir',
      })
    }
    if (prevGap !== 0) {
      causes.push({
        id: 'previous',
        kind: 'previous',
        sure: true,
        title: 'Önceki dönemlerden gelen fark',
        text: `${fmtDay(prev)} kesiminde banka borcu ${fmtTl(bankPrev)} diye devretmiş, sistemde o gün ${fmtTl(sysPrev)}. Önceki ekstreyi yükleyip ya da Ayarlar → Veri Yönetimi’ndeki onarımlarla bulunabilir.`,
        impact: toMajor(prevGap),
        fix: null,
        fixLabel: null,
      })
    }
  }

  causes.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))
  const explained = causes.reduce((s, c) => s + minor(c.impact), 0)
  return {
    total: toMajor(total),
    bank: toMajor(bankDebt),
    system: toMajor(sysDebt),
    date: cut,
    causes,
    unexplained: toMajor(total - explained),
  }
}

/** Tek tıkla uygulanabilen düzeltme mi (form açmadan) */
export const autoFixable = (c: DiffCause) => c.fix?.type === 'patch' || c.fix?.type === 'delete'
