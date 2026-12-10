/* ────────────────────────────────────────────────────────────────────────
   Ödeme takibi — kredi kartı ve borç ödemelerinin aylık çizelgesi

   SAF modül (store/DB yok). Bir "hedef" ya bir kredi kartı hesabıdır ya da bir
   borç (direction 'owe'). Her hedef için her ay tek bir ödeme satırı üretilir;
   satırın değerleri katmanlardan çözülür (üstteki kazanır):
     1. PaymentOccurrence — kullanıcının O AY için girdiği tutar/tarih/hesap
     2. PaymentPlan       — hedefin varsayılanları
     3. Borç alanları     — yalnız BORÇTA: monthlyPayment / accountId /
                            startDate günü (bunları kullanıcı borç formunda girer)

   KARTLARDA VARSAYIM YOK (2026-09-11 kararı): kart formu son ödeme gününü ve
   ekstre tutarını SORMUYOR (dueDay her karta 10 yazılıyor), dolayısıyla onlardan
   türetilen gün/tutar kullanıcıya yanlış bilgi gösteriyordu. Kartın ödeme günü
   yalnızca plandan gelir; plan günü yoksa kart "kurulum bekliyor" (needsSetup)
   olur ve HİÇ satır üretmez — gecikme, rozet ve toplamlara girmez. Tutar yalnızca
   plan ya da ay kaydından gelir; yoksa null ("tutar girilmedi"). Uygulamadaki
   harcamalardan hesaplanan dönem toplamı (estimateStatement) sadece düzenleme
   penceresinde etiketli bir KISAYOL olarak kullanılır, satır tutarı olmaz.

   "Ödendi" iki kaynaktan gelir: elle işaret (occurrence.status) ya da OTOMATİK
   TESPİT — o ayın ödeme penceresine düşen ödeme işlemleri. Borçta: debtId'li
   işlemler. Kartta: assignCardPayments (karta transfer + "Kredi Kartı Ödemesi"
   açıklamalı kayıtlar, belirsizse atlanır). Tespit hiçbir şey yazmaz. Takip
   başlangıcından önceki aylarda bulunan ödemeler de geçmiş kaydı olarak görünür
   (kullanıcı isteği: geçmiş ödemeler Yıllık Plan'a işlensin).
   Aylık tutarı bilinen BORÇTA pencere kuralı yerine ödemeler aylara en eskiden
   başlayarak toplu dağıtılır (allocateDebtPayments): geç, erken ya da fazla
   ödeme komşu aya sayılır. Kartta pencere kuralı sürer — ekstre tutarı çoğu ay
   bilinmiyor ve karta yapılan fazla ödeme genelde yeni harcamaları kapatır,
   geçmiş bir ekstrenin geç ödemesi olduğu söylenemez.

   Takip başlangıcından (startMonth) önceki ve borcun son taksitinden sonraki
   aylar AÇIK satır üretmez: modül ilk açıldığında geçmiş aylar için yığınla
   yanlış "gecikti" alarmı çıkmasın.
──────────────────────────────────────────────────────────────────────── */

import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import type {
  Account, CurrencyCode, Debt, PaymentOccurrence, PaymentPlan, PaymentTargetKind, Transaction,
} from '@/types'
import { roundMoney, sumBy } from '@/lib/utils/money'
import { baseAmount, fromBaseTry, toBaseTry } from '@/lib/utils/fx'
import { isPosted } from '@/lib/utils/calculations'
import { cardCycle, lastClosingBefore } from './card-cycles'
import { resolveCardDays } from './bank-rules'

export { planIdFor, occurrenceIdFor } from './ids'

/** 'YYYY-MM' */
export type MonthKey = string

/** Plan başlangıcı verilmemiş hedefler bu aydan önce gecikme üretmez (modülün
 *  yayına girdiği ay). Sabit olmalı: "bugünün ayı" olsaydı her ay başında
 *  önceki ay takip dışına düşerdi. */
export const TRACKING_EPOCH: MonthKey = '2026-09'
/** Bu kadar gün içinde vadesi gelen ödeme "yaklaşıyor" sayılır. */
export const DUE_SOON_DAYS = 7
/** Ödeme penceresi vade gününden bu kadar gün sonrasına uzar (geç ödeme). */
export const DETECT_GRACE_DAYS = 7
/** Borç hedeflerinin rengi — borçların kendi rengi yok. */
export const DEBT_COLOR = '#64748b'

/* ── Ay yardımcıları ─────────────────────────────────────────────────────── */

const pad = (n: number) => String(n).padStart(2, '0')

export function monthOf(iso: string): MonthKey {
  return iso.slice(0, 7)
}

export function shiftMonth(month: MonthKey, delta: number): MonthKey {
  const idx = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`
}

/** a'dan b'ye kaç ay (b − a). */
export function monthDiff(a: MonthKey, b: MonthKey): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))
}

/** [from, to] aralığındaki aylar (ikisi dahil). */
export function monthKeys(from: MonthKey, to: MonthKey): MonthKey[] {
  const n = monthDiff(from, to)
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => shiftMonth(from, i))
}

export function daysInMonth(month: MonthKey): number {
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
}

export function clampDay(day: number): number {
  return Math.min(31, Math.max(1, Math.round(day)))
}

/** Ayın `day`. günü; kısa aylarda ay sonuna sıkıştırılır (31 → 30 Eylül). */
export function dueDateFor(month: MonthKey, day: number): string {
  return `${month}-${pad(Math.min(clampDay(day), daysInMonth(month)))}`
}

/** Ayın VARSAYILAN son ödeme tarihi — o aya özel tarih girilmemişken takvimde
 *  görünecek olan. Kartta kart döngüsünden (kesim + fark, tatil kuralı;
 *  buildSchedule ile aynı), borçta plandaki günden. `fallbackDay` yalnız
 *  hedefin günü yoksa kullanılır. */
export function defaultDueDate(target: PaymentTarget, month: MonthKey, fallbackDay: number): string {
  const day = target.dayOfMonth ?? fallbackDay
  if (target.kind === 'card' && target.account) {
    return cardCycle(resolveCardDays(target.account, target.plan).days, month).dueDate ?? dueDateFor(month, day)
  }
  return dueDateFor(month, day)
}

function addDaysIso(iso: string, days: number): string {
  return format(addDays(parseISO(iso), days), 'yyyy-MM-dd')
}

const maxMonth = (a: MonthKey, b: MonthKey) => (a > b ? a : b)

/* ── Hedefler ────────────────────────────────────────────────────────────── */

export type AmountSource = 'custom' | 'plan' | 'derived' | null

export interface PaymentTarget {
  key: string                      // `${kind}:${id}`
  kind: PaymentTargetKind
  id: string
  name: string
  color: string
  icon?: string
  currency: CurrencyCode
  plan: PaymentPlan | null
  isActive: boolean
  /** Plandaki ya da borçtan türetilen aylık tutar. Kartta plan tutarı yoksa
   *  null — o zaman tutar her ay ayrıca girilir. */
  defaultAmount: number | null
  defaultAmountSource: AmountSource
  defaultFromAccountId: string | null
  /** Kartta yalnız plandan gelir; null = ödeme günü girilmedi. */
  dayOfMonth: number | null
  /** Kart ödeme günü girilmedi → satır üretilmez, kurulum istenir. */
  needsSetup: boolean
  startMonth: MonthKey
  endMonth: MonthKey | null
  /** Kart: uygulamadaki bakiyeye göre borç (−bakiye, ≥ 0) — bankadaki gerçek
   *  borç DEĞİL. Borç: kalan tutar. */
  outstanding: number
  account?: Account
  debt?: Debt
}

/** Zaman damgasının YEREL günü (createdAt UTC tutulur: yerel 1 Aralık 01:30,
 *  UTC'de 30 Kasım'dır). Yalnız gün olan değer olduğu gibi alınır. */
function localDay(stamp: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return stamp
  const d = new Date(stamp)
  return Number.isNaN(d.getTime()) ? stamp.slice(0, 10) : format(d, 'yyyy-MM-dd')
}

/** Kartın takip başlangıç ayı: uygulamaya eklendiği (yerel) günden SONRAKİ ilk
 *  son ödemenin ayı. Eklendiği aydaki geçmiş son ödeme büyük olasılıkla
 *  uygulama dışında ödenmişti; hemen "Gecikti" görünüyordu (ödeme denetimi #7).
 *  Ödeme günü bilinmiyorsa eklendiği ay. TRACKING_EPOCH'tan önceye inmez. */
function cardTrackingStart(a: Account, plan: PaymentPlan | null, day: number | null): MonthKey {
  if (!a.createdAt) return TRACKING_EPOCH
  const created = localDay(a.createdAt)
  let month = monthOf(created)
  if (day !== null) {
    const days = resolveCardDays(a, plan).days
    // Döngü ödeme ayıyla anılır; son ödeme bir önceki ya da sonraki takvim
    // ayına düşebilir (kesim 21 + 10 → "Ocak" 31 Aralık'ta) — bir ay geriden başla.
    month = shiftMonth(month, -1)
    for (let i = 0; i < 4; i++) {
      const due = cardCycle(days, month).dueDate ?? dueDateFor(month, day)
      if (due > created) break
      month = shiftMonth(month, 1)
    }
  }
  return maxMonth(TRACKING_EPOCH, month)
}

export function buildTargets(input: {
  accounts: readonly Account[]
  debts: readonly Debt[]
  plans: readonly PaymentPlan[]
}): PaymentTarget[] {
  const planBy = new Map(input.plans.map(p => [`${p.targetKind}:${p.targetId}`, p]))
  const cards: PaymentTarget[] = []
  const debts: PaymentTarget[] = []

  for (const a of input.accounts) {
    if (a.type !== 'credit_card' || a.isArchived) continue
    const plan = planBy.get(`card:${a.id}`) ?? null
    // account.dueDay KULLANILMAZ: formda alanı yok, her karta 10 yazılıyor.
    const day = plan?.dayOfMonth != null ? clampDay(plan.dayOfMonth) : null
    const created = cardTrackingStart(a, plan, day)
    cards.push({
      key: `card:${a.id}`,
      kind: 'card',
      id: a.id,
      name: a.name,
      color: a.color,
      icon: a.icon,
      currency: a.currency,
      plan,
      isActive: plan?.isActive ?? true,
      defaultAmount: plan?.amount ?? null,
      defaultAmountSource: plan?.amount != null ? 'plan' : null,
      defaultFromAccountId: plan?.fromAccountId ?? null,
      dayOfMonth: day,
      needsSetup: day === null,
      startMonth: plan?.startMonth ?? maxMonth(TRACKING_EPOCH, created),
      endMonth: null,
      outstanding: Math.max(0, roundMoney(-(a.balance ?? 0))),
      account: a,
    })
  }

  for (const d of input.debts) {
    if (d.direction !== 'owe') continue
    const plan = planBy.get(`debt:${d.id}`) ?? null
    const first = monthOf(d.startDate)
    const derived = d.monthlyPayment
      ?? (d.totalInstallments ? roundMoney(d.totalAmount / d.totalInstallments) : null)
    const startDay = Number(d.startDate.slice(8, 10))
    debts.push({
      key: `debt:${d.id}`,
      kind: 'debt',
      id: d.id,
      name: d.name,
      color: DEBT_COLOR,
      currency: 'TRY', // borçlar TRY bazlı (bkz. debts.store recordPayment)
      plan,
      isActive: plan?.isActive ?? true,
      defaultAmount: plan?.amount ?? derived,
      defaultAmountSource: plan?.amount != null ? 'plan' : derived != null ? 'derived' : null,
      defaultFromAccountId: plan?.fromAccountId ?? d.accountId ?? null,
      dayOfMonth: clampDay(plan?.dayOfMonth ?? (startDay > 0 ? startDay : 1)),
      needsSetup: false,
      startMonth: plan?.startMonth ?? maxMonth(TRACKING_EPOCH, first),
      endMonth: d.totalInstallments ? shiftMonth(first, d.totalInstallments - 1) : null,
      outstanding: Math.max(0, roundMoney(d.totalAmount - d.paidAmount)),
      debt: d,
    })
  }

  const byName = (a: PaymentTarget, b: PaymentTarget) => a.name.localeCompare(b.name, 'tr')
  return [...cards.sort(byName), ...debts.sort(byName)]
}

/* ── Kart ödemesi tespiti ────────────────────────────────────────────────── */

/** Türkçe duyarsız karşılaştırma: küçük harf + aksan düşürme + boşluk sadeleştirme. */
function trFold(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ü/g, 'u')
    .replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "Kredi Kartı Ödemesi" (büyük/küçük harf ve Türkçe karakterden bağımsız;
 *  "kredi karti odeme", "Kredi Kartı Ödemesi - Bonus" gibi varyantlar dahil). */
export function isCardPaymentText(text: string | null | undefined): boolean {
  // Ön eleme: "kred" geçmeyen metin kart ödemesi olamaz. Her açılışta 25 bin
  // işlemin açıklaması trFold'dan geçiyordu (Ara 2026 hız ölçümü: ~0,8 sn).
  return !!text && /kred/i.test(text) && /kredi ?karti? ?odeme/.test(trFold(text))
}

/** Hangi işlemin hangi KARTIN ödemesi olduğunu belirler (kart id → işlemler).
 *  Kurallar — belirsizse işlem hiçbir karta yazılmaz (varsayım yok):
 *   1. Karta yapılan transfer (toAccountId = aktif kart): açıklamadan bağımsız
 *      o kartın ödemesi. Başka bir hesaba giden transfer kart ödemesi değildir.
 *   2. Açıklaması/notu "Kredi Kartı Ödemesi" olan kayıtlar:
 *      • kartın KENDİ hesabına gelir olarak işlenmişse → o kart;
 *      • kart dışı bir hesaptan gider/transfer ise → açıklamada ya da notta
 *        tek bir kartın adı geçiyorsa o kart; hiç ad geçmiyor ve tek aktif kart
 *        varsa o kart; aksi halde atlanır. Kart uygulamaya eklenmeden önceki
 *        tarihli kayıt o karta yazılmaz.
 *  Borç ödemeleri (debtId) ve mutabakat satırları hiçbir zaman kart ödemesi değildir.
 *  Ad eşleşmesi arşivli kartları da kapsar (eski kartın ödemesi yeni karta kaymasın). */
export function assignCardPayments(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): Map<string, Transaction[]> {
  const allCards = accounts.filter(a => a.type === 'credit_card')
  const active = allCards.filter(a => !a.isArchived)
  const activeById = new Map(active.map(a => [a.id, a]))
  const allIds = new Set(allCards.map(a => a.id))
  const names = allCards
    .map(a => ({ id: a.id, name: trFold(a.name) }))
    .filter(c => c.name.length >= 3)

  const out = new Map<string, Transaction[]>()
  const push = (id: string, t: Transaction) => {
    const list = out.get(id)
    if (list) list.push(t)
    else out.set(id, [t])
  }

  for (const t of transactions) {
    if (t.debtId || t.systemKind) continue

    if (t.type === 'transfer' && t.toAccountId) {
      if (activeById.has(t.toAccountId)) push(t.toAccountId, t)
      continue
    }

    if (!isCardPaymentText(t.description) && !isCardPaymentText(t.notes)) continue

    if (allIds.has(t.accountId)) {
      if (t.type === 'income' && activeById.has(t.accountId)) push(t.accountId, t)
      continue
    }
    if (t.type === 'income') continue   // nakit hesaba giren para kart ödemesi değildir

    const hay = trFold(`${t.description} ${t.notes ?? ''}`)
    const named = names.filter(c => hay.includes(c.name))
    let owner: Account | undefined
    if (named.length === 1) owner = activeById.get(named[0].id)
    else if (named.length === 0 && active.length === 1) owner = active[0]
    if (!owner) continue
    if (owner.createdAt && t.date.slice(0, 10) < owner.createdAt.slice(0, 10)) continue
    push(owner.id, t)
  }

  return out
}

/* ── Uygulamadaki kart harcamaları (yalnız kısayol önerisi) ─────────────── */

function inCurrency(t: Transaction, currency: CurrencyCode): number {
  return t.currency === currency ? t.amount : fromBaseTry(baseAmount(t), currency)
}

/** Vade gününden ÖNCEKİ son hesap kesiminde kapanan dönem. Kesim günü yoksa
 *  vadeden önceki takvim ayı. Kart Takvimi'nde bu aya / önceki aya özel kesim
 *  girildiyse (PaymentOccurrence.statementDate) o kullanılır — kural
 *  lib/payments/card-cycles ile aynı. */
export function statementWindow(
  account: Pick<Account, 'statementDay'>,
  dueDate: string,
  custom?: { closing?: string | null; prevClosing?: string | null },
): { from: string; to: string } {
  const day = account.statementDay ?? null
  const closing = custom?.closing ?? lastClosingBefore(dueDate, day)
  const prevClosing = custom?.prevClosing ?? lastClosingBefore(closing, day)
  return { from: addDaysIso(prevClosing, 1), to: closing }
}

/** Dönemde UYGULAMAYA GİRİLMİŞ net kart harcaması: gider + karttan çıkan
 *  transfer − karta işlenen gelir/iade. Karta YAPILAN ödemeler (toAccountId =
 *  kart ya da karta gelir olarak işlenmiş "Kredi Kartı Ödemesi" —
 *  assignCardPayments, buildCardStatements ile aynı kural) ve mutabakat
 *  satırları sayılmaz. Onay bekleyen ya da tarihi gelmemiş satırlar da sayılmaz
 *  (isPosted — buildCardStatements ve bakiyeyle aynı kural). Bankanın ekstre tutarı değildir —
 *  yalnız düzenleme penceresinde etiketli kısayol olarak gösterilir. */
export function estimateStatement(
  account: Account,
  dueDate: string,
  transactions: readonly Transaction[],
  custom?: { closing?: string | null; prevClosing?: string | null },
  asOf?: string,
): number {
  const { from, to } = statementWindow(account, dueDate, custom)
  // Yalnız bu kartın satırlarına bakıldığı için tek hesapla eşlemek yeterli.
  const paymentIds = new Set((assignCardPayments([account], transactions).get(account.id) ?? []).map(t => t.id))
  const charges = transactions.filter(t => {
    if (t.accountId !== account.id || t.systemKind || paymentIds.has(t.id)) return false
    if (!isPosted(t, asOf)) return false
    const d = t.date.slice(0, 10)
    return d >= from && d <= to
  })
  const total = sumBy(charges, t => (t.type === 'income' ? -1 : 1) * inCurrency(t, account.currency))
  return Math.max(0, total)
}

/* ── Ödeme satırları ─────────────────────────────────────────────────────── */

export type PaymentState =
  | 'open'     // ödenmedi
  | 'partial'  // bir kısmı ödendi (tespit)
  | 'paid'
  | 'skipped'  // bu ay ödeme yok (kullanıcı atladı)
  | 'clear'    // ödenecek tutar yok (kullanıcı 0 girdi)

export type PaymentTiming = 'overdue' | 'today' | 'soon' | 'later' | 'done'

export interface PaymentRow {
  id: string                       // occurrenceIdFor(kind, targetId, month)
  target: PaymentTarget
  month: MonthKey
  dueDate: string
  /** Bugünden vadeye takvim günü (negatif = geçti). */
  daysLeft: number
  /** Hedefin para biriminde. null = tutar girilmedi. */
  amount: number | null
  amountSource: AmountSource
  fromAccountId: string | null
  state: PaymentState
  timing: PaymentTiming
  paidAmount: number
  paidDate: string | null
  /** prior: borç eklenirken girilen "ödenen" tutardan sayıldı (işlem yok). */
  paidVia: 'manual' | 'detected' | 'prior' | null
  /** Elle bağlanmış ya da otomatik tespit edilen ödeme işlemleri. */
  transactionIds: string[]
  /** Kalan ödenecek (açık/kısmi satırlarda; diğerlerinde 0). */
  remaining: number
  custom: { amount: boolean; dueDate: boolean; fromAccount: boolean }
  /** Takip aralığı dışında (yalnız geçmiş kaydı olarak görünür). */
  outOfRange: boolean
  note: string | null
  occurrence: PaymentOccurrence | null
}

export function isActionable(row: Pick<PaymentRow, 'state'>): boolean {
  return row.state === 'open' || row.state === 'partial'
}

/** Ödeme işleminin açıklaması (kullanıcı isteği, 2026-09-11): kartta
 *  "Kredi Kartı Ödemesi", borçta "<borç adı> Ödemesi" — ör. "İhtiyaç Kredisi
 *  Ödemesi". Ad zaten "ödeme(si)" ile bitiyorsa tekrar eklenmez. */
export function paymentDescription(target: Pick<PaymentTarget, 'kind' | 'name'>): string {
  if (target.kind === 'card') return 'Kredi Kartı Ödemesi'
  const name = target.name.trim()
  return /ödeme(si)?$/iu.test(name) ? name : `${name} Ödemesi`
}

function paymentValue(target: PaymentTarget, t: Transaction): number {
  return target.kind === 'card' ? inCurrency(t, target.currency) : baseAmount(t)
}

const occKey = (kind: PaymentTargetKind, targetId: string, month: MonthKey) => `${kind}:${targetId}:${month}`

export interface ScheduleInput {
  targets: readonly PaymentTarget[]
  occurrences: readonly PaymentOccurrence[]
  transactions: readonly Transaction[]
  from: MonthKey
  to: MonthKey
  todayStr: string
  /** assignCardPayments(TÜM hesaplar, işlemler). Hedef listesi filtrelenmişse
   *  (kapsam, tek hedef) mutlaka verilmeli — yoksa "tek kart" kuralı yalnız
   *  verilen hedeflere bakar ve belirsiz ödemeyi yanlış karta yazabilir. */
  cardPayments?: ReadonlyMap<string, readonly Transaction[]>
}

/** Borçta ayın, havuzdan aldığı pay (allocateDebtPayments). */
interface DebtAlloc {
  paid: number
  transactionIds: string[]
  lastDate: string | null
  /** En az bir ödeme işleminden pay aldı (yoksa yalnız uygulama öncesi ödeme). */
  viaTx: boolean
}

/** Borç ödemelerini aylara EN ESKİDEN başlayarak toplu dağıtır (ödeme denetimi #3).
 *
 *  Eskiden her ay yalnız kendi ödeme penceresindeki işlemi görüyordu: geciken
 *  Eylül taksiti 5 Ekim'de Ekim'le birlikte ödenince Eylül sonsuza kadar
 *  "Gecikti" kalıyor, erken ödenen Kasım taksiti Kasım'ı "Gecikti" yapıyor,
 *  fazla ödeme hiçbir aya geçmiyordu. Şimdi takip başlangıcından sonraki
 *  ödemeler (ve uygulama öncesi ödenen tutar) tek havuzda toplanır; takip
 *  edilen aylar sırayla bu havuzdan tutarları kadar pay alır.
 *  - Takip başlangıcından önceki pencerelere düşen işlemler havuza girmez
 *    (o aylar geçmiş kaydı olarak eski kuralla görünür; takip öncesi ödenmemiş
 *    taksitler yeni ödemeleri yutmasın).
 *  - Elle "ödendi" işaretli ay havuzdan pay almaz; ama işaretlenirken içine
 *    sayılmış tespit/uygulama öncesi tutarı havuzdan düşülür, yoksa aynı para
 *    iki aya sayılırdı: bağlı işlemi olan ayda (paidAmount − işlem) kadarı,
 *    işlemsiz işarette yalnız kendi penceresindeki ödemeler.
 *  Sonuç aralığın sonundan (`to`) bağımsızdır: bir ayın payı yalnız önceki
 *  aylara ve elle işaretli aylara bağlıdır. */
function allocateDebtPayments(opts: {
  target: PaymentTarget
  payments: readonly Transaction[]
  prior: number
  occurrences: readonly PaymentOccurrence[]
  linked: ReadonlySet<string>
  txById: ReadonlyMap<string, Transaction>
  statusOf: (o: PaymentOccurrence | null) => PaymentOccurrence['status']
  dueOf: (m: MonthKey) => string
  to: MonthKey
}): { allocBy: Map<MonthKey, DebtAlloc>; pooled: Set<string> } {
  const { target, statusOf, dueOf } = opts
  const winOf = (m: MonthKey) => ({
    from: addDaysIso(dueOf(shiftMonth(m, -1)), DETECT_GRACE_DAYS),
    to: addDaysIso(dueOf(m), DETECT_GRACE_DAYS),
  })
  const tracked = (m: MonthKey) => m >= target.startMonth && (target.endMonth === null || m <= target.endMonth)
  const value = (t: Transaction) => paymentValue(target, t)

  const boundary = winOf(target.startMonth).from
  const pooledTx = opts.payments
    .filter(t => !opts.linked.has(t.id) && t.date.slice(0, 10) > boundary && value(t) > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  // Uygulama öncesi ödenen tutar en başta: işlemlerden önce yapılmış sayılır.
  const chunks: { id: string | null; date: string; left: number }[] = []
  if (opts.prior > 0) chunks.push({ id: null, date: '', left: opts.prior })
  for (const t of pooledTx) chunks.push({ id: t.id, date: t.date.slice(0, 10), left: value(t) })
  const take = (c: { left: number }, want: number): number => {
    const n = Math.min(c.left, want)
    c.left = roundMoney(c.left - n)
    return n
  }

  // Elle işaretli ayların içine sayılmış tutarı havuzdan düş.
  for (const o of opts.occurrences) {
    if (o.targetKind !== target.kind || o.targetId !== target.id) continue
    if (statusOf(o) !== 'paid' || !tracked(o.month)) continue
    const linkedTx = o.transactionId ? opts.txById.get(o.transactionId) : undefined
    let want = linkedTx
      ? Math.max(0, roundMoney((o.paidAmount ?? 0) - value(linkedTx)))
      : (o.paidAmount ?? o.amount ?? target.defaultAmount ?? 0)
    const win = winOf(o.month)
    for (const c of chunks) {
      if (want <= 0) break
      if (c.id !== null && c.date > win.from && c.date <= win.to) want = roundMoney(want - take(c, want))
    }
    if (linkedTx) {
      for (const c of chunks) {
        if (want <= 0) break
        want = roundMoney(want - take(c, want))
      }
    }
  }

  const allocBy = new Map<MonthKey, DebtAlloc>()
  for (const month of monthKeys(target.startMonth, opts.to)) {
    if (!tracked(month)) break
    const occ = opts.occurrences.find(o => o.targetKind === target.kind && o.targetId === target.id && o.month === month) ?? null
    if (statusOf(occ)) continue
    const amount = occ?.amount ?? target.defaultAmount
    if (!amount || amount <= 0) continue
    const a: DebtAlloc = { paid: 0, transactionIds: [], lastDate: null, viaTx: false }
    let want = amount
    for (const c of chunks) {
      if (want <= 0) break
      if (c.left <= 0) continue
      const n = take(c, want)
      want = roundMoney(want - n)
      a.paid = roundMoney(a.paid + n)
      if (c.id !== null) {
        a.transactionIds.push(c.id)
        a.viaTx = true
        if (!a.lastDate || c.date > a.lastDate) a.lastDate = c.date
      }
    }
    if (a.paid > 0) allocBy.set(month, a)
  }
  return { allocBy, pooled: new Set(pooledTx.map(t => t.id)) }
}

/** [from, to] aylarındaki ödeme satırları, vade tarihine göre sıralı.
 *  Pasif (takipten çıkarılmış) ve ödeme günü girilmemiş hedefler satır üretmez. */
export function buildSchedule(input: ScheduleInput): PaymentRow[] {
  const { targets, occurrences, transactions, from, to, todayStr } = input
  if (monthDiff(from, to) < 0) return []

  const cardPayments = input.cardPayments
    ?? assignCardPayments(targets.flatMap(t => (t.account ? [t.account] : [])), transactions)

  const occBy = new Map<string, PaymentOccurrence>()
  const linked = new Set<string>()
  for (const o of occurrences) {
    occBy.set(occKey(o.targetKind, o.targetId, o.month), o)
    if (o.transactionId) linked.add(o.transactionId)
  }
  // "Öde" ile yazılan işlem sonradan silindiyse ayın "ödendi" işareti artık bir
  // ödemeye dayanmaz: ay ödenmemiş sayılır (ödeme denetimi #2). İşlemsiz
  // "ödendi" işareti (createTransaction: false) olduğu gibi kalır.
  const txById = new Map(transactions.map(t => [t.id, t]))
  const statusOf = (o: PaymentOccurrence | null): PaymentOccurrence['status'] =>
    o?.status === 'paid' && o.transactionId && !txById.has(o.transactionId) ? null : o?.status ?? null

  const rows: PaymentRow[] = []

  for (const target of targets) {
    const day = target.dayOfMonth
    if (!target.isActive || day === null) continue
    // Kart: son ödeme her ay kesim + fark'tan, tatil kuralıyla (Kart Takvimi ile
    // aynı — lib/payments/card-cycles). Borç: plandaki sabit gün.
    const cardDays = target.kind === 'card' && target.account
      ? resolveCardDays(target.account, target.plan).days
      : null
    const dueOf = (m: MonthKey): string => {
      const o = occBy.get(occKey(target.kind, target.id, m))
      if (!cardDays) return o?.dueDate ?? dueDateFor(m, day)
      const prevO = occBy.get(occKey(target.kind, target.id, shiftMonth(m, -1)))
      return cardCycle(cardDays, m, o, prevO).dueDate ?? o?.dueDate ?? dueDateFor(m, day)
    }
    // Yalnız işlenmiş ödemeler "ödendi" sayılır — ileri tarihli planlı transfer
    // henüz ödeme değildir.
    const candidates = target.kind === 'card'
      ? (cardPayments.get(target.id) ?? [])
      : transactions.filter(t => t.debtId === target.id)
    const payments = candidates.filter(t => isPosted(t, todayStr))
    // Borç: kalan tutarın, sıradaki açık aylara zaten ayrılmış kısmı. Takip
    // başlangıcından yürümek için gezinti aralığın başından ÖNCE başlayabilir.
    let consumed = 0
    const walkFrom = from < target.startMonth ? from : target.startMonth
    // Borç: kayıtta "ödenmiş" görünen ama hiçbir ödeme işlemine dayanmayan tutar
    // (borç eklenirken girilen "ödenen" — uygulamadan önce yapılmış taksitler).
    // En eski aylardan başlayarak o ayları kapatır; yoksa önceden ödenmiş
    // taksitler "Gecikti" görünüyordu. Takip başlangıcından önceki taksitler
    // (ilk taksit … startMonth-1) bu tutardan önce düşülür.
    let prior = 0
    if (target.kind === 'debt' && target.debt) {
      const viaTx = sumBy(candidates, t => Math.abs(paymentValue(target, t)))
      prior = Math.max(0, roundMoney(target.debt.paidAmount - viaTx))
      const first = monthOf(target.debt.startDate)
      if (target.defaultAmount && first < target.startMonth) {
        const before = monthKeys(first, shiftMonth(target.startMonth, -1)).length
        prior = Math.max(0, roundMoney(prior - before * target.defaultAmount))
      }
    }
    // Aylık tutarı bilinen borçta ödemeler aylara en eskiden başlayarak dağıtılır
    // (allocateDebtPayments); tutar bilinmiyorsa eski pencere kuralı geçerli.
    const fifo = target.kind === 'debt' && target.defaultAmount !== null
      ? allocateDebtPayments({ target, payments, prior, occurrences, linked, txById, statusOf, dueOf, to })
      : null
    if (fifo) prior = 0

    for (const month of monthKeys(walkFrom, to)) {
      const occ = occBy.get(occKey(target.kind, target.id, month)) ?? null
      const status = statusOf(occ)
      const prev = shiftMonth(month, -1)
      const dueDate = dueOf(month)
      const prevDue = dueOf(prev)
      const tracked = month >= target.startMonth
        && (target.endMonth === null || month <= target.endMonth)

      // Ödeme penceresi (önceki vade + ek süre, bu vade + ek süre] — ardışık
      // aylar örtüşmez, arada boşluk da kalmaz. Elle bir aya bağlanmış işlem
      // başka ayda tespit edilmez.
      const winFrom = addDaysIso(prevDue, DETECT_GRACE_DAYS)
      const winTo   = addDaysIso(dueDate, DETECT_GRACE_DAYS)
      const detected = payments.filter(t => {
        if (linked.has(t.id) || fifo?.pooled.has(t.id)) return false
        const d = t.date.slice(0, 10)
        return d > winFrom && d <= winTo
      })
      const detectedSum = sumBy(detected, t => paymentValue(target, t))

      let amount: number | null = null
      let amountSource: AmountSource = null
      if (occ?.amount != null) {
        amount = occ.amount
        amountSource = 'custom'
      } else if (target.defaultAmount !== null) {
        amount = target.defaultAmount
        amountSource = target.defaultAmountSource
      }

      let state: PaymentState
      let paidAmount = 0
      let paidDate: string | null = null
      let paidVia: PaymentRow['paidVia'] = null
      let transactionIds: string[] = []

      if (status === 'paid' && occ) {
        state = 'paid'
        paidVia = 'manual'
        paidAmount = occ.paidAmount ?? amount ?? 0
        paidDate = occ.paidDate ?? null
        transactionIds = occ.transactionId ? [occ.transactionId] : []
      } else if (status === 'skipped') {
        state = 'skipped'
      } else if (fifo && tracked) {
        const a = fifo.allocBy.get(month)
        if (a && amount !== null) {
          paidVia = a.viaTx ? 'detected' : 'prior'
          paidAmount = a.paid
          paidDate = a.lastDate
          transactionIds = a.transactionIds
          // Tamamı uygulama öncesi ödemeyle kapanan ay satır üretmez (aşağıda).
          state = a.paid >= amount ? (a.viaTx ? 'paid' : 'clear') : 'partial'
        } else {
          state = amount === 0 ? 'clear' : 'open'
        }
      } else if (detectedSum > 0) {
        paidVia = 'detected'
        paidAmount = detectedSum
        paidDate = detected.reduce((m, t) => (t.date.slice(0, 10) > m ? t.date.slice(0, 10) : m), '')
        transactionIds = detected.map(t => t.id)
        state = amount === null || detectedSum >= amount ? 'paid' : 'partial'
      } else {
        state = amount === 0 ? 'clear' : 'open'
      }

      if (prior > 0 && tracked && !status && amount !== null && (state === 'open' || state === 'partial')) {
        const apply = Math.min(prior, Math.max(0, roundMoney(amount - paidAmount)))
        if (apply > 0) {
          prior = roundMoney(prior - apply)
          paidAmount = roundMoney(paidAmount + apply)
          // Tamamı uygulama öncesi ödemeyle kapanan ay satır üretmez (işlemi
          // yok, gösterecek bir şey yok); kısmen kapanan ay kalanıyla görünür.
          const onlyPrior = paidVia === null
          paidVia = paidVia ?? 'prior'
          state = paidAmount >= amount ? (onlyPrior ? 'clear' : 'paid') : 'partial'
        }
      }

      let remaining = isActionable({ state }) && amount !== null
        ? Math.max(0, roundMoney(amount - paidAmount))
        : 0

      // Borç: kalan tutar tükenince açık aylar biter, son taksit küçülür.
      if (target.kind === 'debt' && tracked && isActionable({ state }) && amount !== null) {
        const cap = Math.max(0, roundMoney(target.outstanding - consumed))
        if (remaining > cap) {
          remaining = cap
          amount = roundMoney(paidAmount + cap)
          if (remaining === 0) state = state === 'partial' ? 'paid' : 'clear'
        }
        consumed = roundMoney(consumed + remaining)
      }

      if (month < from) continue

      const actionable = isActionable({ state })
      if (!occ) {
        // Takip dışı açık ay ya da tükenmiş borç: satır yok.
        if (!tracked && (actionable || state === 'clear')) continue
        if (target.kind === 'debt' && state === 'clear') continue
      }

      const daysLeft = differenceInCalendarDays(parseISO(dueDate), parseISO(todayStr))
      const timing: PaymentTiming = actionable && tracked
        ? daysLeft < 0 ? 'overdue'
          : daysLeft === 0 ? 'today'
            : daysLeft <= DUE_SOON_DAYS ? 'soon'
              : 'later'
        : 'done'

      rows.push({
        id: occ?.id ?? `${target.key}:${month}`,
        target,
        month,
        dueDate,
        daysLeft,
        amount,
        amountSource,
        fromAccountId: occ?.fromAccountId ?? target.defaultFromAccountId,
        state,
        timing,
        paidAmount,
        paidDate,
        paidVia,
        transactionIds,
        remaining,
        custom: {
          amount: occ?.amount != null,
          dueDate: occ?.dueDate != null,
          fromAccount: occ?.fromAccountId != null,
        },
        outOfRange: !tracked,
        note: occ?.note ?? null,
        occurrence: occ,
      })
    }
  }

  return rows.sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate) || a.target.name.localeCompare(b.target.name, 'tr'))
}

/** Ödeme Takibi rozeti: gecikmiş ya da son günü bugün olan satır sayısı.
 *  Takip başlangıcından GELECEK aya kadar bakılır: kart döngüsü ödeme ayıyla
 *  anılır ve son ödemesi bir önceki takvim ayına düşebilir (kesim 21 + 10 →
 *  "Ocak" döngüsü 31 Aralık'ta). Rozet eskiden yalnız bugünün ayına kadar
 *  bakıyor, bildirim merkezinin saydığı o satırı kaçırıyordu (ödeme denetimi #8). */
export function countPaymentAlerts(input: Omit<ScheduleInput, 'from' | 'to'>): number {
  if (input.targets.length === 0) return 0
  const current = monthOf(input.todayStr)
  const from = input.targets.reduce((m, t) => (t.startMonth < m ? t.startMonth : m), current)
  return buildSchedule({ ...input, from, to: shiftMonth(current, 1) })
    .filter(r => r.timing === 'overdue' || r.timing === 'today')
    .length
}

/* ── Özet ────────────────────────────────────────────────────────────────── */

export interface PaymentSummary {
  count: number
  /** Ödenecek toplam (atlananlar hariç; ödenen tutar planı aştıysa ödenen). */
  totalTry: number
  paidTry: number
  remainingTry: number
  overdueCount: number
  overdueTry: number
  /** Tutarı girilmemiş açık satır sayısı — toplamlara girmez. */
  unknownCount: number
  /** Vadesi geçmemiş en yakın açık ödeme. */
  next: PaymentRow | null
}

export function summarizeRows(rows: readonly PaymentRow[]): PaymentSummary {
  const live = rows.filter(r => r.state !== 'skipped')
  const open = rows.filter(isActionable)
  const overdue = open.filter(r => r.timing === 'overdue')
  const tryOf = (r: PaymentRow, v: number) => toBaseTry(v, r.target.currency)
  return {
    count: rows.length,
    totalTry: sumBy(live, r => tryOf(r, Math.max(r.amount ?? 0, r.paidAmount))),
    paidTry: sumBy(live, r => tryOf(r, r.paidAmount)),
    remainingTry: sumBy(open, r => tryOf(r, r.remaining)),
    overdueCount: overdue.length,
    overdueTry: sumBy(overdue, r => tryOf(r, r.remaining)),
    unknownCount: open.filter(r => r.amount === null).length,
    next: open
      .filter(r => r.timing !== 'overdue' && r.timing !== 'done')
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] ?? null,
  }
}
