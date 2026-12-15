import { foldText, recipientCategory } from '@/lib/auto-category'
import { deterministicUuid } from '@/lib/utils/id'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { Account, Category, CategorySplit, Person, Transaction, TransactionRule } from '@/types'
import type { ParsedStatement, StatementLine } from './statement'
import { buildRuleBook, merchantKey, merchantLabel, prettyMerchant, type MerchantRule } from './merchant'
import { applyUserRulesToRows } from './user-rules'
import { brandOf, MAYBE, merchantCore, nameScore, sameBrand, sameCore } from './merchant-match'

/* ── Ekstre satırlarını sistemle karşılaştırma ve karar önerisi ──────────────
   SAF modül: store/DB bilmez. Girdi ayrıştırılmış ekstre + hesabın işlemleri;
   çıktı her satır (ya da birbirine bağlı satır kümesi) için bir PlanRow.

   Durumlar
     exists  sistemde karşılığı var → yazılmaz (onay bekliyorsa onaylanır)
     new     yüksek güvenle eşleşti → girilecek
     review  karar gerekiyor (mükerrer şüphesi, yeni alıcı, iptal, iade…)
     info    kayda girmez (bonus satırı)
   Bütün ekstreyi durduran sorunlar `blockers`ta.

   Mükerrer koruması üç katmanlıdır:
     1. Kimlik: içe aktarılan her satırın kimliği hesap + satırdan türetilir
        (deterministicUuid) — aynı ekstre ikinci kez yüklenirse satırlar "zaten
        içe aktarıldı" olur. Taksit grubunun kimliği alım ayı + işyeri + taksit
        sayısı + toplamdan türetilir: sonraki ayın ekstresindeki 2. taksit,
        bu ay oluşturulan grubun 2. satırını kimliğiyle bulur.
     2. Tarih: tek çekim ve iade yalnız AYNI GÜNDEKİ aynı tutarlı kayıtla
        kendiliğinden eşleşir. Tarihi farklı kayıt bu hesabın bir ekstresinden
        girilmişse (importedTxIds) ayrı harcamadır, sorulmaz bile: bankanın
        tarihini taşır. Elle girilmişse "olası mükerrer" sorulur (tek çekim ±10,
        iade ±30 gün); seçilirse kaydın tarihi ekstredeki güne çekilir.
        (Elle girilen tarih bankanınkinden 1–3 gün kayabiliyor; eskiden ±4 gün
        kendiliğinden eşleşiyordu ve farklı bir harcama sessizce atlanabiliyordu.)
     3. Ters kontrol: dönem içinde sistemde olup ekstrede olmayan kayıtlar. */

export type RowStatus = 'review' | 'new' | 'exists' | 'info'

export type RowKind =
  | 'purchase' | 'installment-new' | 'installment' | 'installment-missing' | 'installment-lump-dup'
  | 'opening' | 'lump' | 'payment' | 'fee' | 'refund' | 'bonus'
  | 'net-zero' | 'cancel' | 'amount-diff' | 'possible-dup' | 'unknown' | 'orphan'
  // vadesiz hesap dökümü
  | 'income' | 'transfer-in' | 'transfer-out' | 'interest' | 'tax' | 'internal' | 'investment' | 'untracked'

/** Yazılacak bir işlemin taslağı. Kimlik `idSeed`ten türetilir. */
export interface DraftTx {
  type: 'expense' | 'income' | 'transfer'
  /** expense: + harcama, − iade · income: + · transfer: + */
  amount: number
  date: string
  description: string
  merchant?: string
  recipientId?: string | null
  /** Onayda oluşturulacak yeni alıcının adı (recipientId yerine) */
  newRecipient?: string
  categoryId?: string
  /** Çoklu kategori payları (büyüklük; toplamı kaydın tutarı). Yalnız satır
   *  düzenlemesinden gelir; kayıtta her işlemin tutarına ve işaretine göre yazılır. */
  categorySplits?: CategorySplit[]
  familyMemberId?: string | null
  tags?: string[]
  notes?: string
  refundOfId?: string
  /** Hesaba GELEN transferin kaynak hesabı (karta ödeme, vadesize giriş) */
  fromAccountId?: string
  /** Hesaba GELEN transferin kaynağı başka çalışma alanındaki bir hesap
   *  (fromAccountId yerine): kayıtta o alanda çıkış, bu hesapta giriş yazılır */
  fromWs?: CrossWsSource
  /** Hesaptan GİDEN transferin hedef hesabı (vadesizden kart ödemesi vb.) */
  toAccountId?: string
  /** Taksitli grup: her taksitin tutarı ve tarihi */
  installments?: { amounts: number[]; dates: string[] }
  /** Var olan bir taksit grubunun eksik tek taksiti */
  installmentOf?: { groupId: string; index: number; count: number }
  idSeed: string
  /** Onay ekranında açıklama/alıcı/kategori değiştirilebilir mi */
  editable: boolean
  /** "Var olan alıcıyla gir": alıcı seçilmeden kayıt yapılmaz */
  needsRecipient?: boolean
  /** "İade, alıma bağla": bağlanacak alım seçilmeden kayıt yapılmaz */
  needsRefundOf?: boolean
  /** Sınıflandırıcının değil kullanıcının kurduğu kayıt ("elle gir" seçenekleri,
   *  bkz. manual-options.ts): transferin hedefi onay ekranında seçilir */
  manual?: true
  /** Giden elle transferin hedef türü: hesap (toAccountId), bu alandaki bir
   *  borç (debtId) ya da başka çalışma alanı (crossWs) */
  transferMode?: TransferMode
  /** Giden transfer bu alandaki bir borcu öder (toAccountId yok; borçlar
   *  sayfasındaki "Ödeme Yap" biçimi) */
  debtId?: string
  /** Giden transfer başka çalışma alanındaki bir hesaba gider; debtId verilirse
   *  para o hesaptan aynı alandaki borca ödenir (addCrossWorkspaceTransfer biçimi) */
  crossWs?: CrossWsTarget
}

export type TransferMode = 'account' | 'debt' | 'workspace'

export interface CrossWsSource {
  workspaceId: string
  /** Paranın çıktığı o alandaki TL hesap */
  accountId?: string
}

export interface CrossWsTarget {
  workspaceId: string
  /** Paranın gireceği (borç ödemesinde: ödemenin geçeceği) hedef alan hesabı */
  accountId?: string
  /** true: para hedef hesaptan o alandaki bir borca ödenir */
  payDebt?: boolean
  debtId?: string
}

/** İadenin bağlanabileceği bir alım (sistemdeki gider kaydı) */
export interface RefundCandidate {
  txId: string
  title: string
  date: string
  amount: number
  /** Alıcının adı (varsa) */
  who?: string
  /** Tutar iadeyle birebir aynı */
  exact: boolean
  /** Alım bu ekstrede (henüz sistemde değil; bu onayla girilecek) */
  fromStatement?: boolean
  /** Seçilince satıra uygulanan düzenleme (açıklama, alıcı, kategori alımdan gelir) */
  patch: { refundOfId: string; description: string; recipientId: string | null; categoryId?: string; familyMemberId: string | null; tags: string[]; linkFill: true }
}

export type Action =
  | { type: 'create'; draft: DraftTx }
  | { type: 'delete'; txIds: string[] }
  /** `refundLinkFromEdit`: bağlanacak alım onay ekranında seçilir (RowEdit.refundOfId);
   *  seçilen alımın bağlantısı ve açıklama/alıcı/kategorisi kayda yazılır */
  | { type: 'patch'; txId: string; patch: Partial<Transaction>; refundLinkFromEdit?: true }

export interface RowOption {
  key: string
  label: string
  actions: Action[]
}

/** Seçeneklerin ekrandaki sırası (indeksler): "Girme" hep en sonda */
export function optionDisplayOrder(options: readonly RowOption[]): number[] {
  const idx = options.map((_, i) => i)
  return [...idx.filter(i => options[i].key !== 'skip'), ...idx.filter(i => options[i].key === 'skip')]
}

export interface PlanRow {
  key: string
  /** Ekstre satır indeksleri (ters kontrol satırında boş) */
  lines: number[]
  status: RowStatus
  kind: RowKind
  date: string
  /** Kart borcuna etkisi (+ borç, − alacak); bonus satırında null */
  amount: number | null
  bonus: number | null
  title: string
  raw: string
  recipientId?: string
  recipientName?: string
  newRecipient?: boolean
  categoryId?: string
  categoryGuess?: boolean
  installment?: { index: number; count: number; total: number }
  foreign?: { amount: number; currency: string } | null
  /** Sistemdeki karşılık(lar) */
  match?: { txIds: string[]; text: string }
  /** Neden bu karar — kullanıcıya gösterilir */
  reason: string
  /** Karar gereken satırın kısa sorunu */
  issue?: string
  note?: string
  options: RowOption[]
  /** İade satırı: bağlanabilecek alımlar. `candidates` aynı işyeri/alıcı, `more` bu
   *  karttaki diğer alımlar (son 12 ay, iadeden küçük olmayan) */
  refundLink?: { candidates: RefundCandidate[]; more: RefundCandidate[] }
  /** Önerilen seçenek (review'da da gösterilir) */
  recommended: number | null
  /** review dışındaki satırlarda seçili seçenek; review'da kullanıcı seçer */
  defaultOption: number | null
  /** Her durumda uygulanan yan etkiler: onaylama, merchant öğrenimi */
  sideEffects: Action[]
  /** Yüklemeler arası sabit anahtar ("girme" kararlarını hatırlamak için) */
  stableKey: string
}

export interface ImportPlan {
  rows: PlanRow[]
  blockers: string[]
  periodStart: string
  openingDate: string | null
  matchedLines: number
  totalLines: number
}

export interface PlanInput {
  statement: ParsedStatement
  account: Pick<Account, 'id' | 'name' | 'currency' | 'createdAt' | 'type'>
  accounts: readonly Pick<Account, 'id' | 'name' | 'type' | 'isArchived'>[]
  /** Aktif çalışma alanının canlı işlemleri (tüm hesaplar) */
  transactions: readonly Transaction[]
  people: readonly Person[]
  categories: readonly Category[]
  todayStr: string
  /** Daha önce "girme" kararı verilmiş satırların stableKey'leri (bu cihazda) */
  skipped?: ReadonlySet<string>
  /** Kullanıcının işlem kuralları (0025): öğrenilmiş öneriden ÖNCE uygulanır — bkz. user-rules.ts */
  rules?: readonly TransactionRule[]
  /** BU hesabın daha önce yüklenmiş ekstrelerinden girilmiş kayıtlar (taslakların
   *  createdTxIds'i). Bankanın tarihini taşırlar: yalnız aynı günde eşleşirler,
   *  tarihi farklıysa ayrı işlemdir. Başka hesabın ekstresinden gelen kayıt
   *  (karttan girilmiş transfer gibi) burada değildir: o hesabın tarihini taşır. */
  importedTxIds?: ReadonlySet<string>
}

// ── Yardımcılar ──────────────────────────────────────────────────────────────

const DAY = 86_400_000
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY
const dayDiff = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))
const minor = toMinor
/** Eşleşmeyen iade satırı için "olası mükerrer" penceresi (gün). Bankalar iadeyi
 *  çoğu zaman günler, hatta haftalar sonra işler; elle girilmiş iade ±4 günlük
 *  doğrudan eşleşmeyi kaçırır. Bu pencerede aynı tutarlı iade kaydı varsa satır
 *  "yeni iade" önerilmez, karar sorulur (tek çekimde ±10 gün). */
const REFUND_DUP_DAYS = 30

/* Taksitli iade satırları için yer tutucu seçenek: `withRefundOptions` bunu
   iadenin TAMAMINI tek kayıt olarak giren 'refund-whole' seçeneğiyle (toplam
   tutar + alıma bağlama) değiştirir. Yer tutucu, seçeneğin satırdaki YERİNİ
   tutar; böylece "önerilen" indeksi satırı kuran yerde kalır. Seçenek orada
   kurulamaz çünkü iadenin bağlanabileceği alımlar (refundLinkFor) daha sonra
   hesaplanır. Plana yer tutucu olarak sızmaz. */
const WHOLE_REFUND_SLOT: RowOption = { key: 'refund-whole-slot', label: '', actions: [] }

/** Tek iade seçeneğini satıra yerleştirir: yer tutucu varsa onun yerine (öneri
 *  indeksi değişmez), taksitli iadenin tek satırında en başa — "yalnız bu
 *  taksiti gir" bir alt seçenek olarak kalır —, bunların dışında sona. */
function placeWholeRefund(row: PlanRow, opt: RowOption) {
  const i = row.options.findIndex(o => o.key === WHOLE_REFUND_SLOT.key)
  if (i >= 0) row.options[i] = opt
  else if (row.kind === 'refund' && !row.match && row.recommended === 0) row.options.unshift(opt)
  else row.options.push(opt)
}

/** Yer tutucu seçenek kullanılmadıysa (tek taksitlik "grup" gibi uç durum)
 *  plandan düşer; önerisi ona bakıyorsa karar yeniden sorulur. */
function dropUnusedSlot(row: PlanRow): PlanRow {
  const i = row.options.findIndex(o => o.key === WHOLE_REFUND_SLOT.key)
  if (i < 0) return row
  return { ...row, options: row.options.filter((_, k) => k !== i), recommended: row.recommended === i ? null : row.recommended }
}

function isoFromDays(n: number): string {
  const d = new Date(n * DAY)
  return d.toISOString().slice(0, 10)
}

/** Ay ekler; gün kısa ayda ay sonuna sıkışır. */
export function addMonthsIso(iso: string, months: number): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + months, d = +iso.slice(8, 10)
  const first = new Date(Date.UTC(y, m, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

const fmtTr = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const MON = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`
const fmtDayYear = (iso: string) => `${fmtDay(iso)} ${iso.slice(0, 4)}`

/** Bankanın taksit bölüşümü: ilk taksit kalanı taşır, diğerleri eşit
 *  (366,65 / 366,63 / 366,63). İlk taksit ekstreden bilinir. */
export function bankInstallmentAmounts(total: number, count: number, first: number): number[] {
  if (count <= 1) return [total]
  const restMinor = Math.floor((minor(total) - minor(first)) / (count - 1))
  const amounts = [first, ...Array.from({ length: count - 1 }, () => toMajor(restMinor))]
  // Kuruş kalanı son taksite: toplam her durumda birebir korunur
  const drift = minor(total) - amounts.reduce((s, a) => s + minor(a), 0)
  amounts[count - 1] = toMajor(minor(amounts[count - 1]) + drift)
  return amounts
}

/** Satırın alım tarihi: taksit satırının tarihi alım + (k−1) aydır. */
export function purchaseDateOf(line: StatementLine, fallback: string): string {
  const d = line.date ?? fallback
  return line.installment ? addMonthsIso(d, -(line.installment.index - 1)) : d
}

/** Taksit grubunun kimlik tohumu: alım AYI + işyeri + taksit sayısı + toplam
 *  (gün değil: 31'inde yapılan alımın taksitleri kısa aylarda 28'ine kayar). */
export function installmentGroupSeed(accountId: string, line: StatementLine, statementDate: string, occurrence = 0): string {
  const inst = line.installment!
  const month = purchaseDateOf(line, statementDate).slice(0, 7)
  return `stmt-inst:${accountId}:${month}|${merchantKey(line.description)}|${inst.count}|${minor(inst.total)}|${occurrence}`
}

/** Tek satırın kimlik tohumu (aynı gün aynı tutarda aynı işyerinden iki
 *  satır varsa sıra numarası ayırır). */
export function lineSeed(accountId: string, line: StatementLine, statementDate: string, occurrence: number): string {
  return `stmt:${accountId}:${line.date ?? statementDate}|${minor(line.amount ?? 0)}|${merchantKey(line.description)}|${occurrence}`
}

export const txIdFromSeed = (seed: string, index?: number | string) => deterministicUuid(index === undefined ? seed : `${seed}:${index}`)

const FEE_LABELS: Record<string, string> = {
  'donem faizi': 'Dönem Faizi',
  'gec odeme faizi': 'Geç Ödeme Faizi',
  'gecikme faizi': 'Gecikme Faizi',
  'kkdf + bsmv': 'KKDF + BSMV',
  'nakit avans faizi': 'Nakit Avans Faizi',
}

function feeLabel(desc: string): string {
  const f = foldText(desc)
  return FEE_LABELS[f] ?? desc.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR').replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toLocaleUpperCase('tr-TR'))
}

// ── Ana fonksiyon ────────────────────────────────────────────────────────────

export function buildImportPlan(input: PlanInput): ImportPlan {
  const { statement: st, account } = input
  const acc = account.id
  const blockers: string[] = []
  if (!st.check.ok) blockers.push(...st.check.issues)
  if (account.currency !== st.currency) blockers.push(`Ekstre ${st.currency}, seçili hesap ${account.currency}. TL ekstre yalnız TL hesaba yüklenebilir.`)
  if (account.type !== 'credit_card') blockers.push('Kredi kartı ekstresi yalnız kredi kartı hesabına yüklenebilir.')

  const live = input.transactions.filter(t => !t.deleted_at)
  const byId = new Map(live.map(t => [t.id, t]))
  const accTx = live.filter(t => t.accountId === acc || t.toAccountId === acc)
  const imported = input.importedTxIds ?? new Set<string>()
  const peopleById = new Map(input.people.map(p => [p.id, p]))
  const catById = new Map(input.categories.map(c => [c.id, c]))
  const accName = new Map(input.accounts.map(a => [a.id, a.name]))

  const catPath = (id?: string | null): string | undefined => {
    let c = id ? catById.get(id) : undefined
    const parts: string[] = []
    for (let i = 0; c && i < 4; i++) { parts.unshift(c.name); c = c.parentId ? catById.get(c.parentId) : undefined }
    return parts.length ? parts.join(' › ') : undefined
  }
  const describeTx = (t: Transaction): string => {
    const bits = [fmtDay(t.date), `“${t.description}”`]
    if (t.type === 'transfer') bits.push(`${accName.get(t.accountId) ?? 'hesap'} → ${accName.get(t.toAccountId ?? '') ?? 'kart'}`)
    else if (t.workspaceTransferId) bits.push('çalışma alanları arası transfer')
    else {
      bits.push(t.recipientId ? peopleById.get(t.recipientId)?.name ?? 'alıcı' : 'alıcısız')
      bits.push(catPath(t.categoryId) ?? 'kategorisiz')
    }
    bits.push(`${fmtTr(Math.abs(t.amount))} ₺`)
    if (t.isInstallment) bits.push(`taksit ${t.installIndex}/${t.installTotal}`)
    if (t.approvalStatus === 'pending') bits.push('onay bekliyor')
    return bits.join(' · ')
  }

  // Kullanıcının iade etiketi (en sık kullanılan; yoksa "İade")
  const refundTag = (() => {
    const tally = new Map<string, number>()
    for (const t of live) if (t.refundOfId || t.description.startsWith('[İade]')) for (const g of t.tags ?? []) if (foldText(g).replace('#', '') === 'iade') tally.set(g, (tally.get(g) ?? 0) + 1)
    return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'İade'
  })()

  // Hesabın açılışı: oluşturulma günü ile ilk işlemin erkeni. Bundan önceki
  // alımların kalan taksitleri açılış bakiyesinin içindedir.
  const firstTx = accTx.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null)
  const created = account.createdAt?.slice(0, 10) || null
  const openingDate = [created, firstTx].filter((x): x is string => !!x).sort()[0] ?? null
  const periodStart = isoFromDays(dayNum(st.prevStatementDate ?? addMonthsIso(st.statementDate, -1)) + 1)

  const lines = st.lines.filter(l => l.kind !== 'carry')
  const lineByIdx = new Map(lines.map(l => [l.index, l]))
  const dateOf = (l: StatementLine) => l.date ?? st.statementDate

  // Satır kimlikleri (aynı imza tekrarında sıra numarası)
  const seedOf = new Map<number, string>()
  const groupSeedOf = new Map<number, string>()
  {
    const seen = new Map<string, number>()
    for (const l of lines) {
      if (l.amount === null) continue
      const base = lineSeed(acc, l, st.statementDate, 0)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      seedOf.set(l.index, lineSeed(acc, l, st.statementDate, n))
      if (l.installment) {
        const g = installmentGroupSeed(acc, l, st.statementDate, 0)
        const k = `${g}#${l.installment.index}`
        const gn = seen.get(k) ?? 0
        seen.set(k, gn + 1)
        groupSeedOf.set(l.index, installmentGroupSeed(acc, l, st.statementDate, gn))
      }
    }
  }

  // ── 1) Eşleştirme ──
  const used = new Set<string>()
  type Via = 'imported' | 'manual' | 'net'
  const matchOf = new Map<number, { txIds: string[]; via: Via }>()
  const take = (idx: number, txIds: string[], via: Via) => {
    matchOf.set(idx, { txIds, via })
    txIds.forEach(id => used.add(id))
  }
  /** Taksit grubunun başka bir taksiti bu ekstrede toplamı farklı bir alımın
   *  satırıyla eşleşmiş: grup o alımındır (aynı işyerinden ayrı bir alım). Net
   *  tutar ya da tutar farkı sanılıp bu satırın alımı atlanmaz. Eşleşmeler
   *  1. aşamada biter; burada yalnız okunur. */
  const groupOfOtherPurchase = (t: Transaction, total: number) =>
    !!t.installGroupId && [...matchOf].some(([idx, m]) => {
      const ml = lineByIdx.get(idx)
      return !!ml?.installment && minor(ml.installment.total) !== minor(total) &&
        m.txIds.some(id => byId.get(id)?.installGroupId === t.installGroupId)
    })
  /** Taksitli satırın sistemdeki karşılığına kaç gün uzak olduğu.
   *
   *  Bankalar taksit satırının tarihini İKİ TÜRLÜ basar: kimi her taksitte
   *  ALIMIN gününü yazar (Garanti: "11 Eylül 2026 … 2.Taksit", kesim 30 Ekim),
   *  kimi o taksidin kendi gününü. Sistemdeki kayıt ise her zaman taksidin
   *  kendi ayına yazılıdır (alım + (sıra−1) ay).
   *
   *  Yalnız satır tarihine bakılınca ikinci, üçüncü taksitler sistemdeki
   *  kayıttan bir-iki ay uzak düşüyor, ±4 günlük pencereye girmiyor ve ekstre
   *  "bu alımın önceki taksitleri sistemde yok" diyip ALIMI BAŞTAN GİRMEYİ
   *  öneriyordu — aynı alım ikinci kez kaydediliyordu. İki okumanın
   *  yakın olanı alınır. */
  const instDayDiff = (t: Transaction, l: StatementLine): number => {
    const d = dateOf(l)
    const i = l.installment!.index
    return Math.min(dayDiff(t.date, d), dayDiff(t.date, addMonthsIso(d, i - 1)))
  }

  /** Grup oluşturulurken, taksitlerinden biri sistemde TEK ÇEKİM olarak duruyor
   *  mu? Dönem içi listelerde (Odeabank, QNB) banka taksit bilgisi vermez: o ayın
   *  taksiti tek çekim diye girilmiş olur. Sonraki ay ekstre gelip grubu
   *  kurduğunda o kayıt silinmezse alım iki kez sayılır. Yalnız işyeri adı
   *  birebir aynı olan, borca/iadeye bağlı olmayan kayıtlar aday. */
  const lumpInstallments = (l: StatementLine, amounts: readonly number[], dates: readonly string[]): Transaction[] => {
    const out: Transaction[] = []
    const taken = new Set<string>()
    for (let i = 0; i < amounts.length; i++) {
      const want = minor(amounts[i])
      const hit = accTx.find(t => !used.has(t.id) && !taken.has(t.id) && t.accountId === acc &&
        t.type === 'expense' && !t.isInstallment && !t.debtId && !t.debtPrincipalId && !t.refundOfId &&
        minor(t.amount) === want && dayDiff(t.date, dates[i]) <= 4 &&
        !!t.merchant && merchantKey(t.merchant) === merchantKey(l.description))
      if (hit) { taken.add(hit.id); out.push(hit) }
    }
    return out
  }

  /** Kayıt başka işyerinin ekstre satırından gelmiş: işyeri adı öğrenilmiş ve
   *  yazım farkı (sameCore) ya da aynı marka (brandOf) da değil */
  const otherMerchant = (t: Transaction, l: StatementLine) => {
    if (!t.merchant || merchantKey(t.merchant) === merchantKey(l.description) || sameCore(t.merchant, l.description)) return false
    return !sameBrand(brandOf(t.merchant), brandOf(l.description))
  }

  // 1a) Daha önce içe aktarılmış satırlar (kimlikten)
  for (const l of lines) {
    if (l.amount === null) continue
    const ids = [txIdFromSeed(seedOf.get(l.index)!)]
    if (l.installment) ids.push(txIdFromSeed(groupSeedOf.get(l.index)!, l.installment.index))
    const hit = ids.find(id => byId.has(id) && !used.has(id))
    if (hit) take(l.index, [hit], 'imported')
  }

  // 1b) Birden çok ödeme satırı tek transfere (75.130,15 + 100.000 = 175.130,15)
  // Ödeme bazen kaynak hesapsız "gelir" olarak girilmiş olur ("Kredi Kartı Ödemesi" geliri); o da ödeme sayılır
  const isCardPayment = (t: Transaction) =>
    (t.type === 'transfer' && t.toAccountId === acc) || (t.type === 'income' && t.accountId === acc)
  const payLines = lines.filter(l => l.kind === 'payment' && !matchOf.has(l.index) && l.date)
  for (const t of accTx.filter(isCardPayment)) {
    if (used.has(t.id)) continue
    const near = payLines.filter(l => !matchOf.has(l.index) && dayDiff(l.date!, t.date) <= 3)
    if (near.length < 2) continue
    const target = minor(t.amount)
    let found: StatementLine[] | null = null
    for (let i = 0; i < near.length && !found; i++)
      for (let j = i + 1; j < near.length && !found; j++) {
        if (-minor(near[i].amount!) - minor(near[j].amount!) === target) found = [near[i], near[j]]
        for (let k = j + 1; k < near.length && !found; k++)
          if (-minor(near[i].amount!) - minor(near[j].amount!) - minor(near[k].amount!) === target) found = [near[i], near[j], near[k]]
      }
    if (found) {
      // Tüm satırlar aynı transfere bağlanır; transfer bir kez "kullanılır"
      for (const l of found) matchOf.set(l.index, { txIds: [t.id], via: 'manual' })
      used.add(t.id)
    }
  }

  // 1c) Genel adaylar — en iyi puandan başlayarak açgözlü atama
  interface Cand { idx: number; txId: string; score: number }
  const cands: Cand[] = []
  for (const l of lines) {
    if (l.amount === null || matchOf.has(l.index)) continue
    const d = dateOf(l)
    const amt = minor(l.amount)
    for (const t of accTx) {
      if (used.has(t.id)) continue
      if (l.kind === 'payment') {
        if (isCardPayment(t) && minor(t.amount) === -amt && dayDiff(t.date, d) <= 3) cands.push({ idx: l.index, txId: t.id, score: dayDiff(t.date, d) })
        continue
      }
      if (t.accountId !== acc) continue
      if (l.installment) {
        if (t.type !== 'expense' || !t.isInstallment || t.installIndex !== l.installment.index) continue
        if (Math.sign(t.amount) !== Math.sign(l.amount)) continue
        const diff = Math.abs(minor(t.amount) - amt)
        const dd = instDayDiff(t, l)
        if (diff > 5 || dd > 4) continue
        // Tarih penceresi iki okumayı birden kabul ettiği için işyeri kontrolü
        // şart: aynı tutarlı, aynı sıradaki başka bir alımın taksidi bir ay
        // ötede durabilir.
        if (otherMerchant(t, l)) continue
        cands.push({ idx: l.index, txId: t.id, score: dd + diff / 100 + (t.installTotal !== l.installment.count ? 5 : 0) })
        continue
      }
      if (l.kind === 'fee') {
        if (t.type === 'expense' && minor(t.amount) === amt && dayDiff(t.date, d) <= (imported.has(t.id) && l.date ? 0 : l.date ? 4 : 10)) cands.push({ idx: l.index, txId: t.id, score: dayDiff(t.date, d) })
        // Bankanın satırını basmadığı tutar (tarihsiz) dönemdeki bir taksit olabilir:
        // Burgan Aralık 2026 ekstresi ZARA HOME 2/3 taksidini (566,67) borca katıp
        // satır basmadı. Aynı tutarlı, dönem içine düşen sistem taksidi o satırdır.
        else if (!l.date && t.type === 'expense' && t.isInstallment && minor(t.amount) === amt &&
          t.date > addMonthsIso(st.statementDate, -1) && t.date <= st.statementDate) cands.push({ idx: l.index, txId: t.id, score: 20 + dayDiff(t.date, d) })
        continue
      }
      if (l.kind === 'refund') {
        const ok = (t.type === 'expense' && minor(t.amount) === amt) ||
          (t.type === 'income' && !t.workspaceTransferId && minor(t.amount) === -amt)
        if (ok && dayDiff(t.date, d) === 0) cands.push({ idx: l.index, txId: t.id, score: 0 })
        continue
      }
      // Tek çekim harcama
      // Yalnız aynı gün: tarihi farklıysa ya ayrı harcamadır ya da (elle girilmişse) sorulur
      if (t.type === 'expense' && !t.isInstallment && minor(t.amount) === amt && dayDiff(t.date, d) === 0 && !otherMerchant(t, l)) {
        cands.push({ idx: l.index, txId: t.id, score: 0 })
      } else if (st.provisional && l.kind === 'purchase' && t.type === 'expense' && t.isInstallment &&
        Math.abs(minor(t.amount) - amt) <= 5 && dayDiff(t.date, d) <= 4) {
        // Dönem içi listelerde taksit bilgisi olmayabilir (Odeabank, QNB): satır
        // sistemdeki taksidin kendisidir; tek çekimden sonra gelir
        cands.push({ idx: l.index, txId: t.id, score: dayDiff(t.date, d) + 0.5 + Math.abs(minor(t.amount) - amt) / 100 })
      }
    }
  }
  cands.sort((a, b) => a.score - b.score)
  for (const c of cands) {
    if (matchOf.has(c.idx) || used.has(c.txId)) continue
    take(c.idx, [c.txId], 'manual')
  }

  // 1d) İadesi düşülmüş "net" taksitli giriş: 4.199,98 ₺'lik 3 taksitli alımın
  // 2.099,99'u iade edilmiş, kullanıcı alımı 2.099,99 olarak 3 taksitte girmiş.
  // Ekstrede alım ve iade iki ayrı taksit dizisidir; sistemdeki grubun toplamı
  // ikisinin farkını tutarsa her iki dizinin satırları grubun aynı sıradaki
  // taksitine bağlanır.
  {
    const sysGroups = new Map<string, Transaction[]>()
    for (const t of accTx) {
      if (t.accountId !== acc || t.type !== 'expense' || !t.installGroupId) continue
      const g = sysGroups.get(t.installGroupId)
      if (g) g.push(t)
      else sysGroups.set(t.installGroupId, [t])
    }
    const subs = new Map<string, { sign: 1 | -1; total: number; lines: StatementLine[] }>()
    for (const l of lines) {
      if (!l.installment || l.amount === null || matchOf.has(l.index)) continue
      const sign = l.amount > 0 ? 1 : -1
      const k = `${merchantKey(l.description)}|${l.installment.count}|${purchaseDateOf(l, st.statementDate).slice(0, 7)}|${sign}|${minor(l.installment.total)}`
      const e = subs.get(k)
      if (e) e.lines.push(l)
      else subs.set(k, { sign, total: l.installment.total, lines: [l] })
    }
    const entries = [...subs.entries()]
    for (const [kc, c] of entries) {
      if (c.sign !== 1) continue
      const prefix = kc.split('|').slice(0, 3).join('|')
      for (const [kr, r] of entries) {
        if (r.sign !== -1 || kr.split('|').slice(0, 3).join('|') !== prefix) continue
        const n = c.lines[0].installment!.count
        const netMinor = minor(c.total) - minor(r.total)
        const month = kc.split('|')[2]
        const group = [...sysGroups.values()].find(g =>
          g.length > 0 && g[0].installTotal === n && !g.some(t => used.has(t.id)) &&
          Math.abs(g.reduce((s2, t) => s2 + minor(t.amount), 0) - netMinor) <= n * 5 &&
          g.reduce((m, t) => (t.date < m ? t.date : m), g[0].date).slice(0, 7) === month)
        if (!group) continue
        for (const l of [...c.lines, ...r.lines]) {
          const t = group.find(x => x.installIndex === l.installment!.index)
          if (t) matchOf.set(l.index, { txIds: [t.id], via: 'net' })
        }
        group.forEach(t => used.add(t.id))
      }
    }
  }

  // ── 2) Öğrenme: eşleşen satırlar kural kitabını besler ──
  const extra: { description: string; tx: Transaction }[] = []
  for (const [idx, m] of matchOf) {
    const l = lineByIdx.get(idx)!
    const t = byId.get(m.txIds[0])
    if (t && (l.kind === 'purchase') && t.type === 'expense' && t.amount > 0) extra.push({ description: l.description, tx: t })
  }
  // Bankanın kategori etiketi → kullanıcının kategorisi. Önce bu ekstrede sistemle
  // eşleşen satırlardan öğrenilir (Garanti "Market" satırlarını hep "Market"e
  // giriyorsan), yoksa kategori adının benzerliğinden.
  const labelTally = new Map<string, Map<string, number>>()
  for (const [idx, m] of matchOf) {
    const l = lineByIdx.get(idx)!
    const t = byId.get(m.txIds[0])
    if (!l.bankCategory || !t?.categoryId || t.type !== 'expense') continue
    const k = foldText(l.bankCategory)
    const tally = labelTally.get(k) ?? new Map<string, number>()
    tally.set(t.categoryId, (tally.get(t.categoryId) ?? 0) + 1)
    labelTally.set(k, tally)
  }
  const expenseCats = input.categories.filter(c => c.scope === 'expense' && !c.isArchived)
  const bankCategory = (label: string): string | undefined => {
    const tally = labelTally.get(foldText(label))
    if (tally) {
      const [best, n] = [...tally].sort((a, b) => b[1] - a[1])[0]
      const total = [...tally.values()].reduce((s2, x) => s2 + x, 0)
      if (n / total >= 0.6) return best
    }
    // "Yeme / İçme" ~ "Yeme İçme", "Market" ~ "Market"; "Diğer"/"Kart Ödemesi" eşlenmez
    if (/^(diger|kart odemesi)$/.test(foldText(label))) return undefined
    const words = (x: string) => foldText(x).split(/[^a-z0-9]+/).filter(w => w.length >= 3)
    const lw = words(label)
    if (!lw.length) return undefined
    const same = expenseCats.filter(c => words(c.name).join(' ') === lw.join(' '))
    if (same.length === 1) return same[0].id
    // Biri ötekinin kelimelerini kapsıyor ("Sağlık / Bakım" ~ "Sağlık"); tek aday olmalı
    const near = expenseCats.filter(c => { const cw = words(c.name); return cw.length > 0 && (cw.every(w => lw.includes(w)) || lw.every(w => cw.includes(w))) })
    return near.length === 1 ? near[0].id : undefined
  }
  const rules = buildRuleBook({ transactions: live, extra, people: input.people, categories: input.categories, refundTag, bankCategory })

  // Alacak satırı → gelir (QNB "alşv ind", "Indirim": kullanıcı "Yemek Cashback" geliri olarak giriyor).
  // Anahtar tutarsızdır ("… 414.00 alşv ind" → "… alşv ind"); bu kartta aynı anahtarla girilmiş gelirlerden öğrenilir.
  const creditKey = (d: string) => merchantKey(d.replace(/\d[\d.,]*/g, ' '))
  const incomeByKey = new Map<string, Transaction[]>()
  const pushIncome = (k: string, t: Transaction) => {
    const list = incomeByKey.get(k)
    if (!list) incomeByKey.set(k, [t]); else if (!list.some(x => x.id === t.id)) list.push(t)
  }
  for (const t of accTx) if (t.type === 'income' && t.accountId === acc && t.merchant && !t.workspaceTransferId) pushIncome(creditKey(t.merchant), t)
  for (const [idx, m] of matchOf) {
    const l = lineByIdx.get(idx)!
    const t = byId.get(m.txIds[0])
    if (t && l.kind === 'refund' && t.type === 'income' && !t.workspaceTransferId) pushIncome(creditKey(l.description), t)
  }

  // ── 3) Satır satır karar ──
  const rows: Omit<PlanRow, 'stableKey'>[] = []
  const handled = new Set<number>()

  const baseRow = (l: StatementLine): Omit<PlanRow, 'status' | 'kind' | 'title' | 'reason' | 'options' | 'recommended' | 'defaultOption' | 'sideEffects' | 'stableKey'> => ({
    key: `L${l.index}`,
    lines: [l.index],
    date: dateOf(l),
    amount: l.amount,
    bonus: l.bonus,
    raw: l.description,
    installment: l.installment ?? undefined,
    foreign: l.foreign,
  })

  const ruleBits = (rule: MerchantRule | undefined) => ({
    recipientId: rule?.recipientId,
    recipientName: rule?.recipientId ? peopleById.get(rule.recipientId)?.name : undefined,
    categoryId: rule?.categoryId,
    categoryGuess: !!rule?.categoryId && !rule.categorySure,
  })

  const ruleReason = (l: StatementLine, rule: MerchantRule | undefined): string => {
    if (!rule) return ''
    const rn = rule.recipientId ? peopleById.get(rule.recipientId)?.name : undefined
    const cn = catPath(rule.categoryId)
    const catText = rule.categoryFrom === 'bank'
      ? ` Kategori, bankanın “${l.bankCategory}” etiketinden: ${cn}.`
      : rule.categoryFrom === 'keyword' ? ` Kategori, ${cn} kategorisinin anahtar kelime kuralından.` : ''
    if (rule.source === 'history') {
      const seen = rule.via ? `“${merchantLabel(l.description)}”, daha önce “${rule.via}” olarak ${rule.count} kez eşleşen işyeriyle aynı` : `“${merchantLabel(l.description)}” daha önce ${rule.count} kez eşleşti`
      return `${seen}: alıcı ${rn ?? 'yok'}` +
        (rule.categoryFrom === 'history' && cn ? (rule.categorySure ? `, kategori hep ${cn}.` : `, kategori değişken; en sık olanı (${cn}) önerildi.`) : '.') + catText
    }
    if (rule.source === 'brand') {
      return `“${rule.via?.toUpperCase()}” markasının önceki ${rule.count} alımı “${rn}” alıcısına girilmiş` +
        (rule.confidence === 'maybe' ? '; bu şube de aynı alıcı olabilir.' : '; bu şube de ona eşlendi.') +
        (rule.categoryFrom === 'history' && cn ? ` Kategori: ${cn}.` : '') + catText
    }
    if (rule.source === 'recipient') {
      return (rule.confidence === 'maybe'
        ? `İşyeri adı kayıtlı “${rn}” alıcısına benziyor (yazım biraz farklı).`
        : `İşyeri adında “${rn}” geçiyor.`) +
        (rule.categoryFrom === 'history' ? ` Kategori bu alıcıya en sık verdiğin: ${cn ?? 'yok'}.` : '') + catText
    }
    return catText.trim()
  }

  const draftFor = (l: StatementLine, rule: MerchantRule | undefined, extraFields: Partial<DraftTx> = {}): DraftTx => {
    const rn = rule?.recipientId ? peopleById.get(rule.recipientId)?.name : undefined
    return {
      type: 'expense',
      amount: l.amount!,
      date: dateOf(l),
      description: rule?.description ?? rn ?? prettyMerchant(l.description),
      merchant: merchantLabel(l.description),
      recipientId: rule?.recipientId ?? null,
      categoryId: rule?.categoryId,
      familyMemberId: rule?.familyMemberId ?? null,
      tags: rule?.tags,
      idSeed: seedOf.get(l.index)!,
      editable: true,
      ...extraFields,
    }
  }

  const sideEffectsFor = (txIds: string[], l?: StatementLine): Action[] => {
    const out: Action[] = []
    for (const id of txIds) {
      const t = byId.get(id)
      if (!t) continue
      const patch: Partial<Transaction> = {}
      if (t.approvalStatus === 'pending' && t.date <= input.todayStr) Object.assign(patch, { approvalStatus: 'approved' })
      // Faiz/ücret satırları işyeri değildir; öğrenilecek bir eşleşme yok
      if (l && !t.merchant && (l.kind === 'purchase' || l.kind === 'refund') && t.type === 'expense') patch.merchant = merchantLabel(l.description)
      // İndirim / cashback satırını gelir olarak giriyorsan o da öğrenilir
      if (l && !t.merchant && l.kind === 'refund' && t.type === 'income') patch.merchant = merchantLabel(l.description)
      if (Object.keys(patch).length) out.push({ type: 'patch', txId: id, patch })
    }
    return out
  }

  const skip: RowOption = { key: 'skip', label: 'Girme', actions: [] }
  /** Alacak satırını gelir olarak girme (vergi/harç iadesi, üyelik iadesi, cashback):
   *  gelir kategorisiyle yazılır; seçim öğrenilir, sonraki ekstrede kendiliğinden gelir olur */
  const incomeOption = (l: StatementLine, rule: MerchantRule | undefined, title: string): RowOption => {
    const rid = rule?.recipientId
    return { key: 'income', label: 'Gelir olarak gir', actions: [{ type: 'create', draft: {
      type: 'income', amount: -l.amount!, date: dateOf(l), description: title, merchant: merchantLabel(l.description),
      recipientId: rid ?? null, categoryId: rid ? recipientCategory(rid, 'income', live as Transaction[], input.categories as Category[]) : undefined,
      idSeed: seedOf.get(l.index)!, editable: true,
    } }] }
  }
  /** Benzer alıcı önerisi: önerilen alıcı / yeni alıcı / girme / başka alıcı */
  const guessOptions = (draft: DraftTx, name: string, l: StatementLine): RowOption[] => {
    const fresh = prettyMerchant(l.description)
    const bare = { ...draft, recipientId: null, description: draft.description === name ? fresh : draft.description }
    return [
      // Ayrı anahtar: eski taslakta "Alıcısız gir" (create) kararı buna dönüşmesin
      { key: 'create-guess', label: `“${name}” ile gir`, actions: [{ type: 'create', draft }] },
      { key: 'create-new', label: 'Yeni alıcıyla gir', actions: [{ type: 'create', draft: { ...bare, newRecipient: fresh } }] },
      skip,
      { key: 'create-existing', label: 'Başka alıcıyla gir', actions: [{ type: 'create', draft: { ...bare, needsRecipient: true } }] },
    ]
  }
  const keep: RowOption = { key: 'keep', label: 'Sistemdeki kayıt kalsın', actions: [] }

  /** Taksit grubu kurulurken, grubun bir taksidi sistemde tek çekim olarak
   *  bulundu (bkz. lumpInstallments): kullanıcıya iki yol sunulur. Önerilen,
   *  grubu kurup o tek çekim kaydını silmek — yoksa alım iki kez sayılır. */
  const lumpDupRow = (
    base: ReturnType<typeof baseRow>,
    rb: Partial<Omit<PlanRow, 'stableKey'>>,
    l: StatementLine,
    inst: NonNullable<StatementLine['installment']>,
    title: string,
    draftAll: DraftTx,
    draftOne: DraftTx,
    dupes: readonly Transaction[],
  ): Omit<PlanRow, 'stableKey'> => {
    const txIds = dupes.map(t => t.id)
    for (const t of dupes) used.add(t.id)
    const which = dupes.map(t => fmtDay(t.date)).join(', ')
    return {
      ...base, ...rb, status: 'review', kind: 'installment-lump-dup', title,
      match: { txIds, text: dupes.map(t => describeTx(t)).join(' · ') },
      issue: 'Bu alımın taksiti sistemde tek çekim olarak duruyor',
      reason: `${fmtTr(inst.total)} ₺'lik ${inst.count} taksitli alım. Sistemde aynı işyerinden, taksit tutarıyla birebir aynı ` +
        `${dupes.length > 1 ? `${dupes.length} tek çekim kaydı` : 'bir tek çekim kaydı'} var (${which}). ` +
        'Bu kayıt büyük olasılıkla "dönem içi işlemler" listesinden geldi: o listede banka taksit bilgisi yazmaz, taksit tek çekim gibi girilir. ' +
        'Grup kurulurken silinmezse alım iki kez sayılır.',
      options: [
        { key: 'create-dedupe', label: `Taksitli alımı kur, tek çekim kaydını sil (${dupes.length})`,
          actions: [{ type: 'delete', txIds }, { type: 'create', draft: draftAll }] },
        { key: 'create-all', label: `Yine de tüm taksitleri gir (${inst.count})`, actions: [{ type: 'create', draft: draftAll }] },
        { key: 'create-one', label: 'Yalnız bu taksiti gir', actions: [{ type: 'create', draft: draftOne }] },
        skip,
      ],
      recommended: 0, defaultOption: null, sideEffects: [],
    }
  }
  /** Yeni alıcı önerilen satırda adı benzeyen kayıtlı alıcılar: "“X” ile gir".
   *  Kategori, kural vermediyse alıcının geçmişinden gelir. */
  const similarOptions = (draft: DraftTx, l: StatementLine): RowOption[] =>
    rules.similar(l.description).map(p => ({
      key: `create-sim:${p.id}`,
      label: `“${p.name}” ile gir`,
      actions: [{ type: 'create', draft: {
        ...draft, newRecipient: undefined, recipientId: p.id,
        categoryId: draft.categoryId ?? recipientCategory(p.id, 'expense', live as Transaction[], input.categories as Category[]),
      } }],
    }))
  const similarNote = (opts: RowOption[]) => opts.length
    ? ` Benzer kayıtlı alıcı${opts.length > 1 ? 'lar' : ''}: ${opts.map(o => o.label.replace(/ ile gir$/, '')).join(', ')} — aynı yerse onu seç.`
    : ''

  // 3a) Taksitli iptal / taksitli iade kümeleri (alım hesabın açılışından sonra)
  {
    const sigOf = (l: StatementLine) => `${merchantKey(l.description)}|${l.installment!.count}|${minor(l.installment!.total)}`
    const groups = new Map<string, StatementLine[]>()
    for (const l of lines) if (l.installment && l.amount !== null) {
      const k = sigOf(l)
      const g = groups.get(k)
      if (g) g.push(l)
      else groups.set(k, [l])
    }
    for (const g of groups.values()) {
      const pd = purchaseDateOf(g[0], st.statementDate)
      if (openingDate && pd < openingDate) continue
      const credits = g.filter(l => l.amount! < 0 && !matchOf.has(l.index))
      if (!credits.length) continue
      // Taksitli iade daha önce tek iade olarak girilmiş ("Tek iade olarak gir"):
      // satırlar aşağıda "tek kayıt" diye eşleşir
      const lumpTotal = -minor(g[0].installment!.total)
      if (g.every(l => l.amount! < 0) && accTx.some(t => t.accountId === acc && t.type === 'expense' && !t.isInstallment &&
        Math.abs(minor(t.amount) - lumpTotal) <= 5 && dayDiff(t.date, pd) <= 4)) continue
      const members = g.filter(l => !matchOf.has(l.index))
      // Sistemdeki grup: eşleşmiş bir üyenin grubu ya da imzası tutan grup
      const matchedMember = g.find(l => matchOf.has(l.index))
      let groupTx: Transaction[] = []
      const gid = matchedMember ? byId.get(matchOf.get(matchedMember.index)!.txIds[0])?.installGroupId : undefined
      if (gid) groupTx = live.filter(t => t.installGroupId === gid)
      else {
        const seedGroup = txIdFromSeed(installmentGroupSeed(acc, g[0], st.statementDate))
        groupTx = live.filter(t => t.installGroupId === seedGroup)
      }
      // Borca bağlı, iadeye bağlanmış ya da kategorilere bölünmüş kayda kendiliğinden
      // dokunulmaz (AGENTS.md): grup silinmeye önerilmez, elle kontrol istenir
      const deletable = groupTx.length > 0 && groupTx.every(t => !t.debtId && !t.refundOfId && !t.categorySplits?.length)
      const locked = groupTx.length > 0 && !deletable
      const onlyCredits = members.every(l => l.amount! < 0)
      const hasFirst = members.some(l => l.installment!.index === 1)
      const net = toMajor(members.reduce((s, l) => s + minor(l.amount!), 0))
      const head = members[0]
      const rule = rules.ruleFor(head.description, head.bankCategory)
      const options: RowOption[] = []
      const recommended = 0
      if (deletable) options.push({ key: 'cancel-group', label: `Taksitli alımı iptal et (sistemdeki ${groupTx.length} kaydı sil)`, actions: [{ type: 'delete', txIds: groupTx.map(t => t.id) }] })
      // Taksitli iade TEK KAYIT olarak girilir: banka iadeyi kullanılabilir
      // limite tek seferde geri yükler, taksitlere bölmek kart borcunu
      // değiştirmez — yalnız aynı iadeyi üç satıra dağıtır. Seçeneğin kendisi
      // (toplam tutar, alıma bağlama) withRefundOptions'ta 'refund-whole'
      // olarak bu yer tutucunun yerine konur.
      if (onlyCredits && hasFirst && !deletable) options.push(WHOLE_REFUND_SLOT)
      options.push({ key: 'skip', label: 'Hiçbirini girme', actions: [] })
      options.push({
        key: 'separate', label: 'Satırları ayrı ayrı gir',
        actions: members.map(l => ({ type: 'create' as const, draft: draftFor(l, rule, l.amount! < 0 ? { description: `[İade] ${rule?.description ?? prettyMerchant(l.description)}`, tags: [...(rule?.tags ?? []), refundTag] } : {}) })),
      })
      const unclear = onlyCredits && !hasFirst && !deletable
      const title = rule?.description ?? peopleById.get(rule?.recipientId ?? '')?.name ?? prettyMerchant(head.description)
      rows.push({
        ...baseRow(head),
        key: `C${head.index}`,
        lines: members.map(l => l.index),
        amount: net,
        status: 'review',
        kind: 'cancel',
        title: `${title} · ${head.installment!.count} taksitli ${onlyCredits ? 'iade' : 'alım iptal edilmiş'}`,
        ...ruleBits(rule),
        issue: `${onlyCredits ? 'Taksitli iade' : 'İptal edilen taksitli alım'}${locked ? ' · elle kontrol et' : ''}`,
        reason: locked
          ? `${fmtDayYear(pd)} tarihli ${fmtTr(head.installment!.total)} ₺'lik alım iade edilmiş ve sistemde bu alımın ${groupTx.length} taksiti var. ` +
            'Aralarında borca bağlı, iadeye bağlanmış ya da kategorilere bölünmüş kayıt olduğu için taksitler kendiliğinden silinmez: İşlemler\'den elle kontrol et, sonra burada kararını ver.'
          : unclear
          ? `${fmtTr(head.installment!.total)} ₺'lik bir iade ${head.installment!.count} taksitte karta geri ödeniyor; bu ekstredeki taksitlerin (${members.map(l => `${l.installment!.index}/${l.installment!.count}`).join(', ')}) sistemde karşılığı yok. ` +
            'İadeyi hesabın açılış bakiyesine dahil ettiysen girme; etmediysen satırları ayrı ayrı gir.'
          : deletable
          ? `${fmtDayYear(pd)} tarihli ${fmtTr(head.installment!.total)} ₺'lik alım iade edilmiş ve sistemde bu alımın ${groupTx.length} taksiti var. Önerilen: taksit grubunu iptal et; böylece kart borcu bankayla aynı kalır.`
          : onlyCredits && hasFirst
            ? `${fmtTr(head.installment!.total)} ₺ ${head.installment!.count} taksitte karta geri ödeniyor. Banka iadenin tamamını kullanılabilir limite tek seferde geri yükler; önerilen: tek iade olarak gir. Sonraki taksitler sonraki ekstrelerde "zaten var" görünür.`
            : `${fmtDayYear(pd)} tarihli ${fmtTr(head.installment!.total)} ₺'lik taksitli alım iade edilmiş; sistemde bu alımın taksitleri yok. Bu satırların karta net etkisi ${fmtTr(net)} ₺. Önerilen: hiçbirini girme.`,
        options,
        recommended: unclear || locked ? null : recommended,
        defaultOption: null,
        sideEffects: [],
      })
      members.forEach(l => handled.add(l.index))
    }
  }

  // 3b) Aynı işyerinden aynı tutarda çekim + iade (net sıfır) — ikisi de sistemde yoksa
  for (const r of lines) {
    if (r.kind !== 'refund' || r.installment || handled.has(r.index) || matchOf.has(r.index)) continue
    const twin = lines.find(p => p.kind === 'purchase' && !p.installment && !handled.has(p.index) && !matchOf.has(p.index) &&
      merchantKey(p.description) === merchantKey(r.description) && minor(p.amount!) === -minor(r.amount!) && dayDiff(dateOf(p), dateOf(r)) <= 10)
    if (!twin) continue
    const rule = rules.ruleFor(twin.description, twin.bankCategory)
    const purchaseDraft = draftFor(twin, rule)
    const purchaseId = txIdFromSeed(purchaseDraft.idSeed)
    const matchedSibling = lines.find(p => p !== twin && matchOf.has(p.index) && merchantKey(p.description) === merchantKey(twin.description) && minor(p.amount ?? 0) === minor(twin.amount!))
    rows.push({
      ...baseRow(twin),
      key: `N${twin.index}`,
      lines: [twin.index, r.index],
      amount: 0,
      status: 'review',
      kind: 'net-zero',
      title: `${purchaseDraft.description} · çekim ve iadesi`,
      ...ruleBits(rule),
      issue: matchedSibling ? 'Çift çekim + iade' : 'Çekim ve aynı tutarda iade',
      reason: (matchedSibling
        ? `${fmtDay(dateOf(matchedSibling))} tarihli aynı tutardaki çekim sistemde kayıtlı. ${fmtDay(dateOf(twin))} tarihli ikinci çekim ile ${fmtDay(dateOf(r))} tarihli iade birbirini sıfırlıyor.`
        : `${fmtDay(dateOf(twin))} tarihli çekim ${fmtDay(dateOf(r))} tarihinde aynı tutarla iade edilmiş; karta net etkisi 0.`) +
        ' Önerilen: ikisini de girme (daha önce bu tür çiftleri girmemişsin).',
      options: [
        { key: 'skip', label: 'İkisini de girme (net 0)', actions: [] },
        { key: 'both', label: 'İkisini de gir', actions: [
          { type: 'create', draft: purchaseDraft },
          { type: 'create', draft: draftFor(r, rule, { description: `[İade] ${purchaseDraft.description}`, refundOfId: purchaseId, tags: [...(rule?.tags ?? []), refundTag] }) },
        ] },
      ],
      recommended: 0,
      defaultOption: null,
      sideEffects: [],
    })
    handled.add(twin.index)
    handled.add(r.index)
  }

  /** İadenin bağlanabileceği alımlar: aynı işyeri/alıcı (`candidates`) ve bu
   *  karttaki öteki alımlar (`more`). Her alacak satırında kullanılır: iade
   *  satırı, taksitli iade, sistemde zaten olan iade (bkz. 5. adım). */
  const refundLinkFor = (l: StatementLine, rule: ReturnType<typeof rules.ruleFor>) => {
    const key = merchantKey(l.description)
    const refundMinor = -minor(l.amount!)
    const ld = dayNum(dateOf(l))
    // Bağlanabilecek alımlar: bu karttaki, iadeden önceki, iadeden küçük olmayan giderler
    const pool = accTx.filter(t => t.accountId === acc && t.type === 'expense' && t.amount > 0 && !t.refundOfId &&
      dayNum(t.date) <= ld && ld - dayNum(t.date) <= 365 && minor(t.amount) >= refundMinor)
    // Benzerlik (0..1): bankanın işyeri adı (birebir, bankadan bankaya yazım farkı,
    // aynı marka) ya da alıcının adı iadenin metnine ne kadar benziyor. Alıcı
    // eşleştirmesiyle aynı ölçü (merchant-match.ts): "YEMEKPAY /YEMEKSEPE" ile
    // "YEMEKSEPETIPAY/YEMEKSEPISTANBUL" aynı işyeri; elle girilmiş, işyeri adı
    // olmayan "Yemeksepeti" alıcılı kayıt da aday olur.
    const brandL = brandOf(l.description)
    const coreL = merchantCore(l.description).joined
    const textSim = (text?: string | null) => {
      if (!text) return 0
      if (merchantKey(text) === key) return 1
      if (sameCore(text, l.description)) return 0.95
      const b = brandOf(text)
      if (b && brandL && b === brandL) return 0.9
      // Biri ötekinin kesik hali: "yemeksepe" ~ "yemeksep" (bankalar adı farklı yerden keser)
      const c = merchantCore(text).joined
      return c.length >= 6 && coreL.length >= 6 && (c.startsWith(coreL) || coreL.startsWith(c)) ? 0.85 : 0
    }
    const nameSim = (pid?: string | null) => {
      if (!pid) return 0
      if (rule?.recipientId === pid) return 1
      const n = peopleById.get(pid)?.name
      return n ? nameScore(n, l.description) : 0
    }
    const simOf = new Map<string, number>()
    const simTx = (t: Transaction) => {
      const v = Math.max(textSim(t.merchant), nameSim(t.recipientId), Math.min(0.85, nameScore(t.description, l.description)))
      simOf.set(t.id, v)
      return v
    }
    const origins = pool.filter(t => ld - dayNum(t.date) <= 180 && simTx(t) >= MAYBE)
    const isExact = (t: Transaction) => minor(t.amount) === refundMinor
    const cand = (t: Transaction): RefundCandidate => ({
      txId: t.id, title: t.description, date: t.date, amount: t.amount,
      who: t.recipientId ? peopleById.get(t.recipientId)?.name : undefined, exact: isExact(t),
      patch: {
        refundOfId: t.id, description: `[İade] ${t.description}`, recipientId: t.recipientId ?? null, categoryId: t.categoryId,
        familyMemberId: t.familyMemberId ?? null, tags: [...(t.tags ?? []).filter(x => x !== refundTag), refundTag], linkFill: true,
      },
    })
    const linkFields = (c: RefundCandidate): Partial<DraftTx> => ({
      refundOfId: c.patch.refundOfId, description: c.patch.description, recipientId: c.patch.recipientId,
      categoryId: c.patch.categoryId, familyMemberId: c.patch.familyMemberId, tags: c.patch.tags,
    })
    // Aynı ekstredeki alımlar da aday: iade çoğu zaman aynı listedeki alımın
    // iadesidir (Yemeksepeti siparişi ve iadesi aynı gün). Sistemle eşleşmişse
    // o kayıt, değilse bu onayla girilecek kaydın kimliği bağlanır.
    const knownIds = new Set(origins.map(t => t.id))
    const fromLines: RefundCandidate[] = []
    const otherLines: RefundCandidate[] = []
    for (const p of lines) {
      if (p === l || p.kind !== 'purchase' || p.amount === null) continue
      // Taksitli alım: bu ekstrede başlayan (1. taksit) yeni alım aday olur, tutarı
      // alımın toplamıdır; iade grubun 1. taksit kaydına bağlanır. Sistemde olan
      // taksitler zaten karttaki alımlar arasında.
      const newInst = p.installment && !matchOf.has(p.index) ? p.installment : null
      if (p.installment && !matchOf.has(p.index) && p.installment.index !== 1) continue
      const pAmount = newInst ? newInst.total : p.amount
      if (minor(pAmount) < refundMinor) continue
      const pd = dayNum(dateOf(p))
      if (pd > ld || ld - pd > 180) continue
      const pr = rules.ruleFor(p.description, p.bankCategory)
      const sim = Math.max(textSim(p.description), nameSim(pr?.recipientId))
      const m = matchOf.get(p.index)
      if (m) {
        const t = byId.get(m.txIds[0])
        if (t && t.type === 'expense' && !knownIds.has(t.id)) {
          knownIds.add(t.id)
          simOf.set(t.id, Math.max(sim, simOf.get(t.id) ?? 0))
          ;(sim >= MAYBE ? fromLines : otherLines).push(cand(t))
        }
        continue
      }
      const txId = newInst ? txIdFromSeed(groupSeedOf.get(p.index)!, 1) : txIdFromSeed(seedOf.get(p.index)!)
      simOf.set(txId, sim)
      const pTitle = pr?.description ?? (pr?.recipientId ? peopleById.get(pr.recipientId)?.name : undefined) ?? prettyMerchant(p.description)
      ;(sim >= MAYBE ? fromLines : otherLines).push({
        txId, title: newInst ? `${pTitle} · ${newInst.count} taksit` : pTitle, date: dateOf(p), amount: pAmount, fromStatement: true,
        who: pr?.recipientId ? peopleById.get(pr.recipientId)?.name : undefined, exact: minor(pAmount) === refundMinor,
        patch: {
          refundOfId: txId, description: `[İade] ${pTitle}`, recipientId: pr?.recipientId ?? null, categoryId: pr?.categoryId,
          familyMemberId: pr?.familyMemberId ?? null, tags: [...(pr?.tags ?? []).filter(x => x !== refundTag), refundTag], linkFill: true,
        },
      })
    }
    // Sıra: tutarı tutan önce, sonra iadeye en yakın tarih
    const near = (c: RefundCandidate) => Math.abs(ld - dayNum(c.date))
    const candidates = [...origins.map(cand), ...fromLines].sort((a, b) => (Number(b.exact) - Number(a.exact)) || (near(a) - near(b)))
    // "Diğer…": bu karttaki öteki alımlar ve bu ekstredeki öteki alımlar; benzerliği
    // yüksek olan önce (0,1'lik basamaklarla), sonra iadeye en yakın tarih
    const simC = (c: RefundCandidate) => Math.floor((simOf.get(c.txId) ?? 0) * 10)
    const more = [...pool.filter(t => !knownIds.has(t.id)).map(t => { if (!simOf.has(t.id)) simTx(t); return cand(t) }), ...otherLines]
      .sort((a, b) => (simC(b) - simC(a)) || (near(a) - near(b)))
      .slice(0, 80)
    const exactCand = candidates.find(c => c.exact)
    return { candidates, more, exactCand, origins, linkFields }
  }

  // 3c) Kalan satırlar
  for (const l of lines) {
    if (handled.has(l.index)) continue
    handled.add(l.index)
    const base = baseRow(l)

    if (l.kind === 'bonus') {
      rows.push({
        ...base, status: 'info', kind: 'bonus', title: l.description, options: [], recommended: null, defaultOption: null, sideEffects: [],
        reason: l.bonus! < 0
          ? 'Bonusla ödenen tutar. Tamamen bonusla ödenen alışveriş girilmez; kısmen ödenende ekstrenin tutar sütunu zaten kalan kısmı gösterir.'
          : 'Kazanılan bonus. Kart borcunu etkilemez.',
      })
      continue
    }

    const m = matchOf.get(l.index)
    if (m) {
      const t = byId.get(m.txIds[0])!
      const pending = m.txIds.some(id => byId.get(id)?.approvalStatus === 'pending')
      const diffMinor = l.installment && m.via !== 'net' ? Math.abs(minor(t.amount) - minor(l.amount!)) : 0
      rows.push({
        ...base,
        status: 'exists',
        kind: l.kind === 'payment' ? 'payment' : l.kind === 'fee' ? 'fee' : l.installment ? 'installment' : l.kind === 'refund' ? 'refund' : 'purchase',
        title: l.kind === 'payment' ? 'Kart ödemesi' : t.description,
        recipientId: t.recipientId ?? undefined,
        recipientName: t.recipientId ? peopleById.get(t.recipientId)?.name : undefined,
        categoryId: t.categoryId,
        match: { txIds: m.txIds, text: describeTx(t) },
        reason: (m.via === 'imported' ? 'Bu satır daha önce içe aktarılmış.'
          : m.via === 'net' ? `Bu alımın bir kısmı taksitli iade edilmiş; sistemde iadesi düşülmüş net tutarla (${fmtTr(t.amount)} ₺) kayıtlı. Tekrar girilmez.`
          : 'Sistemde aynı tutarda, tarihi uyan kayıt bulundu; tekrar girilmez.') +
          (pending ? ' Kayıt "onay bekliyor" durumundaydı; ekstrede görüldüğü için onaylanacak.' : '') +
          (diffMinor ? ` Taksit tutarı bankadakinden ${fmtTr(diffMinor / 100)} ₺ farklı (kuruş yuvarlaması).` : ''),
        note: diffMinor ? `${fmtTr(diffMinor / 100)} ₺ kuruş farkı` : undefined,
        options: [keep], recommended: 0, defaultOption: 0,
        sideEffects: sideEffectsFor(m.txIds, l),
      })
      continue
    }

    if (l.kind === 'payment') {
      // Karta ödeme genelde banka hesabından transfer olarak girilir
      const sources = new Map<string, number>()
      for (const t of accTx) if (t.type === 'transfer' && t.toAccountId === acc) sources.set(t.accountId, (sources.get(t.accountId) ?? 0) + 1)
      const from = [...sources].sort((a, b) => b[1] - a[1])[0]?.[0]
      rows.push({
        ...base, status: 'review', kind: 'payment', title: 'Kart ödemesi',
        issue: 'Ödemenin sistemde karşılığı yok',
        reason: `${fmtDay(dateOf(l))} tarihinde karta ${fmtTr(-l.amount!)} ₺ ödeme yapılmış, ama ±3 gün içinde bu tutarda bir transfer bulunamadı.` +
          ' Ödemeyi hesap dökümünden girecek olsan da burada transfer olarak girebilirsin.',
        options: [
          { key: 'skip', label: 'Girme (hesap dökümünden girilecek)', actions: [] },
          ...(from ? [{ key: 'transfer', label: `Transfer olarak gir: ${accName.get(from)} → kart`, actions: [{ type: 'create' as const, draft: {
            type: 'transfer' as const, amount: -l.amount!, date: dateOf(l), description: 'Kredi Kartı Ödemesi', fromAccountId: from,
            idSeed: seedOf.get(l.index)!, editable: false,
          } }] }] : []),
        ],
        recommended: null, defaultOption: null, sideEffects: [],
      })
      continue
    }

    if (l.kind === 'fee') {
      const label = feeLabel(l.description)
      // Önceki aynı adlı kayıt (önce bu hesapta) alıcı/kategoriyi verir
      const prev = [...accTx, ...live].filter(t => t.type === 'expense' && foldText(t.description) === foldText(label)).sort((a, b) => b.date.localeCompare(a.date))[0]
      const bankCat = input.categories.find(c => c.scope === 'expense' && !c.isArchived && foldText(c.name) === 'banka giderleri')
      const categoryId = prev?.categoryId ?? bankCat?.id
      const recipientId = prev?.recipientId ?? input.people.find(p => p.role === 'recipient' && !p.isArchived && foldText(p.name).includes(st.bank))?.id
      rows.push({
        ...base, status: 'new', kind: 'fee', title: label,
        recipientId, recipientName: recipientId ? peopleById.get(recipientId)?.name : undefined, categoryId,
        reason: `${l.date ? '' : 'Tarihsiz faiz/ücret satırı: kesim tarihine yazılır. '}` +
          (prev ? `Önceki “${label}” kaydın gibi: ${prev.recipientId ? peopleById.get(prev.recipientId)?.name : 'alıcısız'}, ${catPath(categoryId) ?? 'kategorisiz'}.` : `Kategori: ${catPath(categoryId) ?? 'seçilmeli'}.`),
        note: foldText(label).includes('gec odeme') || foldText(label).includes('gecikme') ? 'Son ödeme gününden sonra ödendiği için işlemiş.' : undefined,
        options: [{ key: 'create', label: 'Gir', actions: [{ type: 'create', draft: {
          type: 'expense', amount: l.amount!, date: dateOf(l), description: label, merchant: undefined,
          recipientId: recipientId ?? null, categoryId, idSeed: seedOf.get(l.index)!, editable: true,
        } }] }, skip],
        recommended: 0, defaultOption: 0, sideEffects: [],
      })
      continue
    }

    const rule = rules.ruleFor(l.description, l.bankCategory)
    const rb = ruleBits(rule)
    const title = rule?.description ?? rb.recipientName ?? prettyMerchant(l.description)

    if (l.installment) {
      const inst = l.installment
      const pd = purchaseDateOf(l, st.statementDate)
      // Tek seferde girilmiş taksitli alım (Bluemint 4.600, "Turknet — verilen borç")
      const lump = accTx.find(t => t.accountId === acc && t.type === 'expense' && !t.isInstallment &&
        Math.abs(minor(t.amount) - minor(Math.sign(l.amount!) * inst.total)) <= 5 && dayDiff(t.date, pd) <= 4)
      if (lump) {
        rows.push({
          ...base, ...rb, status: 'exists', kind: 'lump', title: lump.description,
          match: { txIds: [lump.id], text: describeTx(lump) },
          reason: `Bu alımı taksitler yerine tek seferde (${fmtTr(inst.total)} ₺) girmişsin. Taksitleri ayrıca girilmez.`,
          options: [keep], recommended: 0, defaultOption: 0, sideEffects: sideEffectsFor([lump.id]),
        })
        continue
      }
      if (openingDate && pd < openingDate) {
        rows.push({
          ...base, ...rb, status: 'exists', kind: 'opening', title,
          match: { txIds: [], text: `Alım ${fmtDayYear(pd)} · hesabın açılışından (${fmtDayYear(openingDate)}) önce` },
          reason: 'Bu taksit, hesabı açarken girdiğin açılış bakiyesinin içinde. Girilirse iki kez sayılır.',
          options: [keep, { key: 'create', label: 'Yine de gir', actions: [{ type: 'create', draft: draftFor(l, rule) }] }],
          recommended: 0, defaultOption: 0, sideEffects: [],
        })
        continue
      }
      // Aynı sıradaki taksit sistemde farklı tutarla (ör. iadesi düşülmüş net tutar)
      const diffTx = accTx.find(t => !used.has(t.id) && t.type === 'expense' && t.isInstallment && t.installIndex === inst.index &&
        t.installTotal === inst.count && instDayDiff(t, l) <= 4 &&
        (rule?.recipientId ? t.recipientId === rule.recipientId : true) &&
        // Pencere iki tarih okumasını birden kabul ettiğinden başka işyerinin
        // bir ay ötedeki aynı sıradaki taksidi aday olabiliyordu
        !otherMerchant(t, l) &&
        !groupOfOtherPurchase(t, inst.total))
      if (diffTx && diffTx.merchant && merchantKey(diffTx.merchant) === merchantKey(l.description)) {
        // Önceki ekstrede iadesiyle birlikte "net" eşleşmiş grubun taksiti
        used.add(diffTx.id)
        rows.push({
          ...base, ...rb, status: 'exists', kind: 'installment', title: diffTx.description,
          match: { txIds: [diffTx.id], text: describeTx(diffTx) },
          reason: `Bu alımın bir kısmı iade edilmiş; sistemde iadesi düşülmüş net tutarla (${fmtTr(diffTx.amount)} ₺) kayıtlı. Önceki ekstrede de böyle eşleşmişti.`,
          options: [keep], recommended: 0, defaultOption: 0, sideEffects: sideEffectsFor([diffTx.id], l),
        })
        continue
      }
      if (diffTx) {
        used.add(diffTx.id)
        rows.push({
          ...base, ...rb, status: 'review', kind: 'amount-diff', title: diffTx.description,
          match: { txIds: [diffTx.id], text: describeTx(diffTx) },
          issue: 'Sistemde farklı tutarla kayıtlı',
          reason: `Ekstrede ${inst.index}/${inst.count}. taksit ${fmtTr(l.amount!)} ₺; sistemdeki aynı taksit ${fmtTr(diffTx.amount)} ₺. ` +
            'Alımın bir kısmını iade edip net tutarı girmiş olabilirsin.',
          options: [
            { key: 'keep', label: 'Sistemdeki tutar doğru', actions: [] },
            { key: 'fix', label: `Ekstredeki tutarla düzelt (${fmtTr(l.amount!)} ₺)`, actions: [{ type: 'patch', txId: diffTx.id, patch: { amount: l.amount! } }] },
          ],
          recommended: null, defaultOption: null, sideEffects: sideEffectsFor([diffTx.id], l),
        })
        continue
      }
      const seed = groupSeedOf.get(l.index)!
      if (l.amount! > 0 && inst.index === 1) {
        const amounts = bankInstallmentAmounts(inst.total, inst.count, l.amount!)
        const dates = amounts.map((_, i) => addMonthsIso(pd, i))
        const draft = draftFor(l, rule, {
          amount: inst.total, date: pd, idSeed: seed,
          installments: { amounts, dates },
        })
        const dupes = lumpInstallments(l, amounts, dates)
        if (dupes.length) { rows.push(lumpDupRow(base, rb, l, inst, title, draft, draftFor(l, rule), dupes)); continue }
        const isNew = !rule?.recipientId
        const guess = !isNew && rule?.confidence === 'maybe'
        if (guess) {
          rows.push({
            ...base, ...rb, status: 'review', kind: 'installment-new', title,
            issue: `Alıcı “${rb.recipientName}” mı? · yeni taksitli alım`,
            reason: `Yeni taksitli alım: ${inst.count} taksit oluşturulur (toplam ${fmtTr(inst.total)} ₺). ${ruleReason(l, rule)}`,
            options: guessOptions(draft, rb.recipientName!, l),
            recommended: 0, defaultOption: null, sideEffects: [],
          })
          continue
        }
        const sims = isNew ? similarOptions(draft, l) : []
        rows.push({
          ...base, ...rb, status: isNew ? 'review' : 'new', kind: 'installment-new', title,
          newRecipient: isNew,
          issue: isNew ? (sims.length ? 'Yeni alıcı mı? · yeni taksitli alım' : 'Yeni alıcı · yeni taksitli alım') : undefined,
          reason: `Yeni taksitli alım: ${inst.count} taksit oluşturulur (toplam ${fmtTr(inst.total)} ₺; bankanın bölüşümüyle ilk taksit ${fmtTr(amounts[0])} ₺, diğerleri ${fmtTr(amounts[1] ?? amounts[0])} ₺). ` +
            (isNew ? `Bu işyeri daha önce hiç geçmemiş; önerilen yeni alıcı “${prettyMerchant(l.description)}”.${similarNote(sims)}` : ruleReason(l, rule)),
          options: isNew
            ? [{ key: 'create-new', label: 'Yeni alıcıyla gir', actions: [{ type: 'create', draft: { ...draft, newRecipient: prettyMerchant(l.description), description: draft.description } }] },
               ...sims,
               { key: 'create', label: 'Alıcısız gir', actions: [{ type: 'create', draft }] }, skip,
               // Sonda: kayıtlı kararlar seçenek sırasıyla tutulur, eski indeksler kaymasın
               { key: 'create-existing', label: 'Var olan alıcıyla gir', actions: [{ type: 'create', draft: { ...draft, needsRecipient: true } }] }]
            : [{ key: 'create', label: 'Gir', actions: [{ type: 'create', draft }] }, skip],
          recommended: 0, defaultOption: isNew ? null : 0, sideEffects: [],
        })
        continue
      }
      // Grubun önceki taksitleri sistemde yok: tüm grubu oluşturmak önerilir
      if (l.amount! > 0) {
        const amounts = bankInstallmentAmounts(inst.total, inst.count, inst.index === 1 ? l.amount! : toMajor(minor(inst.total) - (inst.count - 1) * minor(l.amount!)))
        const dates = amounts.map((_, i) => addMonthsIso(pd, i))
        const draftAll = draftFor(l, rule, {
          amount: inst.total, date: pd, idSeed: seed,
          installments: { amounts, dates },
        })
        const dupes = lumpInstallments(l, amounts, dates)
        if (dupes.length) { rows.push(lumpDupRow(base, rb, l, inst, title, draftAll, draftFor(l, rule), dupes)); continue }
        rows.push({
          ...base, ...rb, status: 'review', kind: 'installment-missing', title,
          issue: 'Taksitli alımın önceki taksitleri sistemde yok',
          reason: `${fmtDayYear(pd)} tarihli ${fmtTr(inst.total)} ₺'lik ${inst.count} taksitli alımın ${inst.index}. taksiti; sistemde bu alıma ait kayıt bulunamadı. ` +
            `Önerilen: alımı ${inst.count} taksitiyle birlikte gir (geçmiş taksitler kendi tarihlerine yazılır).`,
          options: [
            { key: 'create-all', label: `Tüm taksitleri gir (${inst.count})`, actions: [{ type: 'create', draft: draftAll }] },
            { key: 'create-one', label: 'Yalnız bu taksiti gir', actions: [{ type: 'create', draft: draftFor(l, rule) }] },
            skip,
          ],
          recommended: 0, defaultOption: null, sideEffects: [],
        })
        continue
      }
      // Eşleşmemiş tek taksit iadesi (kümeye girmeyen) → tek iade satırı
      rows.push({
        ...base, ...rb, status: 'review', kind: 'refund', title: `[İade] ${title}`,
        issue: 'Taksitli iadenin karşılığı yok',
        reason: `${inst.count} taksitli bir iadenin ${inst.index}. taksiti; sistemde karşılığı bulunamadı.`,
        options: [
          { key: 'create', label: 'İade olarak gir', actions: [{ type: 'create', draft: draftFor(l, rule, { description: `[İade] ${title}`, tags: [...(rule?.tags ?? []), refundTag] }) }] },
          skip,
        ],
        recommended: 0, defaultOption: null, sideEffects: [],
      })
      continue
    }

    // Olası mükerrer iade: ±4 günde eşleşmemiş ama sistemde bu kartta aynı tutarlı
    // bir iade kaydı var (elle, çoğu zaman ileri tarihli girilmiş; onay bekliyor
    // olabilir). Yeni iade/gelir önerilmeden önce sorulur. İşyeri adı taşıyan onaylı
    // kayıt zaten bir ekstre satırına bağlanmıştır (içe aktarılmış ya da eşleşip
    // işyeri öğrenilmiş): her ay aynı tutarda gelen alacak (öğrenilmiş gelir) aday
    // olmaz; onay bekleyen kayıt her zaman adaydır. Onay, işyeri öğrenimi ve tarih
    // düzeltmesi yalnız "Aynı kayıt" seçilirse uygulanır (seçeneğin eylemleri;
    // sideEffects seçimden bağımsız uygulanır) — "Yine de gir" bekleyen kaydı
    // onaylamaz. Kaydın tarihi ekstredeki güne çekilir (classify-account.ts'deki
    // "Aynı kayıt (tarihi … olsun)" gibi): ekstre yeniden yüklenirse satır ±4
    // günlük doğrudan eşleşmeyle "zaten var" olur, yeni iade diye sorulmaz.
    if (l.kind === 'refund') {
      const amt = minor(l.amount!)
      const ld = dateOf(l)
      const dup = accTx
        .filter(t => !used.has(t.id) && !imported.has(t.id) && t.accountId === acc && dayDiff(t.date, ld) <= REFUND_DUP_DAYS &&
          (t.approvalStatus === 'pending' || !t.merchant || dayDiff(t.date, ld) <= 4) &&
          ((t.type === 'expense' && minor(t.amount) === amt) || (t.type === 'income' && !t.workspaceTransferId && minor(t.amount) === -amt)))
        .sort((a, b) => (Number(b.approvalStatus === 'pending') - Number(a.approvalStatus === 'pending')) || (dayDiff(a.date, ld) - dayDiff(b.date, ld)))[0]
      if (dup) {
        used.add(dup.id)
        const pending = dup.approvalStatus === 'pending'
        const moveDate = dup.date !== ld
        // Onay/işyeri yaması ile tarih tek yamada (commit aynı kaydın yamalarını zaten birleştirir)
        const fx = sideEffectsFor([dup.id], l)[0]
        const patch: Partial<Transaction> = { ...(fx?.type === 'patch' ? fx.patch : {}), ...(moveDate ? { date: ld } : {}) }
        rows.push({
          ...base, ...rb, status: 'review', kind: 'possible-dup', title: `[İade] ${title}`,
          match: { txIds: [dup.id], text: describeTx(dup) },
          issue: 'Olası mükerrer iade',
          reason: `Sistemde ${dayDiff(dup.date, ld)} gün arayla aynı tutarda bir iade kaydı var (iadeler bankaya geç düşebilir). Aynı iade olabilir.` +
            (moveDate ? ` Aynı iadeyse kaydın tarihi ekstredeki gibi ${fmtDay(ld)} olarak düzeltilir (yeni kayıt girilmez, sonraki yüklemelerde doğrudan eşleşir).` : '') +
            (pending ? ` Kayıt onay bekliyor; aynı kayıt seçilirse onaylanır.` : ''),
          options: [
            { key: 'keep', label: moveDate ? `Aynı kayıt (tarihi ${fmtDay(ld)} olsun)` : 'Atla, zaten var', actions: Object.keys(patch).length ? [{ type: 'patch', txId: dup.id, patch }] : [] },
            { key: 'standalone', label: 'Yine de gir (bağımsız iade)', actions: [{ type: 'create', draft: draftFor(l, rule, { description: `[İade] ${title}`, tags: [...(rule?.tags ?? []), refundTag] }) }] },
          ],
          recommended: 0, defaultOption: null, sideEffects: [],
        })
        continue
      }
    }

    let asIncome = l.kind === 'refund' ? incomeByKey.get(creditKey(l.description)) : undefined
    let learnedIncome = !!asIncome?.length
    // Öğrenilmemiş indirim satırı: bu kartta en sık girilen gelir biçimi önerilir (karar sorulur)
    if (!asIncome?.length && l.kind === 'refund' && /\b(indirim|alsv ind|cashback)\b|kampanya/.test(foldText(l.description))) {
      // Gelir olarak girilmiş kart ödemeleri öneri olamaz: bu ekstrede ödeme satırıyla
      // eşleşenler ve kategorisiz olanlar ("Kredi Kartı Ödemesi" geliri) sayılmaz
      const paymentTx = new Set<string>()
      for (const [idx, m] of matchOf) if (lineByIdx.get(idx)?.kind === 'payment') m.txIds.forEach(id => paymentTx.add(id))
      const incomes = accTx.filter(t => t.type === 'income' && t.accountId === acc && !t.workspaceTransferId && !!t.categoryId && !paymentTx.has(t.id))
      const tally = new Map<string, Transaction[]>()
      for (const t of incomes) { const k = `${t.description}|${t.recipientId ?? ''}|${t.categoryId ?? ''}`; tally.set(k, [...(tally.get(k) ?? []), t]) }
      asIncome = [...tally.values()].sort((a, b) => b.length - a.length)[0]
      learnedIncome = false
    }
    if (asIncome?.length) {
      const last = asIncome.slice().sort((a, b) => b.date.localeCompare(a.date))[0]
      const draft: DraftTx = {
        type: 'income', amount: -l.amount!, date: dateOf(l), description: last.description, merchant: merchantLabel(l.description),
        recipientId: last.recipientId ?? null, categoryId: last.categoryId ?? undefined, idSeed: seedOf.get(l.index)!, editable: true,
      }
      rows.push({
        ...base, status: learnedIncome ? 'new' : 'review', kind: 'income', title: last.description,
        recipientId: last.recipientId ?? undefined, recipientName: last.recipientId ? peopleById.get(last.recipientId)?.name : undefined, categoryId: last.categoryId ?? undefined,
        issue: learnedIncome ? undefined : 'İndirim satırı',
        reason: learnedIncome
          ? `Bu karttaki ${asIncome.length} benzer alacak satırı “${last.description}” geliri olarak girilmiş; bu da öyle girilir.`
          : `İndirim satırı. Bu kartta alacakları genelde “${last.description}” geliri olarak giriyorsun (${asIncome.length} kayıt); öyle önerildi. Seçimin öğrenilir.`,
        options: [{ key: 'income', label: 'Gelir olarak gir', actions: [{ type: 'create', draft }] }, { key: 'standalone', label: 'İade olarak gir', actions: [{ type: 'create', draft: draftFor(l, rule, { description: `[İade] ${title}`, tags: [...(rule?.tags ?? []), refundTag] }) }] }, skip],
        recommended: 0, defaultOption: learnedIncome ? 0 : null, sideEffects: [],
      })
      continue
    }

    if (l.kind === 'refund') {
      const { candidates, more, exactCand, origins, linkFields } = refundLinkFor(l, rule)

      const standalone = draftFor(l, rule, { description: `[İade] ${title}`, tags: [...(rule?.tags ?? []), refundTag] })
      const options: RowOption[] = []
      const exact = exactCand && !exactCand.fromStatement ? origins.find(t => t.id === exactCand.txId) : undefined
      if (candidates.length || more.length) options.push({ key: 'link', label: 'İade, alıma bağla', actions: [{ type: 'create', draft: exactCand
        ? { ...standalone, ...linkFields(exactCand) }
        : { ...standalone, needsRefundOf: true } }] })
      options.push({ key: 'standalone', label: 'Bağımsız iade olarak gir', actions: [{ type: 'create', draft: standalone }] }, incomeOption(l, rule, title), skip)
      rows.push({
        ...base, ...rb, status: 'review', kind: 'refund', title: `[İade] ${exactCand?.title ?? title}`,
        match: exact ? { txIds: [exact.id], text: describeTx(exact) } : undefined,
        refundLink: options[0].key === 'link' ? { candidates, more } : undefined,
        issue: exactCand ? 'İade — asıl alım bulundu' : candidates.length ? 'İade — hangi alımın?' : 'İadenin alımı bulunamadı',
        reason: exactCand
          ? `${fmtTr(-l.amount!)} ₺ iade; ${fmtDay(exactCand.date)} tarihli aynı tutardaki alımın${exactCand.fromStatement ? ' (bu ekstrede)' : ''} iadesi görünüyor. Önerilen: “[İade] …” olarak, alıma bağlı gir.`
          : candidates.length
            ? `${fmtTr(-l.amount!)} ₺ iade. Bu işyerinden aynı tutarda alım yok ama ${candidates.length} alım var (parça iadesi olabilir). Hangisinin iadesiyse “İade, alıma bağla” ile seç.`
            : `${fmtTr(-l.amount!)} ₺ iade. Son 180 günde bu işyerinden alım yok. Önerilen: bağımsız iade olarak gir; istersen “İade, alıma bağla” ile karttaki başka bir alımı seç.`,
        options, recommended: exactCand ? 0 : options.findIndex(o => o.key === 'standalone'), defaultOption: null, sideEffects: [],
      })
      continue
    }

    // Tek çekim harcama
    // İşyeri adı taşıyan kayıt başka bir ekstre satırına bağlanmıştır: işyeri
    // farklıysa (EMAAR AVM ≠ ERENKÖY EKMEK) aynı tutar tesadüftür, mükerrer sorulmaz
    // Bu hesabın ekstresinden girilmiş kayıt bankanın tarihini taşır: tarihi
    // farklıysa ayrı harcamadır, sorulmaz. Yalnız elle girilmiş kayıt sorulur.
    const ld = dateOf(l)
    const near = accTx.filter(t => !used.has(t.id) && !imported.has(t.id) && t.accountId === acc && t.type === 'expense' && !t.isInstallment &&
      minor(t.amount) === minor(l.amount!) && dayDiff(t.date, ld) <= 10 && !otherMerchant(t, l))
      .sort((a, b) => dayDiff(a.date, ld) - dayDiff(b.date, ld))[0]
    const draft = draftFor(l, rule)
    if (near) {
      used.add(near.id)
      // Onay/işyeri öğrenimi ve tarih düzeltmesi yalnız "Aynı kayıt" seçilirse
      const fx = sideEffectsFor([near.id], l)[0]
      const patch: Partial<Transaction> = { ...(fx?.type === 'patch' ? fx.patch : {}), date: ld }
      rows.push({
        ...base, ...rb, status: 'review', kind: 'possible-dup', title,
        match: { txIds: [near.id], text: describeTx(near) },
        issue: 'Olası mükerrer',
        reason: `Sistemde ${dayDiff(near.date, ld)} gün farkla aynı tutarda, elle girilmiş bir kayıt var. Aynı harcamaysa kaydın tarihi ekstredeki gibi ${fmtDay(ld)} olarak düzeltilir (yeni kayıt girilmez); ayrı bir harcamaysa gir.`,
        options: [
          { key: 'keep', label: `Aynı kayıt (tarihi ${fmtDay(ld)} olsun)`, actions: [{ type: 'patch', txId: near.id, patch }] },
          { key: 'create', label: 'Ayrı harcama, gir', actions: [{ type: 'create', draft }] },
        ],
        // Elle girilen tarih bankanınkinden çoğu zaman 1–3 gün kayar; daha uzaksa
        // büyük olasılıkla ayrı harcamadır (gerçek veride 8 gün arayla iki sipariş)
        recommended: dayDiff(near.date, ld) <= 3 ? 0 : 1, defaultOption: null, sideEffects: [],
      })
      continue
    }
    if (rule?.recipientId && rule.confidence === 'maybe') {
      rows.push({
        ...base, ...rb, status: 'review', kind: 'purchase', title,
        issue: `Alıcı “${rb.recipientName}” mı?`,
        reason: `${ruleReason(l, rule)} Onaylarsan bir dahaki ekstrede kendiliğinden tanınır.`,
        options: guessOptions(draft, rb.recipientName!, l),
        recommended: 0, defaultOption: null, sideEffects: [],
      })
      continue
    }
    if (!rule?.recipientId) {
      const suggested = prettyMerchant(l.description)
      const sims = similarOptions({ ...draft, description: suggested }, l)
      rows.push({
        ...base, ...rb, status: 'review', kind: 'unknown', title: suggested, newRecipient: true,
        recipientName: suggested,
        issue: sims.length ? 'Yeni alıcı mı?' : 'Yeni alıcı',
        reason: `Bu işyeri daha önce hiç geçmemiş. Önerilen yeni alıcı: “${suggested}”${rb.categoryId ? `, kategori ${catPath(rb.categoryId)}${rule?.categoryFrom === 'bank' ? ` (bankanın “${l.bankCategory}” etiketinden)` : ''}` : '; kategori seçmen gerekiyor'}.${similarNote(sims)} Onaylarsan bir dahaki ekstrede kendiliğinden tanınır.`,
        options: [
          { key: 'create-new', label: 'Yeni alıcıyla gir', actions: [{ type: 'create', draft: { ...draft, newRecipient: suggested, description: suggested } }] },
          ...sims,
          { key: 'create', label: 'Alıcısız gir', actions: [{ type: 'create', draft: { ...draft, description: suggested } }] },
          skip,
          // Sonda: kayıtlı kararlar seçenek sırasıyla tutulur, eski indeksler kaymasın
          { key: 'create-existing', label: 'Var olan alıcıyla gir', actions: [{ type: 'create', draft: { ...draft, description: suggested, needsRecipient: true } }] },
        ],
        recommended: 0, defaultOption: null, sideEffects: [],
      })
      continue
    }
    rows.push({
      ...base, ...rb, status: 'new', kind: 'purchase', title,
      reason: ruleReason(l, rule) + (rule.description === rb.recipientName && rule.source === 'history' ? ' Açıklamaya genelde ürün/restoran adını yazıyorsun; banka bunu vermediği için alıcının adı yazıldı.' : ''),
      options: [{ key: 'create', label: 'Gir', actions: [{ type: 'create', draft }] }, skip],
      recommended: 0, defaultOption: 0, sideEffects: [],
    })
  }

  // ── 4) Ters kontrol: dönem içinde sistemde var, ekstrede yok ──
  const covered = new Set<string>(used)
  for (const r of rows) for (const id of r.match?.txIds ?? []) covered.add(id)
  const bonusLines = lines.filter(l => l.kind === 'bonus' && (l.bonus ?? 0) < 0)
  for (const t of accTx) {
    if (covered.has(t.id) || t.accountId !== acc || t.type !== 'expense') continue
    // Kesim günündeki işlem sonraki ekstreye de kalabilir (banka kesimi gün içinde yapar)
    if (t.date < periodStart || t.date >= st.statementDate) continue
    if (t.isInstallment && (t.installIndex ?? 1) > 1) continue   // sonraki ekstrelerde faturalanır
    if (t.systemKind || t.icon || t.workspaceTransferId) continue
    const bonusPaid = bonusLines.find(b => b.date && dayDiff(b.date, t.date) <= 1 && minor(-(b.bonus ?? 0)) === minor(t.amount))
    const safeDelete = !t.debtId && !t.debtPrincipalId && !t.refundOfId && !t.isInstallment
    rows.push({
      key: `O${t.id}`, lines: [], status: 'review', kind: 'orphan', date: t.date, amount: t.amount, bonus: null,
      title: t.description, raw: bonusPaid ? `Ekstrede karşılığı yok · aynı gün ${fmtTr(t.amount)} ₺ bonusla ödenmiş` : 'Ekstrede karşılığı yok',
      recipientId: t.recipientId ?? undefined, recipientName: t.recipientId ? peopleById.get(t.recipientId)?.name : undefined, categoryId: t.categoryId,
      match: { txIds: [t.id], text: describeTx(t) },
      issue: 'Sistemde var, ekstrede yok',
      reason: bonusPaid
        ? `Bu kayıt kartta duruyor ama ekstrede karşılığı yok. Aynı gün ${fmtTr(t.amount)} ₺ tamamen bonusla ödenmiş görünüyor; kuralına göre bonusla ödenen alışveriş girilmez.`
        : 'Bu kayıt kartta, ekstre dönemi içinde duruyor ama ekstrede karşılığı yok. Tutarı ya da kartı yanlış girilmiş olabilir.',
      // Silme seçeneği 7. adımda her satıra eklenir; burada yalnız ÖNERİ
      // güvenli kayda (borçsuz, taksitsiz, iadesiz) bağlı kalır.
      options: [keep],
      recommended: bonusPaid && safeDelete ? 1 : null,
      defaultOption: null, sideEffects: [],
    })
  }

  // ── 5) Kullanıcı kuralları, sabit anahtar, önceki "girme" kararları, ters kontrol ipuçları ──
  const ruledRows = input.rules?.length
    ? applyUserRulesToRows(rows, { rules: input.rules, accountId: acc, categories: input.categories, people: input.people })
    : rows
  const finalRows: PlanRow[] = ruledRows.map(r => {
    const stableKey = r.lines.length ? r.lines.map(i => seedOf.get(i) ?? `i${i}`).join('+') : `orphan:${r.match?.txIds[0] ?? r.key}`
    const row: PlanRow = { ...r, stableKey }
    if (r.kind === 'orphan') {
      // Kullanıcı "ekstrede var ama okumuyor" diye bildirdi (12 Ara 2026): aslında
      // satır okunuyor, sistemdeki İKİNCİ (mükerrer) kayda eşleşmiyordu. Hangi
      // durumda olduğunu arayüzde yazıyoruz.
      const sameAmount = (x: Omit<PlanRow, 'stableKey'>, gun: number) =>
        x !== r && x.kind !== 'orphan' && x.amount !== null && r.amount !== null &&
        minor(x.amount) === minor(r.amount) && dayDiff(x.date, r.date) <= gun
      const dup = ruledRows.find(x => sameAmount(x, 1) && (x.match?.txIds.length ?? 0) > 0)
      // Aynı alıcı, FARKLI tutar: "tutarı yanlış girilmiş olabilir" ancak o zaman
      // doğru. Tutar aynıysa sebep tutar değil işyeri adıdır; aşağıdaki `other`
      // dalı doğru açıklamayı verir (kullanıcı bildirdi, 15 Ara 2026).
      const twin = ruledRows.find(x => x !== r && (x.status === 'new' || x.status === 'review') && x.kind !== 'orphan' && x.amount !== null &&
        r.amount !== null && minor(x.amount) !== minor(r.amount) &&
        x.recipientId && x.recipientId === r.recipientId && dayDiff(x.date, r.date) <= 1)
      const other = ruledRows.find(x => sameAmount(x, 3) && (x.status === 'new' || x.status === 'review'))
      if (dup) row.reason += ` Ekstredeki aynı tutarlı satır (“${dup.title}”) sistemdeki başka bir kayda eşleşti; bu kayıt aynı alışverişin ikinci kez girilmiş hâli olabilir.`
      else if (twin) row.reason += ` Aynı gün aynı alıcıdan ekstrede ${fmtTr(twin.amount!)} ₺ var (“${twin.raw}”); tutar yanlış girilmiş olabilir.`
      else if (other) row.reason += ` Ekstrede aynı tutarda “${other.title}” satırı var ama işyeri adı farklı olduğu için kendiliğinden eşleşmedi. Aynı alışverişse bu kaydı sil, o satırı gir.`
    }
    if (input.skipped?.has(stableKey) && (r.status === 'review' || r.status === 'new')) {
      return {
        ...row, status: 'exists', issue: undefined,
        reason: 'Bu satırı daha önceki bir yüklemede girmemeyi seçtin. ' + r.reason,
        // "keep" seçeneği eylem taşıyabilir (olası mükerrer iade: bekleyen kaydı onaylar);
        // eylemleri korunur, anahtar iki kez geçmez
        options: [{ key: 'keep', label: 'Girme (önceki kararın)', actions: r.options.find(o => o.key === 'keep')?.actions ?? [] }, ...r.options.filter(o => o.actions.length > 0 && o.key !== 'keep')],
        recommended: 0, defaultOption: 0,
      }
    }
    return row
  })

  // ── 6) Her alacak satırında iade seçenekleri:
  //  • "İade, alıma bağla": sınıflandırıcı satırı iade diye tanımasa da (taksitli
  //    iade, açılış bakiyesindeki iade taksiti, sistemde zaten olan iade) kullanıcı
  //    onu bir alıma bağlayabilsin. Karşılığı olmayan satırda bağlı iade girilir;
  //    karşılığı olan (gider türünde, eksi tutarlı) kayıtta bağlantı o kayda yazılır.
  //  • "Tek iade olarak gir": taksitli iade, toplamıyla TEK bir iade kaydı olur
  //    (alım tarihinde) — banka iadeyi kullanılabilir limite tek seferde geri
  //    yüklediği için taksitlere bölmenin kart borcuna etkisi yok. Sistemde
  //    taksitli iade olarak duruyorsa o taksitler silinir. Sonraki ekstrelerdeki
  //    taksitleri "tek kayıt" diye eşleşir. Taksitli iade satırlarında önerilen
  //    seçenek budur (bkz. placeWholeRefund); diğer seçenekler sona eklenir ki
  //    kayıtlı kararların sırası kaymasın.
  const linkedRows = finalRows.map(r => withRefundOptions(r))
  function withRefundOptions(r: PlanRow): PlanRow {
    if (r.amount === null || r.amount >= 0 || !r.lines.length) return dropUnusedSlot(r)
    const headIdx = r.lines.find(i => (lineByIdx.get(i)?.amount ?? 0) < 0) ?? r.lines[0]
    const head = lineByIdx.get(headIdx)
    if (!head) return dropUnusedSlot(r)
    const rule = rules.ruleFor(head.description, head.bankCategory)
    const title = rule?.description ?? (rule?.recipientId ? peopleById.get(rule.recipientId)?.name : undefined) ?? prettyMerchant(head.description)
    const refundBits = { description: `[İade] ${title}`, tags: [...(rule?.tags ?? []), refundTag] }
    const matched = r.match?.txIds ?? []
    const out: PlanRow = { ...r, options: [...r.options] }

    const line: StatementLine = { ...head, amount: r.amount }
    const link = refundLinkFor(line, rule)
    const hasCands = link.candidates.length > 0 || link.more.length > 0
    if (hasCands && !r.options.some(o => o.key === 'link')) {
      let option: RowOption | null = null
      if (matched.length) {
        const t = matched.length === 1 ? byId.get(matched[0]) : undefined
        if (t && t.type === 'expense' && t.amount < 0) {
          option = { key: 'link', label: 'İade, alıma bağla (sistemdeki kayda)', actions: [{ type: 'patch', txId: t.id, patch: {}, refundLinkFromEdit: true }] }
        }
      } else {
        const draft = draftFor(line, rule, refundBits)
        option = { key: 'link', label: 'İade, alıma bağla', actions: [{ type: 'create', draft: link.exactCand ? { ...draft, ...link.linkFields(link.exactCand) } : { ...draft, needsRefundOf: true } }] }
      }
      if (option) { out.options.push(option); out.refundLink = { candidates: link.candidates, more: link.more } }
    }

    const inst = head.installment
    const allCredits = r.lines.every(i => (lineByIdx.get(i)?.amount ?? 0) < 0)
    if (inst && inst.count > 1 && allCredits && !out.options.some(o => o.key === 'refund-whole')) {
      // Yön burada verilir (bkz. StatementInstallment: total yönsüz büyüklüktür)
      const wholeTotal = Math.abs(inst.total)
      const wholeBase = draftFor(head, rule, { ...refundBits, amount: -wholeTotal, date: purchaseDateOf(head, st.statementDate) })
      // Asıl alım önceden seçili gelir: aynı işyerinin adayları arasında tutarı
      // tutan, yoksa iadeye en yakın tarihli olan (candidates bu sırada). Taksitli
      // iadenin tutarı alımınkiyle çoğu zaman birebir tutmaz (kısmi iade, kuruş
      // farkı), bu yüzden eskiden hiç bağlanmıyordu. Sistemdeki taksitli alımda
      // bağ grubun 1. taksidine yazılır. Kullanıcı satırda değiştirebilir.
      const wholeCand = link.candidates[0]
      const wholeLinkId = (() => {
        if (!wholeCand) return undefined
        const t = byId.get(wholeCand.txId)
        if (!t?.installGroupId) return wholeCand.txId
        const first = live.find(x => x.installGroupId === t.installGroupId && x.installIndex === 1)
        return first?.id ?? wholeCand.txId
      })()
      const whole = wholeCand ? { ...wholeBase, ...link.linkFields(wholeCand), refundOfId: wholeLinkId } : wholeBase
      const label = `Tek iade olarak gir (toplam ${fmtTr(wholeTotal)} ₺)`
      if (!matched.length) {
        placeWholeRefund(out, { key: 'refund-whole', label, actions: [{ type: 'create', draft: whole }] })
      } else {
        // Sistemde taksitli iade olarak kayıtlı: taksitleri silinip tek iade girilir
        const gid = byId.get(matched[0])?.installGroupId
        const group = gid ? live.filter(t => t.installGroupId === gid) : []
        if (group.length && group.every(t => t.type === 'expense' && t.amount < 0 && !t.debtId)) {
          const first = group.find(t => t.installIndex === 1) ?? group[0]
          const keepLink = { refundOfId: first.refundOfId, description: first.description, recipientId: first.recipientId ?? null, categoryId: first.categoryId, familyMemberId: first.familyMemberId ?? null, tags: first.tags }
          placeWholeRefund(out, { key: 'refund-whole', label: `${label} · sistemdeki ${group.length} taksit silinir`, actions: [
            { type: 'delete', txIds: group.map(t => t.id) },
            { type: 'create', draft: { ...whole, ...keepLink } },
          ] })
        }
      }
      if (!out.refundLink && hasCands) out.refundLink = { candidates: link.candidates, more: link.more }
    }
    return dropUnusedSlot(out)
  }

  // ── 7) Her satırda "Sistemden sil" ──
  // Ekstreyle eşleşen ya da ekstrede karşılığı olmayan sistem kaydı yanlış
  // girilmişse buradan silinebilir (kullanıcı talebi, 12 Ara 2026). Eskiden
  // silme yalnız "ters kontrol" (orphan) satırında, orada da yalnız borçsuz /
  // taksitsiz / iadesiz kayıtta vardı; "zaten var" diyen satırda hiç yoktu, o
  // yüzden bazı satırlarda seçenek hiç çıkmıyordu. Silme artık borç ödemesini
  // de geri alıyor (commit.ts), bu yüzden borca bağlı kayıt da silinebilir;
  // dikkat edilmesi gereken durumlar etiketin sonunda yazılır. Satırda zaten
  // bir silme eylemi varsa (taksit grubu iptali, tek iade) ikinci seçenek
  // eklenmez.
  const deleteOptionFor = (r: PlanRow): RowOption | null => {
    const ids = (r.match?.txIds ?? []).filter(id => byId.has(id))
    if (!ids.length) return null
    if (r.options.some(o => o.actions.some(a => a.type === 'delete'))) return null
    const txs = ids.map(id => byId.get(id)!)
    const idSet = new Set(ids)
    const warn: string[] = []
    if (txs.some(t => t.debtId)) warn.push('borç ödemesi geri alınır')
    if (txs.some(t => t.categorySplits?.length)) warn.push('kategori payları da silinir')
    if (txs.some(t => live.some(x => x.refundOfId === t.id && !idSet.has(x.id)))) warn.push('bağlı iade açıkta kalır')
    if (txs.some(t => t.installGroupId && live.some(x => x.installGroupId === t.installGroupId && !idSet.has(x.id)))) warn.push('alımın öteki taksitleri kalır')
    const label = ids.length > 1 ? `Sistemdeki ${ids.length} kaydı sil` : 'Sistemden sil'
    return {
      key: 'delete',
      label: warn.length ? `${label} · ${warn.join(', ')}` : label,
      actions: [{ type: 'delete', txIds: ids }],
    }
  }
  const deletableRows = linkedRows.map(r => {
    const opt = deleteOptionFor(r)
    return opt ? { ...r, options: [...r.options, opt] } : r
  })

  const totalLines = lines.filter(l => l.amount !== null).length
  return { rows: deletableRows, blockers, periodStart, openingDate, matchedLines: matchOf.size, totalLines }
}
