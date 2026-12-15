import type { Account, Transaction, Budget, BudgetStatus, BudgetWithSpent, Category, Debt, DebtWithRemaining, MonthYear, PriceData } from '@/types'
import { isInRange, monthRange, yearRange, today } from './date'
import { isReconciliation } from './reconciliation'
import { toMinor, toMajor, sumBy, subMoney } from './money'
import { baseAmount, fromBaseTry } from './fx'
import { expandByCategory } from './categorySplits'
import { accountTryRate } from './valuation'

// A transaction is "posted" once its date has arrived AND it is not waiting for
// user approval. approvalStatus null/undefined = legacy row: auto-posts on its
// day (the daily recompute in DataProvider folds it in). 'pending' = approval
// gate: even a due/past date must NOT affect any balance until the user
// approves it in the notification center. 'approved' = normal post rule.
// This is the SINGLE source of truth for "does this row count toward balances".
type ApprovalGated = Pick<Transaction, 'approvalStatus'> &
  Partial<Pick<Transaction, 'isInstallment' | 'installGroupId' | 'date' | 'createdAt'>>

/* Damga YALNIZ ileri tarihli kayda vurulur (transactions.store withApproval):
   oluşturulurken tarihi gelmemiş satır 'pending' doğar. Dolayısıyla "tarihi,
   oluşturulduğu günden ÖNCE olan bekleyen satır" imkânsız bir durumdur — damga
   ancak sonradan yapılan bir tarih düzeltmesinden kalmış olabilir (kayıt ileri
   tarihle girilip hemen geçmişe çekilmiş). Böyle bir satır gerçekte bir onay
   bekleyişi değildir: veri yazılmadan kapıdan çıkar, yoksa bakiyeye hiç
   girmeden sonsuza dek bildirimde onay bekler. Eski 'pending' taksitlerle aynı
   yaklaşım. Yeni satırlarda bu durum artık oluşmaz: update/updateMany tarih
   geçmişe çekilince damgayı düşürür. */
function stampFromEdit(t: ApprovalGated): boolean {
  if (!t.date || !t.createdAt) return false
  const created = t.createdAt.slice(0, 10)
  return created.length === 10 && t.date.slice(0, 10) < created
}

// Satır onay kapısında mı bekliyor? Taksit satırları BEKLEMEZ: satın alma
// taahhüdü ilk gün verilmiştir, taksitler günü gelince kendiliğinden işlenir.
// Eski kayıtlarda 'pending' damgalı taksitler de bu kuralla veri yazılmadan
// kapıdan çıkar. Taksit satırı `installGroupId` ile tanınır (bkz. calcAvailableCredit).
export function awaitsApproval(t: ApprovalGated): boolean {
  return t.approvalStatus === 'pending' && !t.isInstallment && !t.installGroupId && !stampFromEdit(t)
}

export function isPosted(
  t: Pick<Transaction, 'date'> & ApprovalGated,
  asOf: string = today(),
): boolean {
  return t.date.slice(0, 10) <= asOf && !awaitsApproval(t)
}

export function excludeFuture<T extends Pick<Transaction, 'date'> & ApprovalGated>(
  transactions: T[],
  asOf: string = today(),
): T[] {
  return transactions.filter(t => isPosted(t, asOf))
}

// Sum of all transaction effects on an account, in the ACCOUNT'S OWN currency
// (a TRY account's balance is TRY, a USD account's is USD). Used to derive the
// current balance from initialBalance.
//
// Cross-currency transfers (S2): the outgoing leg is `amount` (already in the
// source = transfer currency). The incoming leg is `amount` when the transfer
// currency matches the target account (same-currency, exact, the common case),
// otherwise the TRY-normalized value converted into the target's currency.
export function computeTransactionEffect(
  account: Pick<Account, 'id' | 'currency'>,
  transactions: Transaction[],
): number {
  let minor = 0
  for (const t of transactions) {
    if (t.type === 'transfer') {
      if (t.accountId === account.id) minor -= toMinor(t.amount)
      if (t.toAccountId === account.id) {
        const incoming = t.currency === account.currency
          ? t.amount
          : fromBaseTry(baseAmount(t), account.currency)
        minor += toMinor(incoming)
      }
    } else if (t.accountId === account.id) {
      minor += t.type === 'income' ? toMinor(t.amount) : -toMinor(t.amount)
    }
  }
  return toMajor(minor)
}

// Bir işlem `accountId`'ye DOKUNUYOR mu — transferin HEDEF bacağı da dahil.
// computeTransactionEffect (yukarıda) transferde İKİ hesabın da bakiyesini
// oynatır, dolayısıyla gelen transfer hedef hesabın da işlemidir. Hesap detayı
// (AccountDetailClient), hesap kartları (views/shared), arama (txSearch) ve
// raporlar bu kuralı zaten uyguluyordu; tek doğruluk kaynağı olsun diye burada.
export function txTouchesAccount(
  t: Pick<Transaction, 'accountId' | 'toAccountId'>,
  accountId: string,
): boolean {
  return t.accountId === accountId || t.toAccountId === accountId
}

// Kuru HİÇ bilinmeyen (ne verilen fiyat setinde ne fx'te canlı/son bilinen)
// döviz hesabı ham sayıyla TOPLANMAZ — eskiden 10.000 $ net varlığa 10.000 ₺
// diye giriyordu. Dışarıda kalır; ekran bunu unvaluedCurrencies ile belirtir.
export function calcNetWorth(accounts: Account[], prices?: PriceData | null): number {
  let minor = 0
  for (const a of accounts) {
    if (a.isArchived) continue
    const rate = accountTryRate(a.currency, prices)
    if (rate === null) continue
    minor += toMinor(a.currency === 'TRY' ? a.balance : a.balance * rate)
  }
  return toMajor(minor)
}

// Gross assets: only positive balances count — debts (credit cards, loans
// with negative balance) are excluded, unlike calcNetWorth.
export function calcTotalAssets(accounts: Account[], prices?: PriceData | null): number {
  let minor = 0
  for (const a of accounts) {
    if (a.isArchived) continue
    const rate = accountTryRate(a.currency, prices)   // calcNetWorth ile aynı kural
    if (rate === null) continue
    const balance = a.currency === 'TRY' ? a.balance : a.balance * rate
    if (balance > 0) minor += toMinor(balance)
  }
  return toMajor(minor)
}

// Kartın henüz bakiyeye işlenmemiş (vadesi gelmemiş) taksit satırlarının
// toplamı. Kullanılabilir limit bunu bloke eder; kenar çubuğu "taksitler dahil"
// borcu göstermek için bakiyeden düşer. Taksit satırı tanımı için aşağıdaki
// calcAvailableCredit notuna bakın.
export function calcPendingInstallments(
  account: Pick<Account, 'id'>,
  transactions: Transaction[] = [],
): number {
  let minor = 0
  for (const t of transactions) {
    if (
      (t.isInstallment || !!t.installGroupId) &&
      t.type === 'expense' &&
      t.accountId === account.id &&
      !isPosted(t)
    ) {
      minor += toMinor(t.amount)
    }
  }
  return toMajor(minor)
}

/* ── "Her şey dahil" net varlık ────────────────────────────────────────────
   Kullanıcı talebi (15 Ara 2026): net varlık NEREDE GÖRÜNÜRSE GÖRÜNSÜN kredi
   kartının vadesi gelmemiş taksitlerini de borç sayar. Hesap bakiyesi yalnız
   tarihi gelmiş taksit satırlarını içerdiği için ham net varlık kartın gerçek
   yükünü göstermiyordu; Hesaplar sayfasının kutucukları taksitleri sayarken
   başlıktaki toplam saymadığı için sayfa kendi kendiyle çelişiyordu.

   Tek kural tek yerde: hesap listesi `withPendingInstallments`'tan geçirilip
   sonra her zamanki calcNetWorth / calcTotalAssets çağrılır. Böylece kur
   çevrimi, arşiv kuralı ve işaret konvansiyonu hiç değişmeden kalır. */
export function withPendingInstallments(
  accounts: Account[],
  transactions: Transaction[],
): Account[] {
  return accounts.map((a) => {
    if (a.type !== 'credit_card') return a
    const pending = calcPendingInstallments(a, transactions)
    return pending > 0 ? { ...a, balance: a.balance - pending } : a
  })
}

// Vadesi gelmemiş taksitlerin TRY toplamı — tek bir tarihe göre. Geçmiş bir
// tarihte, O GÜN henüz işlenmemiş olan taksitler sayılır: bugüne kadar bakiyeye
// kaymış olanlar da dahil (o gün gelecek taksitti). Trend karşılaştırmaları
// (geçen ay sonu) bunu kullanır; `withPendingInstallments` ile aynı küme,
// farkı yalnız kesim tarihi ve TRY-normalize tutar (bkz. baseAmount).
export function calcPendingInstallmentsAsOf(
  accounts: Account[],
  transactions: Transaction[],
  asOf: string,
): number {
  let minor = 0
  for (const r of installmentRows(accounts, transactions)) {
    if (r.born <= asOf && r.date > asOf) minor += r.minor
  }
  return toMajor(minor)
}

// Gün gün vadesi gelmemiş taksit toplamı (TRY) — net varlık grafiklerinin
// geriye yürüyüşü için, buildDebtBurdenSeries ile aynı desen. Sabit bir tutar
// düşmek yanlış olurdu: bugün bakiyede olan bir taksit geçmişte GELECEK
// taksitti, yani o gün de borçtu. Taksit vadesi geldiği gün bakiye ve bu seri
// aynı tutarda azaldığı için net varlık DEĞİŞMEZ (borç ödemesiyle aynı mantık).
export function buildPendingInstallmentSeries(
  accounts: Account[],
  transactions: Transaction[],
  dates: string[],
): number[] {
  const out = new Array<number>(dates.length).fill(0)
  if (dates.length === 0) return out
  const rows = installmentRows(accounts, transactions)
  if (rows.length === 0) return out
  // İki sayaç, ikisi de tarihe göre AZALAN — geriye yürüyüşle aynı sıra.
  // `due`: o günden sonra vadesi gelen taksitler. `unborn`: o gün henüz
  // yapılmamış alışverişlerin taksitleri; bunlar `due`'dan geri çıkarılır.
  const byDue  = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1))
  const byBorn = [...rows].sort((a, b) => (a.born < b.born ? 1 : -1))
  let due = 0, unborn = 0, d = 0, b = 0
  for (let i = dates.length - 1; i >= 0; i--) {
    const day = dates[i]
    while (d < byDue.length  && byDue[d].date  > day) { due    += byDue[d].minor;  d++ }
    while (b < byBorn.length && byBorn[b].born > day) { unborn += byBorn[b].minor; b++ }
    out[i] = toMajor(due - unborn)
  }
  return out
}

/* Kredi kartlarının taksit satırları, her biri "alışveriş günü" (born) damgalı.
   Taksit yükü yalnız alışveriş yapıldıktan SONRA sayılır — borç serisindeki
   debtBirthDate ile aynı kural: eylülde yapılmamış bir alışverişin taksitleri
   eylül ayının net varlığını düşürmemeli. Grup günü, grubun en erken taksit
   tarihidir; ileri tarihli girilmiş bir alışveriş BUGÜN doğmuş sayılır, böylece
   serinin son noktası calcPendingInstallments ile (dolayısıyla başlıktaki
   rakamla) birebir aynı kalır. */
function installmentRows(
  accounts: Account[],
  transactions: Transaction[],
): { date: string; born: string; minor: number }[] {
  const cards = new Set(
    accounts.filter(a => a.type === 'credit_card' && !a.isArchived).map(a => a.id),
  )
  if (cards.size === 0) return []
  const rows = transactions.filter(t =>
    (t.isInstallment || !!t.installGroupId) && t.type === 'expense' && cards.has(t.accountId))
  const firstOfGroup = new Map<string, string>()
  for (const t of rows) {
    const key = t.installGroupId ?? t.id
    const day = t.date.slice(0, 10)
    const cur = firstOfGroup.get(key)
    if (!cur || day < cur) firstOfGroup.set(key, day)
  }
  const todayStr = today()
  return rows.map((t) => {
    const first = firstOfGroup.get(t.installGroupId ?? t.id)!
    return {
      date: t.date.slice(0, 10),
      born: first < todayStr ? first : todayStr,
      minor: toMinor(baseAmount(t)),
    }
  })
}

export function calcAvailableCredit(account: Account, transactions: Transaction[] = []): number {
  if (account.type !== 'credit_card' || !account.creditLimit) return 0
  // Balance is negative for credit card debt; posted transactions (past/current
  // installments included) are already folded into it.
  //
  // Taksitli işlemler, taksit sayısından bağımsız olarak satın alma tarihinde
  // TÜM tutarıyla limitten düşer (gerçek kredi kartı davranışı). Bakiye yalnızca
  // tarihi gelmiş taksit satırlarını içerdiğinden (taksitler onay beklemez, bkz.
  // awaitsApproval), henüz bakiyeye işlenmemiş gelecek tarihli taksit satırlarının tutarını available
  // limitten ayrıca düşeriz. Böylece satın almanın toplam taahhüdü ilk günden
  // itibaren bloke olur; taksitler geldikçe bakiyeye kayar ama toplam bloke tutar
  // değişmez (net etki sıfır). Borç ödendikçe limit normal şekilde geri açılır.
  //
  // Taksit satırı `installGroupId` ile tanınır — silme, toplu silme ve rapor
  // indirgemesi (remove / removeMany / collapseInstallments) grubu hep bu
  // kimlikle bulur. Yalnız `isInstallment` bayrağına bakmak, bayrağı taşımayan
  // grup satırlarında gelecek taksitleri limitten HİÇ düşürmüyordu (12.000 ₺ /
  // 6 taksitte kullanılabilir 48.000 yerine 58.000 görünüyordu).
  return toMajor(
    toMinor(account.creditLimit) + toMinor(account.balance) - toMinor(calcPendingInstallments(account, transactions)),
  )
}

// categoryId can hold a plain UUID or a JSON-encoded string[] for multi-category budgets
export function getBudgetCategoryIds(budget: Pick<Budget, 'categoryId'>): string[] {
  const raw = budget.categoryId
  if (raw && raw.trimStart().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.every(x => typeof x === 'string')) return parsed
    } catch {}
  }
  return raw ? [raw] : []
}

// Resolve a budget's display state against the live categories. When the live
// category (or categories, for multi-category budgets) still exist, show their
// names + icons. When they've been deleted, fall back to the name snapshot
// stamped on the budget ("<name> (arşiv)"); if no snapshot exists, a generic
// placeholder. Deleted categories aren't pulled to other devices, so the
// snapshot on the budget itself is the only robust source.
export function resolveBudgetCategories(
  budget: Budget,
  liveCategories: Category[],
): { cats: Category[]; label: string; archived: boolean } {
  // Toplam aylık limit bir kategoriye bağlı değildir (bildirim paneli de bu
  // etiketi kullanır)
  if (isTotalBudget(budget)) return { cats: [], label: TOTAL_BUDGET_LABEL, archived: false }
  const ids = getBudgetCategoryIds(budget)
  const cats = ids
    .map(id => liveCategories.find(c => c.id === id))
    .filter((c): c is Category => Boolean(c))
  if (cats.length > 0) {
    return { cats, label: cats.map(c => c.name).join(', '), archived: false }
  }
  if (budget.categoryName) {
    return { cats: [], label: `${budget.categoryName} (arşiv)`, archived: true }
  }
  return { cats: [], label: 'Bütçe (kategorisi silinmiş)', archived: true }
}

// Kategoriler 3 seviyeye kadar hiyerarşik: bütçe üst kategoriye açılmış olsa da
// harcamalar alt kategorilere kaydedilir. Verilen id'leri tüm alt kategorileriyle
// (transitif) genişletir — kategori detay sayfasındaki descendantIds kuralıyla aynı.
export function expandCategoryIds(ids: string[], categories: Category[]): Set<string> {
  const byParent = new Map<string, string[]>()
  for (const c of categories) {
    if (!c.parentId) continue
    const siblings = byParent.get(c.parentId)
    if (siblings) siblings.push(c.id)
    else byParent.set(c.parentId, [c.id])
  }
  const result = new Set<string>()
  const stack = [...ids]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (result.has(id)) continue
    result.add(id)
    const children = byParent.get(id)
    if (children) stack.push(...children)
  }
  return result
}

/** İç içe bütçelerden yalnız EN ÜSTTEKİLER. Üst kategori bütçesi alt
 *  kategorilerin harcamasını zaten kapsar (calcBudgetSpent → expandCategoryIds);
 *  "Yemek" ve "Restoran" bütçelerini özet toplamında yan yana toplamak
 *  Restoran'daki 1.000 ₺'yi 2.000 ₺ harcanmış gösteriyordu. Bir bütçenin TÜM
 *  kategorileri başka bir bütçenin (alt kategorileriyle) kapsamındaysa o bütçe
 *  özete girmez; aynı kategoriye iki bütçe varsa biri kalır. Kısmi örtüşme
 *  (çok kategorili bütçe) olduğu gibi bırakılır. */
export function topLevelBudgets<T extends Pick<Budget, 'id' | 'categoryId'>>(
  budgets: T[],
  categories: Category[],
): T[] {
  const scopes = budgets.map(b => {
    const own = getBudgetCategoryIds(b)
    return { b, own, all: expandCategoryIds(own, categories) }
  })
  const within = (inner: typeof scopes[number], outer: typeof scopes[number]) =>
    inner.own.length > 0 && inner.own.every(id => outer.all.has(id))
  return scopes
    .filter((x, i) => !scopes.some((y, j) => {
      if (i === j || !within(x, y)) return false
      // Karşılıklı kapsama (aynı kategori kümesi): listede önce gelen kalır
      return !within(y, x) || j < i
    }))
    .map(x => x.b)
}

export function calcBudgetSpent(
  budget: Budget,
  transactions: Transaction[],
  my?: MonthYear,
  categories: Category[] = [],
): number {
  const range = my
    ? monthRange(my)
    : budget.period === 'monthly' && budget.month && budget.year
      ? monthRange({ month: budget.month, year: budget.year })
      : yearRange(budget.year ?? new Date().getFullYear())

  const categoryIds = expandCategoryIds(getBudgetCategoryIds(budget), categories)
  // Budgets are TRY-denominated → sum the normalized amountTry (S3), not raw.
  // isFlowTx: harcanan tutar bir AKIŞ metriğidir → onay bekleyen (pending) ve
  // tarihi gelmemiş satırlar sayılmaz, tıpkı hiçbir bakiyeyi etkilemedikleri
  // gibi (isPosted tek doğruluk kaynağı). Aksi halde iki bekleyen gider bütçeyi
  // kullanıcı onaylamadan 'exceeded' gösteriyordu.
  // Çoklu kategori: bölünmüş işlem kategori başına birer paya açılır, böylece
  // bütçe yalnızca KENDİ kategorisine düşen payı sayar (tamamını değil).
  // Önce ucuz işlem düzeyi elemeler (tür, tarih, akış), SONRA paylara açma:
  // paylar bu alanları işlemden aynen taşır, sonuç aynıdır — ama 25 bin
  // işlemin tamamını her bütçe × her ay için paylara açmak sayfaları
  // donduruyordu (Ara 2026 hız ölçümü).
  const inScope = transactions.filter(tx =>
    tx.type === 'expense' &&
    isInRange(tx.date, range.from, range.to) &&
    isFlowTx(tx),
  )
  const matching = expandByCategory(inScope).filter(tx =>
    tx.categoryId !== undefined &&
    categoryIds.has(tx.categoryId),
  )
  return sumBy(matching, baseAmount)
}

// Devir (rollover): açık bir bütçede BİR ÖNCEKİ ayda harcanmayan tutar bu ayın
// limitine eklenir. Bilinçli olarak tek ay geriye bakılır — zincirleme birikim
// yok: aylarca dokunulmayan bir bütçe limiti şişirmesin, kullanıcı da "geçen
// aydan kalan" sayısını tek bakışta doğrulayabilsin. Aşım bir sonraki aya
// borç olarak devretmez (yalnız artan devreder).
//
// Bütçenin oluşturulma tarihi tutulmuyor; takip başlamadan önceki boş bir ay
// "hiç harcanmamış" sayılıp limiti ikiye katlamasın diye, defterde önceki ayın
// sonuna kadar hiç işlem yoksa devir sıfırdır.
export function calcBudgetCarryover(
  budget: Budget,
  transactions: Transaction[],
  my?: MonthYear,
  categories: Category[] = [],
): number {
  if (!budget.rollover || !my) return 0
  const prev = my.month === 1 ? { month: 12, year: my.year - 1 } : { month: my.month - 1, year: my.year }
  const prevEnd = monthRange(prev).to
  if (!transactions.some(tx => tx.date.slice(0, 10) <= prevEnd)) return 0
  const prevSpent = calcBudgetSpent(budget, transactions, prev, categories)
  return Math.max(0, subMoney(budget.amount, prevSpent))
}

export function enrichBudget(
  budget: Budget,
  transactions: Transaction[],
  my?: MonthYear,
  categories: Category[] = [],
): BudgetWithSpent {
  const spent = calcBudgetSpent(budget, transactions, my, categories)
  const carryover = calcBudgetCarryover(budget, transactions, my, categories)
  const limit = toMajor(toMinor(budget.amount) + toMinor(carryover))
  const remaining = Math.max(0, subMoney(limit, spent))
  const percentUsed = limit > 0 ? (spent / limit) * 100 : 0
  const status = budgetStatusOf(percentUsed, budget.alertThreshold)

  return { ...budget, spent, carryover, limit, remaining, percentUsed, status }
}

/** Kategori ve toplam bütçenin ORTAK durum eşiği: %100 aşıldı, uyarı eşiği uyarı. */
export function budgetStatusOf(percentUsed: number, alertThreshold: number): BudgetStatus {
  return percentUsed >= 100 ? 'exceeded'
    : percentUsed >= alertThreshold ? 'warning'
    : 'ok'
}

/* ── Toplam aylık bütçe ───────────────────────────────────────────────────
   Çalışma alanı başına isteğe bağlı TEK "toplam aylık harcama limiti".
   SAKLAMA: yeni tablo/sütun yok — budgets tablosunda özel bir satır:
   period = 'total', categoryId = TOTAL_BUDGET_CATEGORY, kimlik alandan
   türetilir (totalBudgetId) ki iki cihaz aynı anda limit koyduğunda iki satır
   değil aynı satır oluşsun (keep_newer_row, 0016). Böylece eşitleme, yedek,
   paylaşım (editör düzenler, salt okuma göremez yazamaz) ve çalışma alanı
   bölümlemesi kategori bütçeleriyle AYNI yoldan, migration'sız çalışır.
   Kategori bütçesi yüzeyleri period === 'monthly' süzer; bu satırı görmezler.

   HARCAMA TANIMI yeni değildir: calcMonthlyFlow(...).expense — Raporlar'ın
   ve dashboard'un aylık gideriyle aynı akış kuralı (isFlowTx: onay bekleyen /
   gelecek tarihli / mutabakat / yatırım ve borç anaparası / alanlar arası
   transfer hariç; transferler zaten gider değil). Çağıran, Bütçeler sayfası
   gibi collapseInstallments uygulanmış defteri verir (taksit satın alma
   ayına toplu). İade gelir kaydıdır; gideri azaltmaz — kategori bütçeleriyle
   aynı. */

export const TOTAL_BUDGET_CATEGORY = '__total__'
export const TOTAL_BUDGET_LABEL = 'Toplam aylık bütçe'
export const TOTAL_BUDGET_ID_PREFIX = 'total-budget-'

export function isTotalBudget(b: Pick<Budget, 'period'>): boolean {
  return b.period === 'total'
}

/** Bir kategoriye bağlı (gerçek) bütçe mi? Toplam limit satırı — period ya da
 *  özel categoryId'siyle (bozuk/eski bir yazmada biri eksik kalsa bile) —
 *  hariç. Bütçe listeleyen, kategori kimliklerini dolaşan HER yer bunu kullanır. */
export function isCategoryBudget(b: Pick<Budget, 'period' | 'categoryId'>): boolean {
  return !isTotalBudget(b) && b.categoryId !== TOTAL_BUDGET_CATEGORY
}

/** Aylık kategori bütçesi — bütçe kartları, kenar çubuğu, rapor, bildirim. */
export function isMonthlyCategoryBudget(b: Pick<Budget, 'period' | 'categoryId'>): boolean {
  return b.period === 'monthly' && isCategoryBudget(b)
}

export function totalBudgetId(workspaceId: string): string {
  return `${TOTAL_BUDGET_ID_PREFIX}${workspaceId}`
}

export function isTotalBudgetId(id: string): boolean {
  return id.startsWith(TOTAL_BUDGET_ID_PREFIX)
}

/** Toplam limit için BudgetWithSpent (bildirim paneli bütçe uyarısıyla aynı biçim).
 *  Devir yok: toplam limit her ay sabittir. */
export function enrichTotalBudget(total: Budget, ledger: Transaction[], my: MonthYear): BudgetWithSpent {
  const spent = calcMonthlyFlow(ledger, my).expense
  const limit = total.amount
  const remaining = Math.max(0, subMoney(limit, spent))
  const percentUsed = limit > 0 ? (spent / limit) * 100 : 0
  return {
    ...total, spent, carryover: 0, limit, remaining, percentUsed,
    status: budgetStatusOf(percentUsed, total.alertThreshold),
  }
}

export interface TotalBudgetSummary {
  spent: number
  limit: number
  remaining: number
  /** Aşım tutarı (aşılmadıysa 0) */
  overBy: number
  percentUsed: number
  status: BudgetStatus
  /** Ayın kalan günü (bugün dahil). Geçmiş ay 0, gelecek ay ayın tamamı. */
  daysLeft: number
  /** Kalan / kalan gün — "günde ortalama ne harcayabilirim". Gün yoksa 0. */
  dailyRemaining: number
  /** Aylık kategori bütçelerinin limit toplamı (devir hariç) */
  categoryBudgetsTotal: number
  /** Kategori bütçeleri toplamı toplam limitten büyük mü (plan tutarsız) */
  categoryBudgetsExceedLimit: boolean
}

export function summarizeTotalBudget(
  total: Budget,
  ledger: Transaction[],
  my: MonthYear,
  budgets: Budget[],
  asOf: string = today(),
  categories: Category[] = [],
): TotalBudgetSummary {
  const e = enrichTotalBudget(total, ledger, my)
  const { from, to } = monthRange(my)
  const day = asOf.slice(0, 10)
  const daysInMonth = Number(to.slice(8, 10))
  const daysLeft = day > to ? 0
    : day < from ? daysInMonth
    : daysInMonth - Number(day.slice(8, 10)) + 1
  // İç içe bütçenin limiti üst bütçenin içindedir: iki kez toplanırsa "kategori
  // bütçeleri toplam limiti aşıyor" uyarısı yanlış tetikleniyordu.
  const categoryBudgetsTotal = sumBy(
    topLevelBudgets(budgets.filter(b => isMonthlyCategoryBudget(b) && !b.deleted_at), categories),
    b => b.amount,
  )
  return {
    spent: e.spent,
    limit: e.limit,
    remaining: e.remaining,
    overBy: Math.max(0, subMoney(e.spent, e.limit)),
    percentUsed: e.percentUsed,
    status: e.status,
    daysLeft,
    dailyRemaining: daysLeft > 0 ? toMajor(Math.floor(toMinor(e.remaining) / daysLeft)) : 0,
    categoryBudgetsTotal,
    categoryBudgetsExceedLimit: toMinor(categoryBudgetsTotal) > toMinor(e.limit),
  }
}

// Yatırım anapara (özsermaye) hareketi — fon/varlık ALIMI ("… Alımı") ve
// satıştaki anapara dönüşü ("… Satışı"). Bunlar gerçek gelir/gider DEĞİL: kendi
// paranın nakit↔varlık arasında yer değiştirmesidir. Akış (gelir/gider/net)
// toplamlarından dışlanır; yalnızca gerçekleşen kâr/zarar ("… Satış Kârı" /
// "… Satış Zararı") gelir/gider sayılır — kullanıcının satıştan gerçek kazancı/
// kaybı budur.
//
// DİKKAT: net-varlık HAM yürüyüşü (calcNetWorthDelta / buildTrendData / NetWorthChart)
// bu satırları YİNE toplamak ZORUNDA — hesap bakiyelerini gerçekten oynatırlar
// (alış nakiti düşürür, satış nakiti artırır) ve portföy değeriyle çift-taraflı
// olarak netleşip net değeri sabit tutarlar. Bu yüzden dışlama yalnızca akış
// fonksiyonlarında (calcPeriodFlow/calcMonthlyFlow) yapılır; yürüyüşün kuralı
// (netWorthDelta) satır tipine bakar, akış yüklemine değil.
export function isInvestmentPrincipalTx(t: Pick<Transaction, 'icon' | 'description'>): boolean {
  // Satış satırı sonunda açıklayıcı parantez taşıyabilir: "… Satışı (maliyet; satış bedeli ₺…)"
  return !!t.icon && (t.description.endsWith('Alımı') || /Satışı( \([^()]*\))?$/.test(t.description))
}

// Borç ANAPARASI — borç kurulurken paranın hesaba girişi ("… borç girişi") veya
// hesaptan çıkışı ("… verilen borç"). Bunlar gerçek gelir/gider DEĞİL: alınan
// borç gelir değildir (karşılığında bir yükümlülük doğar), verilen borç gider
// değildir (karşılığında bir alacak doğar). Akış (gelir/gider/net) toplamlarından
// dışlanır; yatırım anaparasıyla AYNI mantık ve aynı işaret konvansiyonu
// (icon + açıklama son eki — kullanıcı satırları icon taşımaz).
//
// DİKKAT: bakiyeyi ve net-varlık HAM yürüyüşünü GERÇEKTEN oynatırlar (para
// hesaba girer/çıkar) — dışlama yalnızca akış fonksiyonlarında yapılır.
export const DEBT_PRINCIPAL_IN_SUFFIX  = 'borç girişi'
export const DEBT_PRINCIPAL_OUT_SUFFIX = 'verilen borç'

export function isDebtPrincipalTx(t: Pick<Transaction, 'icon' | 'description'>): boolean {
  return !!t.icon && (
    t.description.endsWith(DEBT_PRINCIPAL_IN_SUFFIX) ||
    t.description.endsWith(DEBT_PRINCIPAL_OUT_SUFFIX)
  )
}

/* Borç ANAPARASI satırının borcuyla eşleştirilmesi (debt-links.ts buradan
   yeniden dışa aktarır; yükümlülük yürüyüşü de borcun doğum tarihi için
   kullandığından burada durur — döngüsel içe aktarma olmasın diye).
     1. ID bağı — `debtPrincipalId` borcun id'sini taşıyorsa yalnız o satır.
     2. Alan eklenmeden ÖNCE yazılmış satırlar → icon + açıklama eşleşmesi;
        yalnız TEK aday varsa döner (yanlış satırı seçmektense hiç seçmemek). */
type PrincipalTxCandidate = Pick<Transaction, 'icon' | 'description' | 'debtPrincipalId'>

/** Anapara satırının açıklaması — akış toplamlarından dışlanmayı sağlayan
 *  son ek (isDebtPrincipalTx) buradan gelir, tek kaynak. */
export function debtPrincipalDescription(debt: Pick<Debt, 'name' | 'direction'>): string {
  const suffix = debt.direction === 'owe' ? DEBT_PRINCIPAL_IN_SUFFIX : DEBT_PRINCIPAL_OUT_SUFFIX
  return `${debt.name} — ${suffix}`
}

export function findDebtPrincipalTx<T extends PrincipalTxCandidate>(
  debt: Pick<Debt, 'id' | 'name' | 'direction'>,
  transactions: readonly T[],
): T | undefined {
  const linked = transactions.find(t => t.debtPrincipalId === debt.id)
  if (linked) return linked

  const description = debtPrincipalDescription(debt)
  const matches = transactions.filter(t =>
    !t.debtPrincipalId &&          // başka bir borca bağlanmış satır aday değil
    isDebtPrincipalTx(t) &&
    t.description === description,
  )
  return matches.length === 1 ? matches[0] : undefined
}

// Çalışma alanları arası transferin bacağı — kaynak alandaki 'expense' ve hedef
// alandaki 'income' (borç ödemeli transferde ayrıca 'transfer' tipli ödeme).
// İki alan da aynı kullanıcınındır: para yalnızca kendi cepleri arasında yer
// değiştirir, hiçbir alanda gelir ya da gider DEĞİLDİR. Bakiyeyi gerçekten
// oynatır (bacaklar income/expense tipindedir) — dışlama yalnız akışta.
export function isWorkspaceTransferTx(t: Partial<Pick<Transaction, 'workspaceTransferId'>>): boolean {
  return !!t.workspaceTransferId
}

/** Listedeki tür filtresi için tür: çalışma alanları arası transferin bacağı
 *  defterde gelir/gider tiplidir ama kullanıcı için transferdir — "Transfer"
 *  filtresinde görünür, "Gelir"/"Gider"de görünmez (13 Ara 2026). */
export function listTypeOf(t: Pick<Transaction, 'type'> & Partial<Pick<Transaction, 'workspaceTransferId'>>): Transaction['type'] {
  return isWorkspaceTransferTx(t) ? 'transfer' : t.type
}

// Alacak TAHSİLATI — verdiğim bir borcun geri ödemesi (gelir tipli, debtId'li
// satır; borç yönü 'owed'). Para hesaba gerçekten girer ama gelir DEĞİLDİR:
// alacak nakde döner, yani yalnızca varlığın biçimi değişir. Verilen borç gider
// sayılmadığı gibi (… verilen borç) geri dönüşü de gelir sayılmaz. İşaret
// debtId'dir (açıklama/ikon sezgisine dayanmaz); satır ayrıca
// DEBT_COLLECTION_ICON taşır ki `!t.icon` ile süzen dağılım yüzeyleri (kategori
// donut'u, en çok gelir getirenler) de onu dışlasın.
export const DEBT_COLLECTION_ICON = '🤝'

export function isDebtCollectionTx(t: Partial<Pick<Transaction, 'type' | 'debtId'>>): boolean {
  return t.type === 'income' && !!t.debtId
}

/** Anapara hareketi — yatırım özsermayesi, borç anaparası, alacak tahsilatı
 *  VEYA çalışma alanları arası transfer bacağı. Gerçek gelir/gider olmayan,
 *  yalnızca paranın yer değiştirdiği defter satırları: akış (gelir/gider/net)
 *  toplamlarından dışlanır, bakiye/net-varlık HAM yürüyüşüne dahildir. Akışı
 *  isFlowTx üzerinden hesaplamayan yüzeyler (nakit akışı, DetailedStats) bu tek
 *  yüklemi paylaşır ki dışlama kuralı iki yerde ayrışmasın. */
export function isPrincipalMoveTx(
  t: Pick<Transaction, 'icon' | 'description'>
    & Partial<Pick<Transaction, 'workspaceTransferId' | 'type' | 'debtId'>>,
): boolean {
  return isInvestmentPrincipalTx(t) || isDebtPrincipalTx(t) || isWorkspaceTransferTx(t)
    || isDebtCollectionTx(t)
}

// Gerçekleşen yatırım kâr/zararı — satış anında yazılan "… Satış Kârı" (gelir),
// "… Satış Zararı" (gider) ve o kârdan kesilen "… Satış Stopajı" (gider) defter
// satırları. Bunlar GERÇEK nakit gelir/giderdir ve normalde akışa (isFlowTx)
// dahildir. Ancak dashboard "Fon getirileri dahil" anahtarı KAPALIYKEN,
// kullanıcı fon-sız bir gelir/net görmek istediğinden bu satırlar da
// (gerçekleşmemiş fon getirisiyle birlikte) akıştan çıkarılır. Stopaj kârın
// EKİdir: kâr akıştan çıkarılıp vergisi bırakılırsa net fon-sız olmaz, fon-sız
// artı bir vergi gideri olurdu.
// icon+açıklama sezgisi isInvestmentPrincipalTx ile aynı konvansiyonu paylaşır.
export function isRealizedInvestmentPnlTx(t: Pick<Transaction, 'icon' | 'description'>): boolean {
  return !!t.icon && (
    t.description.endsWith('Satış Kârı') ||
    t.description.endsWith('Satış Zararı') ||
    t.description.endsWith('Satış Stopajı')
  )
}

// Income/expense/net over an already date-scoped slice, summed in TRY-normalized
// amountTry (S2/S3) via integer minor units (S8). No ghosting — callers decide
// whether to pre-filter reconciliation.
function sumFlow(inRange: Transaction[]): { income: number; expense: number; net: number } {
  const income  = sumBy(inRange.filter(t => t.type === 'income'),  baseAmount)
  const expense = sumBy(inRange.filter(t => t.type === 'expense'), baseAmount)
  return { income, expense, net: subMoney(income, expense) }
}

// A transaction that counts toward income/expense/net FLOW totals: posted
// (approved + arrived, isPosted), not a balance-reconciliation ghost, and not
// an investment principal move (… Alımı/… Satışı), not a debt principal
// move (… borç girişi/… verilen borç), not a debt collection (income with
// debtId) and not a cross-workspace transfer leg (workspaceTransferId). This is the SINGLE flow
// predicate — calcPeriodFlow/calcMonthlyFlow AND every surface that sums flow
// over an already-scoped slice (işlem özet çubuğu, kişi/etiket/kategori detay
// toplamları) share it, so no two widgets can drift apart on which rows count.
// GERÇEKLEŞEN K/Z (… Satış Kârı/Zararı) burada DAHİLDİR — gerçek gelir/giderdir.
export function isFlowTx(t: Transaction, asOf: string = today()): boolean {
  return isPosted(t, asOf)
    && !isReconciliation(t)
    && !isPrincipalMoveTx(t)
}

// Flow metrics (income/expense/net) exclude balance-reconciliation ("ghost")
// entries everywhere — they correct raw balances only and must never inflate
// any income/expense total or average. Net-worth math uses calcNetWorthDelta.
export function calcPeriodFlow(
  transactions: Transaction[],
  from: string,
  to: string,
): { income: number; expense: number; net: number } {
  // isFlowTx: onay bekleyen (pending) / tarihi gelmemiş / mutabakat / yatırım
  // anaparası satırları hiçbir akış toplamına girmez (tek doğruluk kaynağı).
  // slice(0,10): legacy tam-ISO datetime tarih de gün sınırında doğru kıyaslanır.
  const inRange = transactions.filter(tx => {
    const d = tx.date.slice(0, 10)
    return d >= from && d <= to && isFlowTx(tx)
  })
  return sumFlow(inRange)
}

export function calcMonthlyFlow(
  transactions: Transaction[],
  my: MonthYear,
): { income: number; expense: number; net: number } {
  const { from, to } = monthRange(my)
  // isFlowTx: calcPeriodFlow ile aynı kural — pending/gelecek/mutabakat/anapara hariç
  const inRange = transactions.filter(tx => isInRange(tx.date, from, to) && isFlowTx(tx))
  return sumFlow(inRange)
}

/* ── Net varlık yürüyüşü: bir satırın hesap bakiyelerine etkisi ──────────────
   Net varlık grafikleri (ana sayfa, Raporlar trendi, İstatistikler, Tahmin
   "Tüm Zamanlar" geçmişi) bugünkü bakiyeden GERİYE yürür ve her günün bu
   deltasını geri alır. Kural hesap bakiyesinin kendisiyle aynıdır
   (computeTransactionEffect): gelir +, gider −; transferde kaynak −, hedef +.
   İki bacağı da kapsamda olan transfer netleşir (0).

   Hedefi OLMAYAN transfer — borç ödemesi (debtId'li, toAccountId'siz) — paranın
   kapsamdan ÇIKIŞIDIR: kaynak hesabın bakiyesi gerçekten düşer, karşılığı
   yükümlülüğün azalmasıdır (buildDebtBurdenSeries ödemeyi geri ekler). Eskiden
   yürüyüş transferleri toptan atlıyordu: ödeme gününde sahte bir sıçrama
   oluşuyor, geçmiş noktalar ödenen taksitler kadar düşük çıkıyordu.

   Mutabakat ve anapara satırları DAHİLDİR — ham bakiyeyi gerçekten oynatırlar.
   Tutar TRY-normalize (baseAmount). `inScope` verilmezse tüm hesaplar kapsamdadır
   (toplam görünüm); tek hesap / likit havuz gibi alt kümelerde çağıran verir. */
export type AccountScope = (accountId: string) => boolean
const ALL_ACCOUNTS: AccountScope = () => true

/** Tek hareketin kapsamdaki hesapların TOPLAM bakiyesine işaretli etkisi; kapsamı
 *  hiç oynatmıyorsa (dışarıda kalan hesap ya da kapsam içi transfer) null. */
export function scopeDelta(
  type: Transaction['type'],
  amountTry: number,
  accountId: string,
  toAccountId: string | undefined,
  inScope: AccountScope = ALL_ACCOUNTS,
): number | null {
  const fromIn = inScope(accountId)
  if (type === 'income')  return fromIn ? amountTry : null
  if (type === 'expense') return fromIn ? -amountTry : null
  const toIn = !!toAccountId && inScope(toAccountId)
  if (fromIn === toIn) return null
  return fromIn ? -amountTry : amountTry
}

/** Bir defter satırının net varlığa (kapsamdaki bakiyelere) etkisi, TRY. */
export function netWorthDelta(t: Transaction, inScope: AccountScope = ALL_ACCOUNTS): number {
  return scopeDelta(t.type, baseAmount(t), t.accountId, t.toAccountId, inScope) ?? 0
}

/** Çağıranın zaten kapsamladığı (tarih) dilimin net varlık deltası — kuruş-exact. */
export function calcNetWorthDelta(transactions: Transaction[], inScope: AccountScope = ALL_ACCOUNTS): number {
  let minor = 0
  for (const t of transactions) minor += toMinor(netWorthDelta(t, inScope))
  return toMajor(minor)
}

// Bir (çağıran tarafından zaten kapsamlanmış: tarih/hesap/etiket/kişi) dilimi
// türe göre toplar; para birimi TRY-normalize (baseAmount, S2/S3), kuruş-exact
// (S8). Mutabakat AYIKLANMAZ — çağıran gösterdiği listeye ne dahilse onu geçirir
// (işlem listesi özet çubuğu gibi). Akış metriklerinde mutabakatı dışlaması
// gereken çağıranlar calcPeriodFlow/calcMonthlyFlow kullanmalı. Ham `amount`
// toplayıp ₺+$ karıştıran her yüzeyin (etiket/kişi/bütçe/kategori/işlem özeti)
// tek doğruluk kaynağı.
export function sumByType(
  transactions: Transaction[],
): { income: number; expense: number; transfer: number } {
  return {
    income:   sumBy(transactions.filter(t => t.type === 'income'),   baseAmount),
    expense:  sumBy(transactions.filter(t => t.type === 'expense'),  baseAmount),
    transfer: sumBy(transactions.filter(t => t.type === 'transfer'), baseAmount),
  }
}

// Giderleri bir anahtar (kategori/etiket vb.) altında TRY-normalize (baseAmount)
// ve kuruş-exact (minor birim biriktirme, S8) gruplar. Yatırıma bağlı gider
// satırları (`icon` işaretli) ve mutabakat ghost'ları dışlanır — kategori/etiket
// dağılım grafikleriyle DetailedStats aynı kuralı paylaşsın diye. Dönen değerler
// major-unit float; net'i ≤0 olan anahtarları çağıran ayıklar.
export function sumExpenseByKey(
  transactions: Transaction[],
  keyOf: (t: Transaction) => string,
): Map<string, number> {
  return sumTypeByKey(transactions, keyOf, 'expense')
}

// Gelir tarafının aynısı (kategori bazlı gelir dağılımı). Yatırım-ikonlu gelir
// satırları (anapara "… Satışı" ve gerçekleşen "… Satış Kârı") burada da dışlanır
// — dağılım grafiklerinin ortak kuralı: dağılım = "gerçek gelir/harcama", KPI =
// "akış" (realize K/Z KPI'da kalır). Bkz. sumExpenseByKey.
export function sumIncomeByKey(
  transactions: Transaction[],
  keyOf: (t: Transaction) => string,
): Map<string, number> {
  return sumTypeByKey(transactions, keyOf, 'income')
}

function sumTypeByKey(
  transactions: Transaction[],
  keyOf: (t: Transaction) => string,
  type: 'expense' | 'income',
): Map<string, number> {
  const minor = new Map<string, number>()
  // Çoklu kategori: bölünmüş satır paylarına açılır. Paylar tutarı BÖLÜŞTÜRDÜĞÜ
  // için kategori dışı anahtarlarda (etiket vb.) toplam değişmez — açmak yalnız
  // kategoriye göre gruplarken sonucu değiştirir, ki istenen de budur.
  for (const t of expandByCategory(transactions)) {
    if (t.type !== type || t.icon) continue
    if (isReconciliation(t) || isDebtCollectionTx(t)) continue
    const k = keyOf(t)
    minor.set(k, (minor.get(k) ?? 0) + toMinor(baseAmount(t)))
  }
  const out = new Map<string, number>()
  for (const [k, m] of minor) out.set(k, toMajor(m))
  return out
}

export function enrichDebt(debt: Debt): DebtWithRemaining {
  const remainingAmount = Math.max(0, subMoney(debt.totalAmount, debt.paidAmount))
  const progressPercent = debt.totalAmount > 0
    ? Math.min(100, (debt.paidAmount / debt.totalAmount) * 100)
    : 0
  return { ...debt, remainingAmount, progressPercent }
}

/* ── Borç yükümlülüğü (net değer) ────────────────────────────────────────────
   Net değer = varlıklar − KENDİ borçlarının KALANI. Yalnızca direction 'owe'
   sayılır; 'owed' (alacaklar) varlık olarak EKLENMEZ — tahsil edilebilirliği
   ayrı bir varsayımdır ve "Toplam Varlık" kartı brüt varlığı göstermeye devam
   eder (yalnız "Net Varlık" borçtan arındırılır).

   GEÇMİŞ DEĞERLER: bugünkü kalan KESİNDİR (totalAmount − paidAmount). Geçmiş bir
   tarihin yükümlülüğü bugünden GERİYE yürünerek bulunur: o tarihten SONRA yapılan
   ödemeler geri eklenir (o gün borç daha yüksekti) ve borç DOĞMADAN önce hiç
   sayılmaz (debtBirthDate: paranın hesaba girdiği gün — ilk taksit değil).
   Bu, net-varlık grafiklerinin nakdi bugünkü bakiyeden geriye
   yürütmesiyle AYNI çıpa mantığıdır — böylece grafik ile başlık aynı değeri verir.
   Sapma kaynağı: işlem karşılığı olmayan elle "Ödenen" düzeltmeleri yalnızca
   GEÇMİŞ noktaları etkiler; bugünkü değer her koşulda kesindir. */

/** Bir borcun BUGÜNKÜ kalanı. Kapatılmış borç yükümlülük değildir (isSettled
 *  elle de işaretlenebilir; "Toplam Borç" kartıyla aynı kural olsun diye tek
 *  yerde kararlaştırılır — geçmiş yürüyüşü ödemeleri geri ekleyerek bunu yine
 *  doğru şekilde büyütür). */
function debtRemainingNow(d: Debt): number {
  return d.isSettled ? 0 : Math.max(0, subMoney(d.totalAmount, d.paidAmount))
}

/** Borcun DOĞDUĞU gün: `borrowDate` (paranın el değiştirdiği gün) ?? anapara
 *  satırının tarihi (alan eklenmeden önceki borçlar) ?? `startDate`. startDate
 *  "ilk taksit" tarihidir; kredide genelde paradan ~1 ay sonradır. Onu doğum
 *  sayınca anapara hesaba girdiği halde yükümlülük bir ay sayılmıyor, grafiğin
 *  bugünkü noktası başlıktan kredi kadar yüksek çıkıyordu. */
export function debtBirthDate(
  debt: Pick<Debt, 'id' | 'name' | 'direction' | 'borrowDate' | 'startDate'>,
  transactions: readonly (PrincipalTxCandidate & Pick<Transaction, 'date'>)[],
): string {
  if (debt.borrowDate) return debt.borrowDate.slice(0, 10)
  const principal = findDebtPrincipalTx(debt, transactions)
  return (principal?.date ?? debt.startDate).slice(0, 10)
}

/** Bugünkü yükümlülük — kapanmamış 'owe' borçların kalan toplamı (TRY). */
export function calcDebtBurden(debts: Debt[]): number {
  let minor = 0
  for (const d of debts) {
    if (d.direction !== 'owe') continue
    minor += toMinor(debtRemainingNow(d))
  }
  return toMajor(minor)
}

/** Verilen tarihlerdeki (ARTAN sıralı olmalı) yükümlülük serisi — grafiklerin
 *  gün gün / snapshot bazlı geriye yürüyüşü için tek geçişte hesaplanır.
 *  `transactions` çağıranın kapsamıdır (grafikler posted işlemleri geçirir). */
export function buildDebtBurdenSeries(
  debts: Debt[],
  transactions: Transaction[],
  dates: string[],
): number[] {
  const outMinor = new Array<number>(dates.length).fill(0)
  const owe = debts.filter(d => d.direction === 'owe')
  if (owe.length === 0 || dates.length === 0) return outMinor

  // Borç başına ödemeler, tarihe göre AZALAN — geriye yürüyüşle aynı sıra.
  const oweIds = new Set(owe.map(d => d.id))
  const paysByDebt = new Map<string, { date: string; amount: number }[]>()
  for (const t of transactions) {
    if (!t.debtId || !oweIds.has(t.debtId)) continue
    const entry = { date: t.date.slice(0, 10), amount: baseAmount(t) }
    const list = paysByDebt.get(t.debtId)
    if (list) list.push(entry); else paysByDebt.set(t.debtId, [entry])
  }
  for (const list of paysByDebt.values()) list.sort((a, b) => (a.date < b.date ? 1 : -1))

  for (const d of owe) {
    const pays       = paysByDebt.get(d.id) ?? []
    const totalMinor = toMinor(d.totalAmount)
    const start      = debtBirthDate(d, transactions)
    let remMinor     = toMinor(debtRemainingNow(d))
    let p = 0
    for (let i = dates.length - 1; i >= 0; i--) {
      const day = dates[i]
      // O günden SONRA yapılmış ödemeleri geri ekle (borç o gün daha yüksekti)
      while (p < pays.length && pays[p].date > day) { remMinor += toMinor(pays[p].amount); p++ }
      // Borç o tarihte henüz doğmamışsa (para hesaba girmemişse) hiç sayılmaz
      if (start <= day) outMinor[i] += Math.min(totalMinor, Math.max(0, remMinor))
    }
  }
  return outMinor.map(toMajor)
}

/** Tek bir tarihteki yükümlülük (trend karşılaştırmaları için). */
export function calcDebtBurdenAsOf(
  debts: Debt[],
  transactions: Transaction[],
  asOf: string,
): number {
  return buildDebtBurdenSeries(debts, transactions, [asOf])[0]
}

export function calcCategorySpend(
  transactions: Transaction[],
  categoryId: string,
  from: string,
  to: string,
): number {
  const matching = expandByCategory(transactions).filter(tx =>
    tx.type === 'expense' &&
    tx.categoryId === categoryId &&
    isInRange(tx.date, from, to),
  )
  return sumBy(matching, baseAmount)
}

// Group transactions by date for list display
export function groupByDate(
  transactions: Transaction[],
): Map<string, Transaction[]> {
  const map = new Map<string, Transaction[]>()
  for (const tx of transactions) {
    const key = tx.date.slice(0, 10)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(tx)
  }
  return map
}
