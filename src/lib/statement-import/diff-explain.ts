import type { Account, Transaction } from '@/types'
import { toMajor, toMinor } from '@/lib/utils/money'
import { findRefundSignFixes } from '@/lib/utils/refund-installments'
import { addMonthsIso } from './classify'
import { merchantKey } from './merchant'
import { openingInstallments } from './opening-installments'
import type { ParsedStatement, StatementLine } from './statement'

/* ── Kart / hesap farkını açıklama ───────────────────────────────────────────
   Kart borcu bankanın ekstresiyle ya da vadesiz hesabın bakiyesi dökümle
   tutmadığında (bank-diff.ts) farkın NEREDEN geldiğini bulur. SAF: ekstre +
   kayıtlar → nedenler listesi. Onay ekranında `simulateOps` ile onaydan
   sonraki hal üzerinden çalışır.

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
  /** İlgili sistem kayıtları (onay ekranında yeni kayıt mı diye bakılır) */
  txIds: string[]
  /** İlgili ekstre satırı (StatementLine.index) */
  line?: number
  kind: DiffCauseKind
  /** Kesin: tutar ve kayıt birebir eşleşti · olası: tahmin */
  sure: boolean
  title: string
  text: string
  /** TL, + sistemde fazla / − sistemde eksik (kart: borç, vadesiz: bakiye) */
  impact: number
  fix: DiffFix | null
  fixLabel: string | null
}

export interface DiffExplanation {
  /** card: kart borcu kıyaslanır · checking: vadesiz hesap bakiyesi */
  kind: 'card' | 'checking'
  /** Sistem − banka (TL) */
  total: number
  bank: number
  system: number
  date: string
  causes: DiffCause[]
  /** Nedenlerle açıklanamayan kısım (TL, aynı yön) */
  unexplained: number
}

type Stmt = Pick<ParsedStatement, 'type' | 'summary' | 'statementDate' | 'prevStatementDate' | 'provisional' | 'mapped' | 'lines' | 'account'>

const minor = toMinor
const dayNum = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000)
const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
const dayDiff = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))
const fmtTl = (m: number) => `₺${(Math.abs(m) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'][+iso.slice(5, 7) - 1]}`

/** Kaydın hesaptan çıkışı (kuruş): kartta + borç artar, vadesizde + para çıkar.
 *  Ekstre satırının `amount`ıyla aynı yön. */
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

/** Kart ekstresi ya da vadesiz hesap dökümü. Hesap "çıkış" yönünde yapılır
 *  (kart borcu = birikmiş çıkış; vadesiz bakiye = eksi birikmiş çıkış); vadesizde
 *  sonuç en sonda bakiye yönüne çevrilir. */
export function explainBankDiff(
  st: Stmt,
  account: (Pick<Account, 'id' | 'type' | 'initialBalance' | 'currency'> & Partial<Pick<Account, 'createdAt'>>) | null | undefined,
  transactions: readonly Transaction[],
): DiffExplanation | null {
  if (!account || account.currency !== 'TRY') return null
  const isCard = st.type === 'credit_card'
  let cut: string, prev: string, bankEnd: number
  if (isCard) {
    if (account.type !== 'credit_card' || !st.summary || st.provisional || st.mapped) return null
    cut = st.statementDate
    prev = st.prevStatementDate ?? addMonthsIso(cut, -1)
    bankEnd = minor(st.summary.debt)
  } else {
    const info = st.account
    if (!info || account.type === 'credit_card' || (st.mapped && !st.mapped.hasBalance)) return null
    cut = info.periodEnd
    prev = isoOf(dayNum(info.periodStart) - 1)
    bankEnd = -minor(info.closingBalance)
  }
  const card = account.id
  // Kelimeler: kartta ekstre/harcama/iade, vadesizde döküm/çıkış/giriş
  const Doc = isCard ? 'Ekstre' : 'Döküm'
  const outWord = isCard ? 'harcama' : 'çıkış'
  const inWord = isCard ? 'iade' : 'giriş'
  const live = transactions.filter(t => !t.deleted_at && debtEffect(t, card) !== 0)

  const initDebt = -minor(account.initialBalance ?? 0)
  const debtAt = (upTo: string) => live.reduce((s, t) => (t.date <= upTo ? s + debtEffect(t, card) : s), initDebt)

  const lines = st.lines.filter(l => l.kind !== 'carry' && l.kind !== 'bonus' && l.amount !== null && minor(l.amount) !== 0)
  const bankDebt = bankEnd
  const bankPrev = bankDebt - lines.reduce((s, l) => s + minor(l.amount!), 0)
  // Açılış bakiyesindeki taksitler: gelecektekiler kıyastan düşülür (bankDiff ile
  // aynı); bu ekstredekilerin satırı "eksik" sayılmaz, girilirse iki kez sayılır
  const opening = isCard ? openingInstallments(st, account, transactions, debtAt(cut), bankDebt) : null
  const openingNow = lines.reduce((s, l) => (opening?.lines.has(l.index) ? s + minor(l.amount!) : s), 0)
  const sysDebt = debtAt(cut) - (opening?.future ?? 0)
  const sysPrev = debtAt(prev) - (opening?.future ?? 0) - openingNow
  const total = sysDebt - bankDebt
  const causes: DiffCause[] = []

  // ── Bu dönem: satır ↔ kayıt eşleştirme ──
  const period = live.filter(t => t.date > prev && t.date <= cut)
  const eff = new Map(period.map(t => [t.id, debtEffect(t, card)]))
  const matched = new Map<string, StatementLine>()   // txId → satır
  const lineDone = new Set<number>(opening?.lines)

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
    // Vadesizde yön değişimi gider ↔ gelir demektir (kategori de değişir): elle.
    // Taksit grubundaki tek kaydın yönü çevrilmez: grup artı/eksi karışık olur
    // (AGENTS.md: işareti karışık grup her zaman bozuktur) → "Aç", elle düzeltilir
    const grouped = !!t.installGroupId || t.isInstallment
    const ok = safe(t) && amount !== null && (isCard || !flip) && !(flip && grouped)
    take(l, t)
    causes.push({
      id: `${flip ? 'sign' : 'amount'}:${t.id}`,
      kind: flip ? 'sign' : 'amount',
      sure: te === -le || sameMerchant(l, t),
      txIds: [t.id],
      line: l.index,
      title: flip ? (isCard && le < 0 ? 'Ters yönde iade' : 'Ters yönde kayıt') : 'Tutar farklı',
      text: (flip
        ? le < 0
          ? `${txName(t)} ${fmtTl(te)} ${outWord} olarak girilmiş. Bankada ${fmtTl(le)} ${inWord}${isCard ? ' (alacak)' : ''}.`
          : `${txName(t)} ${fmtTl(te)} ${inWord} olarak girilmiş. Bankada ${fmtTl(le)} ${outWord}.`
        : `${txName(t)} · ${fmtDay(t.date)} sistemde ${fmtTl(te)}, bankada ${fmtTl(le)}.`) +
        (flip && grouped ? ' Kayıt taksitli bir alımın parçası; tek taksiti ters çevirmek grubu bozar. Kaydı açıp elle düzelt.' : ''),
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
      txIds: group.map(x => x.id),
      title: 'İki kez girilmiş',
      text: t.isInstallment
        ? `${txName(t)} ${fmtTl(te)} taksitli alımı iki kez var (${t.installIndex}/${t.installTotal}). ${Doc}de bir kez; fazla olanın tüm taksitleri silinir.`
        : `${txName(t)} ${fmtTl(te)} · ${fmtDay(t.date)} iki kez var. ${Doc}de bir kez.`,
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
      txIds: later.map(x => x.id),
      line: l.index,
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
      txIds: later.map(x => x.id),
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
    const what = !isCard ? (le < 0 ? 'giriş' : 'çıkış')
      : l.kind === 'fee' ? 'faiz / ücret satırı' : l.kind === 'payment' ? 'kart ödemesi' : l.kind === 'refund' || le < 0 ? 'iade' : 'harcama'
    const date = l.date && l.date > prev && l.date <= cut ? l.date : cut
    const prefill = isCard
      ? l.kind === 'payment'
        ? { type: 'transfer' as const, amount: toMajor(-le), description: lineName(l), date, toAccountId: card }
        : { type: 'expense' as const, amount: toMajor(le), description: lineName(l), date }
      : le < 0
        ? { type: 'income' as const, amount: toMajor(-le), description: lineName(l), date }
        : { type: 'expense' as const, amount: toMajor(le), description: lineName(l), date }
    causes.push({
      id: `missing:${l.index}`,
      kind: 'missing',
      sure: false,
      txIds: [],
      line: l.index,
      title: 'Eksik satır',
      text: `${Doc}de "${lineName(l)}" ${fmtTl(le)}${l.date ? ` · ${fmtDay(l.date)}` : ''} var, sistemde yok (${what}).`,
      impact: toMajor(-le),
      fix: { type: 'add', prefill },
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
      txIds: [t.id],
      title: `${Doc}de yok`,
      text: (isCard
        ? `${txName(t)} ${fmtTl(te)} · ${fmtDay(t.date)} sistemde ${te < 0 ? 'karta alacak olarak' : ''} var, bu ekstrede yok. Tarihi ya da kartı yanlış olabilir.`
        : `${txName(t)} ${fmtTl(te)} ${te < 0 ? 'giriş' : 'çıkış'} · ${fmtDay(t.date)} sistemde var, bu dökümde yok. Tarihi ya da hesabı yanlış olabilir.`).replace('  ', ' '),
      impact: toMajor(te),
      fix: { type: 'open', txId: t.id },
      fixLabel: 'Aç',
    })
  }

  // ── Önceki dönemler ──
  let prevGap = sysPrev + absorbed - bankPrev
  if (prevGap !== 0) {
    const touched = new Set(causes.flatMap(c => c.fix?.type === 'patch' ? c.fix.patches.map(p => p.txId) : c.fix?.type === 'delete' ? c.fix.txIds : []))
    for (const f of isCard ? findRefundSignFixes(live).fixes : []) {
      if (f.accountId !== card || f.currency !== 'TRY') continue
      const before = f.changes.filter(c => c.tx.date <= prev && !touched.has(c.tx.id))
      if (!before.length) continue
      const impact = before.reduce((s, c) => s + (minor(c.from) - minor(c.to)), 0)
      prevGap -= impact
      causes.push({
        id: `refund-group:${f.groupId}`,
        kind: 'refund-group',
        sure: true,
        txIds: f.changes.map(c => c.tx.id),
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
        txIds: [],
        title: 'Önceki dönemlerden gelen fark',
        text: isCard
          ? `${fmtDay(prev)} kesiminde banka borcu ${fmtTl(bankPrev)} diye devretmiş, sistemde o gün ${fmtTl(sysPrev)}. Önceki ekstreyi yükleyip ya da Ayarlar → Veri Yönetimi’ndeki onarımlarla bulunabilir.`
          : `Dönem başında (${fmtDay(prev)} akşamı) banka bakiyeyi ${bankPrev > 0 ? '−' : ''}${fmtTl(bankPrev)} diyor, sistemde ${sysPrev > 0 ? '−' : ''}${fmtTl(sysPrev)}. Önceki dökümü yükleyerek bulunabilir.`,
        impact: toMajor(prevGap),
        fix: null,
        fixLabel: null,
      })
    }
  }

  causes.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))
  const explained = causes.reduce((s, c) => s + minor(c.impact), 0)
  // Vadesiz: çıkış yönünden bakiye yönüne (sistem − banka bakiyesi)
  // (0 * −1 = −0 olmasın: ekranda "−₺0,00" görünürdü)
  const dir = (m: number) => toMajor(isCard || m === 0 ? m : -m)
  return {
    kind: isCard ? 'card' : 'checking',
    total: dir(total),
    bank: dir(bankDebt),
    system: dir(sysDebt),
    date: cut,
    causes: isCard ? causes : causes.map(c => ({ ...c, impact: dir(minor(c.impact)) })),
    unexplained: dir(total - explained),
  }
}

/** Geriye dönük ad: kart ekstresi için aynı hesap */
export const explainCardDiff = explainBankDiff

/** Onay ekranı: önizlemedeki yazımlar uygulanmış gibi kayıt listesi (yeni
 *  kayıtlar eklenir, yamalar uygulanır, silinenler düşer). */
export function simulateOps(transactions: readonly Transaction[], ops: readonly { kind: string; table: string; [k: string]: unknown }[]): Transaction[] {
  const byId = new Map(transactions.map(t => [t.id, t]))
  for (const op of ops) {
    if (op.table !== 'transactions') continue
    if (op.kind === 'upsert') {
      const e = op.entity as Transaction
      byId.set(e.id, { ...byId.get(e.id), ...e })
    } else if (op.kind === 'patch') {
      const cur = byId.get(op.id as string)
      if (cur) byId.set(cur.id, { ...cur, ...(op.patch as Partial<Transaction>) })
    } else if (op.kind === 'patchMany') {
      for (const id of op.ids as string[]) {
        const cur = byId.get(id)
        if (cur) byId.set(id, { ...cur, ...(op.patch as Partial<Transaction>) })
      }
    }
  }
  return [...byId.values()]
}

/** Tek tıkla uygulanabilen düzeltme mi (form açmadan) */
export const autoFixable = (c: DiffCause) => c.fix?.type === 'patch' || c.fix?.type === 'delete'

/** Kullanıcının "Bu değil" dediği olası nedenler listeden çıkar; tutarları
 *  "açıklanamayan" kısma geçer (fark gerçek, yalnız tahmin reddedildi).
 *  Kesin nedenler gizlenmez. */
export function withoutDismissed(ex: DiffExplanation, ids: ReadonlySet<string>): DiffExplanation {
  if (!ids.size) return ex
  const gone = ex.causes.filter(c => !c.sure && ids.has(c.id))
  if (!gone.length) return ex
  const moved = gone.reduce((s, c) => s + toMinor(c.impact), 0)
  return {
    ...ex,
    causes: ex.causes.filter(c => !gone.includes(c)),
    unexplained: toMajor(toMinor(ex.unexplained) + moved) || 0,
  }
}
