// ─── Shared ────────────────────────────────────────────────────────────────

export type CurrencyCode = 'TRY' | 'USD' | 'EUR' | 'GBP'

export type PeriodType = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'all'

// ─── Workspace (Çalışma Alanı) ──────────────────────────────────────────────
// Aynı kullanıcıya bağlı, birbirini etkilemeyen birden fazla bütçe/hesap alanı.
// Kendisi bir workspaceId TAŞIMAZ — diğer tüm entity'lerin bölümleme eksenidir.
// Legacy entity'ler (bu özellikten önce oluşturulmuş) workspaceId'siz kalır ve
// istemci tarafında isDefault=true olan çalışma alanına ait sayılır.

export interface Workspace {
  id: string
  name: string
  isDefault: boolean
  createdAt: string         // ISO 8601
  deleted_at?: string | null // Tombstone (C3)
}

// ─── Account ───────────────────────────────────────────────────────────────

export type AccountType =
  | 'cash'
  | 'checking'
  | 'savings'
  | 'credit_card'
  | 'investment'
  | 'loan'

export interface Account {
  id: string
  name: string
  type: AccountType
  currency: CurrencyCode
  balance: number           // Computed at runtime: initialBalance + sum(transactions). Never persisted directly.
  initialBalance: number    // User-set starting balance stored in DB. Code never mutates this.
  color: string             // Hex, e.g. "#1A5CA3"
  icon?: string             // Emoji
  isArchived: boolean
  createdAt: string         // ISO 8601
  deleted_at?: string | null // Tombstone (C3): ISO 8601 when soft-deleted, else null/undefined
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır

  // Credit card fields
  creditLimit?: number
  statementDay?: number     // 1–28: billing cycle close day
  dueDay?: number           // Payment due day after statement
  minPayPct?: number        // Minimum payment % (default: 3)
  /** Kesimden son ödemeye gün (0023; bankalarda 10). null = banka kuralı / girilen son ödeme gününden. */
  dueGapDays?: number | null
  /** Son ödeme tatile denk gelirse (0023): 'due' yalnız son ödeme kayar, 'both' kesim de kayar; null = banka kuralı */
  holidayRule?: 'due' | 'both' | null

  // Vadeli mevduat (type 'savings') — bkz. lib/utils/deposit.ts. Yalnız koşul
  // girildiğinde yazılır (0018 migration'ı öncesi hesapları etkilemesin).
  depositRate?: number | null    // yıllık brüt faiz %
  depositStart?: string | null   // vade başlangıcı (yyyy-MM-dd)
  depositEnd?: string | null     // vade sonu (yyyy-MM-dd)
  depositTaxPct?: number | null  // stopaj %

  /** Mutabakat damgaları (en yenisi başta, bkz. lib/utils/account-reconcile.ts).
   *  Her damga "şu tarih itibarıyla bakiye şuydu ve bankayla tuttu" demektir;
   *  fark analizinde aramanın başlangıç noktasıdır. */
  reconciliations?: ReconcileStamp[]
}

/** Tek bir mutabakat kaydı. Bakiye hesabın kendi para biriminde ve uygulamanın
 *  işaret kuralındadır (kredi kartı borcu negatif). */
export interface ReconcileStamp {
  /** Damganın atıldığı an (ISO 8601, saat dahil) */
  at: string
  /** Mutabakatın geçerli olduğu tarih (yyyy-MM-dd) */
  through: string
  /** O tarihte mutabık kalınan gerçek bakiye */
  balance: number
  /** Gerçek − uygulama farkı. 0 ise kayıt yalnız "kontrol ettim, tutuyor"dur. */
  diff: number
}

// ─── Person ────────────────────────────────────────────────────────────────

export type PersonRole = 'family_member' | 'recipient'

export interface Person {
  id: string
  name: string
  role: PersonRole
  url?: string
  createdAt: string
  isArchived?: boolean       // Archive (soft-hide): linked transactions keep resolving the name
  deleted_at?: string | null // Tombstone (C3) — legacy hard-remove path; new deletes archive instead
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── Transaction ───────────────────────────────────────────────────────────

export type TransactionType = 'expense' | 'income' | 'transfer'

// Tek bir işlemin birden fazla kategoriye bölünmüş payı. Tutarlar işlemin
// KENDİ para birimindedir (amount ile aynı) ve toplamları amount'a TAM eşit
// olmak zorundadır — doğrulama lib/utils/categorySplits.ts'te.
/** Supabase Storage "receipts" kovasındaki dosya (yol: <user_id>/<tx_id>-<rastgele>.<uzantı>). */
export interface Receipt {
  path: string
  name: string   // özgün dosya adı
  type: string   // MIME
  size: number   // bayt (yüklenen, küçültülmüş hal)
}

export interface CategorySplit {
  categoryId: string
  amount: number
}

export interface Transaction {
  id: string
  type: TransactionType
  amount: number            // In `currency`; direction from type (negative for refunds)
  amountTry?: number        // Base-currency (TRY) snapshot at write time (S2/S3). Aggregators sum THIS.
  currency: CurrencyCode
  date: string              // ISO 8601 date: "2026-06-21"
  accountId: string
  toAccountId?: string      // Transfer target
  categoryId?: string
  // Çoklu kategori: 2+ eleman varsa işlem bölünmüştür ve `categoryId` EN BÜYÜK
  // paya sahip kategoriyi taşır (liste/arama/eski raporlar bozulmadan çalışsın
  // diye). Tek kategorili işlemlerde bu alan hiç yazılmaz. Kategori bazlı
  // toplamlar payları görmek için expandByCategory()'den geçmelidir.
  categorySplits?: CategorySplit[]
  icon?: string             // Override icon when no category (e.g. investment linked txs)
  description: string
  notes?: string
  tags?: string[]
  merchant?: string         // Normalized merchant name

  // Optional people tags (null = explicitly cleared when editing)
  familyMemberId?: string | null
  recipientId?: string | null

  // Installment
  isInstallment: boolean
  installTotal?: number     // Total installment count
  installIndex?: number     // Current position (1-based)
  installGroupId?: string   // Groups all installments of one purchase

  debtId?: string           // Links to a tracked Debt
  // Borç ANAPARASI satırının borcuna ID bağı ("… borç girişi"/"… verilen borç").
  // debtId'den AYRI tutulur bilerek: debtId'li satır her akışta bir ÖDEME sayılır
  // (silinince revertPayment çalışır), anapara ise ödeme değildir. Bu alan yalnız
  // "bu satır şu borcun anaparasıdır" der — borç alım tarihi geriye dönük
  // düzenlenince satırın tarihi bu bağdan bulunup taşınır. Alan eklenmeden önce
  // yazılmış satırlarda yoktur; açıklama eşleşmesi fallback olarak korunur
  // (bkz. lib/utils/debt-links.ts — 0006'daki P&L bağıyla aynı desen).
  debtPrincipalId?: string

  // Fiş / fatura eki (0019) — dosya Storage'da, burada yalnız yolu. Bkz. lib/receipts.ts
  receipt?: Receipt | null
  refundOfId?: string       // Set on refund entries → the original transaction they offset (S4)
  systemKind?: 'reconciliation' // First-class marker for system ghost entries (S7); see reconciliation.ts

  // Onay kapısı (bildirim merkezi): null/undefined = legacy satır, tarihi gelince
  // otomatik post olur (mevcut veriler böyle kalır). 'pending' = tarihi gelse bile
  // bakiyeye girmez, bildirim merkezinde onay bekler. 'approved' = onaylandı,
  // normal post kuralı işler. Supabase sütunları: "approvalStatus" / "approvedAt".
  approvalStatus?: 'pending' | 'approved' | null
  approvedAt?: string | null
  createdAt: string
  updatedAt: string
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır

  // Çalışma alanları arası transfer: kaynak alanda 'expense', hedef alanda
  // 'income' olarak iki bağımsız satır, ortak workspaceTransferId ile
  // eşleştirilir. peerWorkspaceId karşı bacağın hangi alanda olduğunu taşır
  // (UI rozeti/gösterimi için — okuma yolunu değiştirmez).
  workspaceTransferId?: string
  peerWorkspaceId?: string
}

// ─── Category ──────────────────────────────────────────────────────────────

export type CategoryScope = 'expense' | 'income'

export interface Category {
  id: string
  name: string
  icon: string              // Emoji: "🛒", "🚗", "🏠"
  color: string             // Hex
  scope: CategoryScope
  parentId?: string         // Supports up to 3 levels deep
  isSystem: boolean         // Cannot be deleted
  isArchived?: boolean      // Soft-deleted; hidden from pickers but kept for historical data
  sortOrder: number
  // Otomatik kategori kuralı: işlem açıklaması bu kelimelerden birini içerirse
  // kategori kendiliğinden seçilir (lib/auto-category). Küçük harf, tekil.
  // Supabase sütunu 0014'te eklenir; hiç kural girilmemiş satırda alan YOKTUR.
  matchKeywords?: string[] | null
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── Budget ────────────────────────────────────────────────────────────────

// 'total': çalışma alanının TEK "toplam aylık harcama limiti" satırı — kategori
// bütçesi değildir (categoryId = TOTAL_BUDGET_CATEGORY sabiti). Kategori bütçesi
// yüzeyleri hep period === 'monthly' süzdüğü için bu satır onlara karışmaz.
// Ayrıntı: lib/utils/calculations.ts → isTotalBudget.
export type BudgetPeriod = 'monthly' | 'quarterly' | 'yearly' | 'total'
export type BudgetStatus = 'ok' | 'warning' | 'exceeded'

export interface Budget {
  id: string
  categoryId: string
  amount: number            // Planned spending limit
  period: BudgetPeriod
  year?: number             // Legacy; ignored — budgets now apply to all months
  month?: number            // Legacy; ignored — budgets now apply to all months
  rollover: boolean         // Carry unused budget forward
  alertThreshold: number    // Warn at X% (default: 80)
  categoryName?: string     // display-name snapshot; shown as "<name> (arşiv)" when the live category is gone
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

export interface BudgetWithSpent extends Budget {
  spent: number
  carryover: number         // Önceki aydan devreden artan (rollover kapalıysa 0)
  limit: number             // Bu ayın geçerli limiti: amount + carryover
  remaining: number
  percentUsed: number
  status: BudgetStatus
  category?: Category
}

// ─── Debt ──────────────────────────────────────────────────────────────────

export type DebtType =
  | 'personal'
  | 'bank_loan'
  | 'credit_card_debt'
  | 'installment'

export type DebtDirection = 'owe' | 'owed'

export interface Debt {
  id: string
  name: string              // "Araba Kredisi", "Ahmet'e Borç"
  type: DebtType
  direction: DebtDirection  // 'owe' = I owe; 'owed' = owed to me
  totalAmount: number
  paidAmount: number        // Running total of payments
  interestRate?: number     // Annual % (e.g., 3.5)
  startDate: string         // First installment date (vade yoksa plan buradan başlar)
  // Borcun ALINDIĞI/VERİLDİĞİ tarih — paranın gerçekten el değiştirdiği gün.
  // startDate'ten AYRIDIR: kredide ilk taksit genelde para girişinden ~1 ay
  // sonradır. Anapara işleminin tarihi budur (bkz. debts/page.tsx). Alan
  // eklenmeden önceki kayıtlarda yoktur → o borçlarda anapara satırının kendi
  // tarihi tek gerçektir.
  borrowDate?: string
  dueDate?: string          // Hatırlatma (gecikme rozeti) — ödeme planını kaydırmaz
  monthlyPayment?: number
  totalInstallments?: number
  paidInstallments?: number
  counterparty?: string     // "Garanti BBVA", "Ahmet Yılmaz"
  accountId?: string        // Account payments are drawn from
  notes?: string
  isSettled: boolean
  createdAt: string
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

export interface DebtWithRemaining extends Debt {
  remainingAmount: number
  progressPercent: number
}

// ─── UI Store ──────────────────────────────────────────────────────────────

export type ModalType =
  | 'add-transaction'
  | 'edit-transaction'
  | 'add-recurring'
  | 'edit-recurring'
  | 'refund-transaction'
  | 'reconcile-balance'
  | 'reconcile-review'
  | 'add-account'
  | 'edit-account'
  | 'add-budget'
  | 'edit-budget'
  | 'add-debt'
  | 'edit-debt'
  | 'add-category'
  | null

export interface ModalPayload {
  id?: string
  type?: TransactionType
  accountId?: string
  /** Set when editing a projected (not yet generated) recurring occurrence —
   *  the synthetic Transaction from projectPlannedTransactions(). Its `id` is
   *  the deterministic recur:<templateId>:<date> id, so saving materializes
   *  THIS occurrence only (template + other occurrences are untouched). */
  plannedTx?: Transaction
  /** Yeni işlem formunu önceden doldurur (ör. kart farkı ekranında ekstrede
   *  olup sistemde olmayan satır). Tutar işaretli: eksi gider = iade. */
  prefill?: {
    type: 'expense' | 'income' | 'transfer'
    amount: number
    description: string
    date: string
    toAccountId?: string
  }
}

export interface MonthYear {
  month: number   // 1–12
  year: number
}

// ─── Filters ───────────────────────────────────────────────────────────────

export interface TransactionFilters {
  accountIds?: string[]
  categoryIds?: string[]
  types?: TransactionType[]
  dateFrom?: string
  dateTo?: string
  search?: string
  familyMemberIds?: string[]
  recipientIds?: string[]
}

// ─── Investment ────────────────────────────────────────────────────────────

export type StaticInvestmentAsset =
  | 'GOLD_GRAM'
  | 'GOLD_QUARTER'
  | 'GOLD_HALF'
  | 'GOLD_FULL'
  | 'GOLD_OZ'
  | 'GOLD_BRACELET' // 22 ayar bilezik — gram bazlı, fiyatı has altından değil 22 ayar bilezik kotasyonundan gelir
  | 'USD'
  | 'EUR'
  | 'GBP'

// TEFAS yatırım fonu — asset alanında 'TEFAS:AFA' gibi kod gömülü saklanır,
// böylece holdings hesabı fon bazında ayrışır ve DB şeması değişmez.
export type TefasAsset = `TEFAS:${string}`

// Borsa İstanbul hissesi / kripto — 'BIST:THYAO', 'CRYPTO:BTC' (bkz. lib/market.ts)
export type MarketAsset = `BIST:${string}` | `CRYPTO:${string}`

export type InvestmentAsset = StaticInvestmentAsset | TefasAsset | MarketAsset

export interface InvestmentTransaction {
  id: string
  type: 'buy' | 'sell'
  asset: InvestmentAsset
  quantity: number        // amount of asset units
  pricePerUnit: number    // TRY per unit at transaction time
  sourceAccountId?: string  // buy: account to debit from (optional)
  targetAccountId?: string  // sell: account to credit to (optional)
  linkedTransactionId?: string // id of the linked transaction in transactions table
  pnlLinkedTransactionId?: string // sell: id of the linked "Satış Kârı/Zararı" P&L transaction
  taxLinkedTransactionId?: string // sell: id of the linked "… Satış Stopajı" tax expense transaction (TEFAS)
  date: string            // ISO 8601 date
  note?: string
  createdAt: string
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

export interface PriceData {
  usdTry: number       // 1 USD = X TRY
  eurTry: number       // 1 EUR = X TRY
  gbpTry: number       // 1 GBP = X TRY
  // Altın fiyatları Türkiye kuyum piyasası ALIŞ kotasyonlarıdır (Kapalıçarşı);
  // kaynak erişilemezse uluslararası spottan / gram altından türetilir
  goldGramTry: number     // 1 gram altın = X TRY
  goldQuarterTry?: number // çeyrek altın (TRY/adet)
  goldHalfTry?: number    // yarım altın (TRY/adet)
  goldFullTry?: number    // tam altın (TRY/adet)
  bilezikGramTry?: number // 1 gram 22 ayar bilezik = X TRY
  // Previous day close — optional (absent if yesterday fetch failed)
  prevUsdTry?: number
  prevEurTry?: number
  prevGbpTry?: number
  prevGoldGramTry?: number
  prevGoldQuarterTry?: number
  prevGoldHalfTry?: number
  prevGoldFullTry?: number
  prevBilezikGramTry?: number
  updatedAt: number    // Date.now()
}

// Günlük TEFAS fon fiyatı — /api/prices/tefas yanıtı, store'da kod bazında tutulur
export interface TefasFundPrice {
  code: string        // fon kodu, örn. 'AFA'
  name: string        // fon unvanı
  price: number       // birim pay değeri (TRY)
  prevPrice?: number  // bir önceki işlem günü kapanışı
  date: string        // fiyatın ait olduğu gün (ISO)
  /** 'trade': kaynak ve bulut cevap vermedi, son alım/satım fiyatından
   *  türetildi (bkz. lib/fund-price-fallback). Saklanmaz, ekranda belirtilir. */
  source?: 'trade'
}

export interface InvestmentHolding {
  asset: InvestmentAsset
  quantity: number
  avgCostPerUnit: number
  totalCost: number
  currentPrice: number
  currentValue: number
  pnl: number
  pnlPercent: number
}

// ─── Recurring Transaction ─────────────────────────────────────────────────

export type RecurringFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface RecurringAmountChange {
  from: string   // 'YYYY-MM' — bu aydan itibaren
  amount: number
  note?: string
}

export interface RecurringTransaction {
  id: string
  name: string              // Human label: "Kira", "Netflix", "Maaş"
  type: TransactionType
  amount: number            // Başlangıç tutarı; sonraki aylar amountChanges'tan (lib/utils/recurring-amount.ts)
  /** "Bu aydan itibaren şu tutar" adımları (from: 'YYYY-MM'), ay sırasıyla */
  amountChanges?: RecurringAmountChange[] | null
  currency: CurrencyCode
  accountId: string
  toAccountId?: string      // Transfer target
  categoryId?: string
  description: string       // Description copied to generated transaction
  notes?: string
  frequency: RecurringFrequency
  dayOfMonth?: number       // Bilgi amaçlı (başlangıç günü) — takvim startDate'in gününden yürür, bkz. recurrence.ts
  monthOfYear?: number      // 1–12, meaningful for yearly
  startDate: string         // ISO date — first occurrence
  endDate?: string          // Optional end date
  nextDueDate: string       // Date of the next generation
  lastGeneratedDate?: string
  isActive: boolean
  familyMemberId?: string
  recipientId?: string
  createdAt: string
  deleted_at?: string | null // Tombstone (C3)
  workspaceId?: string      // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── Ödeme Takibi (kredi kartı + borç aylık ödemeleri) ─────────────────────
// Takip hedefi bir kredi kartı HESABI ya da bir borçtur. Hedef başına plan ve
// ay başına kayıt İSTEĞE BAĞLIDIR: hiçbiri yoksa değerler hedefin kendi
// alanlarından türetilir (kartın dueDay'i, borcun monthlyPayment/accountId'si).
// Kullanıcı bir şeyi değiştirmedikçe hiçbir satır yazılmaz. Mantık:
// src/lib/payments/schedule.ts.

export type PaymentTargetKind = 'card' | 'debt'

/** Hedef başına varsayılanlar. id = deterministicUuid(`payplan:<kind>:<targetId>`)
 *  — iki cihaz aynı hedefe ayrı plan açamaz. */
export interface PaymentPlan {
  id: string
  targetKind: PaymentTargetKind
  targetId: string              // credit_card Account.id ya da Debt.id
  amount?: number | null        // aylık varsayılan tutar (hedefin para biriminde); null = türet
  fromAccountId?: string | null // varsayılan ödeme hesabı; null = türet
  dayOfMonth?: number | null    // 1–31, kısa aylarda ay sonuna sıkıştırılır; null = türet
  startMonth?: string | null    // 'YYYY-MM' — bu aydan önce gecikme uyarısı üretilmez
  isActive: boolean             // false = takipten çıkarıldı
  notes?: string | null
  createdAt: string
  updatedAt: string
  deleted_at?: string | null    // Tombstone (C3)
  workspaceId?: string          // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

export type PaymentStatus = 'paid' | 'skipped'

/** Tek bir ayın düzenlemesi / ödeme kaydı. id =
 *  deterministicUuid(`payocc:<kind>:<targetId>:<YYYY-MM>`). null alan = o ay için
 *  plandaki değer geçerli. Ödendi işaretlenince tutar ve tarih DONDURULUR —
 *  plan sonradan değişse de geçmiş ay yeniden yazılmaz. */
export interface PaymentOccurrence {
  id: string
  targetKind: PaymentTargetKind
  targetId: string
  month: string                 // 'YYYY-MM'
  amount?: number | null
  fromAccountId?: string | null
  dueDate?: string | null       // ISO tarih
  /** Kredi kartı: bu ödemenin ekstresinin kesim tarihi (Kart Takvimi, 0022);
   *  null = kartın varsayılan kesim gününden hesaplanır (lib/payments/card-cycles) */
  statementDate?: string | null
  status?: PaymentStatus | null // null = bekliyor
  paidAmount?: number | null
  paidDate?: string | null
  transactionId?: string | null // ödeme işleminin id'si (varsa)
  note?: string | null
  createdAt: string
  updatedAt: string
  deleted_at?: string | null    // Tombstone (C3)
  workspaceId?: string          // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── Birikim Hedefi ─────────────────────────────────────────────────────────
// "Aralık'a kadar tatil için 50.000 ₺". İlerleme iki kaynaktan birinden gelir:
//   • accountId verilmişse o HESABIN bakiyesi (TRY'ye çevrilmiş) — birikim
//     ayrı bir hesapta tutuluyorsa elle güncelleme gerekmez;
//   • yoksa savedAmount — kullanıcının "para ekle/çıkar" ile tuttuğu tutar.
// Hedef tutarı TRY'dir. Mantık: src/lib/utils/goals.ts. Supabase: 0015.

export interface SavingsGoal {
  id: string
  name: string
  targetAmount: number          // TRY
  targetDate?: string | null    // ISO tarih — verilmezse süresiz hedef
  accountId?: string | null     // bağlı hesap: ilerleme = bakiyesi
  savedAmount?: number | null   // elle takip (hesap bağlı değilken)
  color: string                 // Hex
  notes?: string | null
  createdAt: string
  updatedAt: string
  deleted_at?: string | null    // Tombstone (C3)
  workspaceId?: string          // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── Seyahat ────────────────────────────────────────────────────────────────
// Adı ve tarihleri olan bir dönem; o günlerdeki harcamalar kendiliğinden ona
// sayılır (bağ türetilir, işlemlere yazılmaz). Mantık: src/lib/trips/index.ts.
// Supabase: 0044.

export interface Trip {
  id: string
  name: string
  startDate: string             // ISO tarih, dahil
  endDate: string               // ISO tarih, dahil
  /** Kuralın dışında elle eklenen / çıkarılan harcamalar: taksitli alışverişte
   *  installGroupId, değilse işlemin id'si */
  includedIds?: string[] | null
  excludedIds?: string[] | null
  createdAt: string
  updatedAt: string
  deleted_at?: string | null    // Tombstone (C3)
  workspaceId?: string          // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── İşlem Kuralı ───────────────────────────────────────────────────────────
// Kullanıcı tanımlı otomatik sınıflandırma: "açıklama X içeriyorsa / X ile
// başlıyorsa / X'e eşitse (+ isteğe bağlı hesap, tür ve tutar aralığı) →
// kategori ata, etiket ekle, alıcı ata". Kurallar `sortOrder`a göre sıralıdır,
// İLK eşleşen kazanır ve kategori anahtar kelimesi / alıcı geçmişi önerisinden
// ÖNCE gelir. Eşleştirme: src/lib/utils/transaction-rules.ts. Supabase: 0025.

export type RuleMatchKind = 'contains' | 'startsWith' | 'equals'

export interface TransactionRule {
  id: string
  /** Aranan metin (kullanıcının yazdığı gibi saklanır; eşleştirme Türkçe
   *  duyarlı ve büyük-küçük harf duyarsız — bkz. foldText) */
  pattern: string
  matchKind: RuleMatchKind
  /** Yalnız bu hesabın işlemleri (yoksa tüm hesaplar) */
  accountId?: string | null
  /** Yalnız bu türdeki işlemler (yoksa gider ve gelir) */
  txType?: 'expense' | 'income' | null
  /** Tutar aralığı — işlemin kendi para birimindeki MUTLAK tutar, uçlar dahil */
  minAmount?: number | null
  maxAmount?: number | null
  // ── Eylemler (en az biri) ──
  categoryId?: string | null
  tags?: string[] | null
  recipientId?: string | null
  /** Küçük önce gelir */
  sortOrder: number
  isActive: boolean
  createdAt: string
  updatedAt: string
  deleted_at?: string | null    // Tombstone (C3)
  workspaceId?: string          // Çalışma alanı bölümlemesi; yoksa varsayılan alana ait sayılır
}

// ─── İşlem Değişiklik Geçmişi (audit log) ───────────────────────────────────
// `updatedAt` bir kaydın NE ZAMAN düzenlendiğini söylüyordu, NEYİN değiştiğini
// söylemiyordu. Her işlem yazması bir geçmiş satırı bırakır: zaman, eylem,
// hangi yoldan ve alan alan eski→yeni. Satırlar sync engine'in 5 yerel yazma
// primitive'inde, ana yazmayla AYNI IndexedDB işleminde üretilir (diff mantığı
// src/lib/sync/history.ts) ve aynı outbox'tan buluta gider. APPEND-ONLY.
// Supabase: 0029. Okuma TALEP ÜZERİNE: src/store/transaction-history.store.ts.

export type TxHistoryAction = 'create' | 'update' | 'delete' | 'restore'

export type TxHistorySource =
  | 'form' | 'import' | 'refund' | 'batch' | 'recurring' | 'approval' | 'undo' | 'app'

export interface TransactionHistoryEntry {
  id: string
  /** Geçmişi tutulan işlemin id'si (işlem silinse de geçmiş satırı kalır) */
  txId: string
  /** Değişikliğin anı — ISO zaman damgası */
  at: string
  action: TxHistoryAction
  source?: TxHistorySource | null
  /** alan adı → [eski, yeni]; değerler JSON-güvenli */
  changes?: Record<string, [unknown, unknown]> | null
  /** Kısa cihaz etiketi ("Chrome · macOS"); tam user-agent YAZILMAZ */
  device?: string | null
  createdAt?: string
  updatedAt?: string
  workspaceId?: string | null
  deleted_at?: string | null    // Tombstone (C3)
}

// ─── İşlem kaydı (activity log) — tüm tabloların denetim satırı ──────────────

/** Uygulamadaki HER kayıt değişikliğinin zaman damgalı satırı (Ayarlar →
 *  İşlem Kaydı). Sync engine'in yerel yazma primitive'leri ana yazmayla AYNI
 *  IndexedDB işleminde üretir (bkz. src/lib/sync/activity.ts). Geri alma için
 *  değişen alanların TAM eski/yeni değerleri tutulur. */
export interface ActivityLogEntry {
  id: string
  /** Değişikliğin anı — ISO zaman damgası */
  at: string
  /** Değişen kaydın tablosu (SyncTable adı: 'accounts', 'transactions'…) */
  entity: string
  entityId: string
  /** Kaydın o anki okunur adı (hesap adı, işlem açıklaması…) */
  label?: string | null
  action: TxHistoryAction
  source?: TxHistorySource | null
  /** alan adı → [eski, yeni]; TAM değerler (çok uzunsa kırpılır, bkz. partial) */
  changes?: Record<string, [unknown, unknown]> | null
  /** Aynı yazma çağrısında doğan satırların ortak kimliği (toplu işlemler) */
  batchId?: string | null
  /** Yazmadan sonra kaydın `updatedAt` damgası — geri almada "sonra değişti mi?" */
  rowUpdatedAt?: string | null
  /** Bir değer sınırı aştığı için kırpıldı → bu satır geri alınamaz */
  partial?: boolean | null
  /** Bu satır bir geri almanın sonucuysa, geri alınan toplu işlemin batchId'si */
  undoOf?: string | null
  /** Kısa cihaz etiketi ("Chrome · macOS") */
  device?: string | null
  createdAt?: string
  updatedAt?: string
  workspaceId?: string | null
  deleted_at?: string | null
}

// ─── Sync outbox (C1 — durable offline writes) ──────────────────────────────

/** A pending mutation awaiting push to Supabase. One entry per (table, entity):
 *  the id is `${table}:${entityId}`, so re-mutating a row COALESCES onto the
 *  same entry holding the latest full snapshot. The snapshot is the DB-ready
 *  row (computed fields + user_id stripped); the flusher upserts it and adds the
 *  current user_id. Entries are removed only on a successful server ACK. */
export interface OutboxEntry {
  id: string                          // `${table}:${entityId}`
  table: string                       // Supabase table name
  entityId: string                    // the row's id
  snapshot: Record<string, unknown>   // DB-ready row to upsert (no user_id)
  attempts: number                    // failed push count (for backoff)
  lastError?: string | null
  enqueuedAt: string                  // first-enqueue time — stable FK ordering
  updatedAt: string
}

// ─── Default categories ────────────────────────────────────────────────────

// _parentName: resolved to parentId during initDefaults — stripped before DB insert
export type DefaultCategoryDef = Omit<Category, 'id'> & { _parentName?: string }

// Renk düzeni: her üst kategori anlamına göre BENZERSİZ bir renk alır, alt
// kategoriler üst kategorinin renk ailesinden birer ton. initDefaults Faz 3
// sistem kategorilerinin rengini her açılışta buradan eşitler; bu listede
// OLMAYAN kategorilerin renkleri lib/category-recolor'da.
export const DEFAULT_CATEGORIES: DefaultCategoryDef[] = [
  // ── Gider: üst kategoriler ────────────────────────────────────────────────
  { name: 'Yemek',             icon: 'tools-kitchen-2',  color: '#F97316', scope: 'expense', isSystem: true, sortOrder:  1 },
  { name: 'Market',            icon: 'shopping-cart',    color: '#22C55E', scope: 'expense', isSystem: true, sortOrder:  2 },
  { name: 'Kahve ve Cafe',     icon: 'coffee',           color: '#713F12', scope: 'expense', isSystem: true, sortOrder:  3 },
  { name: 'Ulaşım',            icon: 'car',              color: '#3B82F6', scope: 'expense', isSystem: true, sortOrder:  4 },
  { name: 'Ev',                icon: 'home',             color: '#F59E0B', scope: 'expense', isSystem: true, sortOrder:  5 },
  { name: 'Alışveriş',         icon: 'shopping-bag',     color: '#EC4899', scope: 'expense', isSystem: true, sortOrder:  6 },
  { name: 'Faturalar',         icon: 'receipt',          color: '#14B8A6', scope: 'expense', isSystem: true, sortOrder:  7 },
  { name: 'Abonelikler',       icon: 'refresh',          color: '#8B5CF6', scope: 'expense', isSystem: true, sortOrder:  8 },
  { name: 'Eğlence',           icon: 'movie',            color: '#D946EF', scope: 'expense', isSystem: true, sortOrder: 25 },
  { name: 'Sağlık',            icon: 'building-hospital',color: '#EF4444', scope: 'expense', isSystem: true, sortOrder:  9 },
  { name: 'Sigorta',           icon: 'shield',           color: '#06B6D4', scope: 'expense', isSystem: true, sortOrder: 10 },
  { name: 'Yatırım',           icon: 'trending-up',      color: '#10B981', scope: 'expense', isSystem: true, sortOrder: 11 },
  { name: 'Vergi',             icon: 'scale',            color: '#7F1D1D', scope: 'expense', isSystem: true, sortOrder: 12 },
  { name: 'Banka Giderleri',   icon: 'building-bank',    color: '#1E3A8A', scope: 'expense', isSystem: true, sortOrder: 13 },
  { name: 'Çeşitli Hizmetler', icon: 'tool',             color: '#6B8F80', scope: 'expense', isSystem: true, sortOrder: 16 },
  { name: 'Tütün',             icon: 'smoking',          color: '#44403C', scope: 'expense', isSystem: true, sortOrder: 17 },
  { name: 'Kişisel Bakım',     icon: 'sparkles',         color: '#F43F5E', scope: 'expense', isSystem: true, sortOrder: 19 },
  { name: 'Diğer Gider',       icon: 'package',          color: '#6B7280', scope: 'expense', isSystem: true, sortOrder: 24 },

  // Aşağıdaki hiyerarşi var olan çalışma alanlarına lib/category-restructure
  // ile bir kez uygulanır — buradaki bir değişiklik oraya da yansıtılmalı.

  // ── Gider: Ulaşım alt kategorileri ───────────────────────────────────────
  { name: 'Şarj',              icon: 'bolt',             color: '#0E7490', scope: 'expense', isSystem: true, sortOrder: 14, _parentName: 'Ulaşım' },
  { name: 'Araç Yıkama',       icon: 'droplet',          color: '#0EA5E9', scope: 'expense', isSystem: true, sortOrder: 20, _parentName: 'Ulaşım' },
  { name: 'HGS',               icon: 'road',             color: '#0369A1', scope: 'expense', isSystem: true, sortOrder: 41, _parentName: 'Ulaşım' },
  { name: 'Otopark',           icon: 'parking',          color: '#64748B', scope: 'expense', isSystem: true, sortOrder: 42, _parentName: 'Ulaşım' },
  { name: 'Taksi',             icon: 'car',              color: '#4338CA', scope: 'expense', isSystem: true, sortOrder: 43, _parentName: 'Ulaşım' },
  { name: 'Otomobil Bakım',    icon: 'tool',             color: '#164E63', scope: 'expense', isSystem: true, sortOrder: 44, _parentName: 'Ulaşım' },
  { name: 'Yakıt',             icon: 'gas-station',      color: '#1D4ED8', scope: 'expense', isSystem: true, sortOrder: 45, _parentName: 'Ulaşım' },

  // ── Gider: Ev alt kategorileri ────────────────────────────────────────────
  { name: 'Mobilya',           icon: 'sofa',             color: '#7C2D12', scope: 'expense', isSystem: true, sortOrder: 51, _parentName: 'Ev' },
  { name: 'Tadilat',           icon: 'hammer',           color: '#78716C', scope: 'expense', isSystem: true, sortOrder: 52, _parentName: 'Ev' },
  { name: 'Kira',              icon: 'key',              color: '#B45309', scope: 'expense', isSystem: true, sortOrder: 53, _parentName: 'Ev' },
  { name: 'Mutfak',            icon: 'tools-kitchen-2',  color: '#A16207', scope: 'expense', isSystem: true, sortOrder: 54, _parentName: 'Ev' },
  { name: 'Elektronik',        icon: 'device-tv',        color: '#374151', scope: 'expense', isSystem: true, sortOrder: 55, _parentName: 'Ev' },
  { name: 'Temizlik',          icon: 'spray',            color: '#EAB308', scope: 'expense', isSystem: true, sortOrder: 56, _parentName: 'Ev' },

  // ── Gider: Alışveriş alt kategorileri ────────────────────────────────────
  { name: 'Teknoloji',         icon: 'device-laptop',    color: '#7E22CE', scope: 'expense', isSystem: true, sortOrder: 61, _parentName: 'Alışveriş' },
  { name: 'Giyim',             icon: 'hanger',           color: '#BE185D', scope: 'expense', isSystem: true, sortOrder: 62, _parentName: 'Alışveriş' },
  { name: 'Duty Free',         icon: 'plane',            color: '#831843', scope: 'expense', isSystem: true, sortOrder: 18, _parentName: 'Alışveriş' },
  { name: 'Kırtasiye',         icon: 'pencil',           color: '#B91C1C', scope: 'expense', isSystem: true, sortOrder: 22, _parentName: 'Alışveriş' },

  // ── Gider: diğer alt kategoriler ──────────────────────────────────────────
  { name: 'Legal',             icon: 'scale',            color: '#374151', scope: 'expense', isSystem: true, sortOrder: 15, _parentName: 'Çeşitli Hizmetler' },
  { name: 'Alkol',             icon: 'beer',             color: '#A21CAF', scope: 'expense', isSystem: true, sortOrder: 21, _parentName: 'Eğlence' },
  { name: 'Yazılım',           icon: 'device-desktop',   color: '#6D28D9', scope: 'expense', isSystem: true, sortOrder: 23, _parentName: 'Abonelikler' },

  // ── Gider: Faturalar alt kategorileri ─────────────────────────────────────
  // "Mobil Hat" Telefon ile aynı işi gördüğü için kaldırıldı (var olanlar
  // lib/category-restructure'da Telefon'a birleştirilir).
  { name: 'Aidat',             icon: 'building',         color: '#14532D', scope: 'expense', isSystem: true, sortOrder: 71, _parentName: 'Faturalar' },
  { name: 'Doğalgaz',          icon: 'flame',            color: '#365314', scope: 'expense', isSystem: true, sortOrder: 72, _parentName: 'Faturalar' },
  { name: 'Su',              icon: 'droplet',          color: '#0F766E', scope: 'expense', isSystem: true, sortOrder: 74, _parentName: 'Faturalar' },
  { name: 'Elektrik',          icon: 'bolt',             color: '#4D7C0F', scope: 'expense', isSystem: true, sortOrder: 75, _parentName: 'Faturalar' },
  { name: 'İnternet',          icon: 'wifi',             color: '#047857', scope: 'expense', isSystem: true, sortOrder: 76, _parentName: 'Faturalar' },
  { name: 'Telefon',           icon: 'phone-call',       color: '#15803D', scope: 'expense', isSystem: true, sortOrder: 77, _parentName: 'Faturalar' },

  // ── Gelir kategorileri ────────────────────────────────────────────────────
  { name: 'Maaş',              icon: 'briefcase',        color: '#10B981', scope: 'income',  isSystem: true, sortOrder: 100 },
  { name: 'Cashback',          icon: 'arrow-up-right',   color: '#22C55E', scope: 'income',  isSystem: true, sortOrder: 101 },
  { name: 'Yatırım Geliri',    icon: 'trending-up',      color: '#047857', scope: 'income',  isSystem: true, sortOrder: 102 },
  { name: 'Kira Geliri',       icon: 'home',             color: '#14B8A6', scope: 'income',  isSystem: true, sortOrder: 103 },
  { name: 'Diğer Gelir',       icon: 'gift',             color: '#6B8F80', scope: 'income',  isSystem: true, sortOrder: 104 },
]
