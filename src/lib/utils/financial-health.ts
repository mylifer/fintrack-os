import { calcPeriodFlow, isRealizedInvestmentPnlTx } from './calculations'
import { collapseInstallments } from './installments'
import { isCardPaymentText, assignCardPayments } from '@/lib/payments/schedule'
import { monthRange, today } from './date'
import { toMinor, toMajor } from './money'
import type { Account, InvestmentAsset, InvestmentHolding, MonthYear, PriceData, Transaction } from '@/types'

/* Finansal sağlık — ana sayfadaki "Durum" kartının üç göstergesi.
   Hepsi aynı soruyu farklı açıdan sorar: "bu para ne kadar dayanır?"

   1. ÖZGÜRLÜK AYI — erişilebilir nakit ÷ aylık gider. Net varlık seni işsiz
      kaldığında beslemez; bu sayı besler.
   2. TASARRUF ORANI — (gelir − gider) ÷ gelir. Negatifse her ay anaparadan
      yiyorsun; o zaman nakdin kaç ayda biteceği de söylenir.
   3. YOĞUNLAŞMA — en büyük tek varlığın yatırılabilir servete oranı. Tek
      kalemde biriken para, o kalem çökerse bütün seriyi sıfırla çarpar.

   Rakamlar uygulamanın geri kalanıyla AYNI kuralla hesaplanır: gelir/gider
   calcPeriodFlow'dan (mutabakat, yatırım/borç anaparası ve çalışma alanları
   arası transferler hariç), taksitler satın alma ayına toplu
   (collapseInstallments) — yani Raporlar → Aylık Özet ile aynı taban.

   İKİ EK KURAL:

   1. Kendi kartına yaptığın ödeme ne gelir ne giderdir (kendi ceplerin arasında
      para yer değiştirir). Kart harcaması zaten kartın kendi satırlarında
      sayıldığından ödemeyi de saymak aynı parayı iki kez yakmaktır. Kart
      ödemeleri iki bacağıyla birlikte akıştan düşülür — kuralı
      assignCardPayments / isCardPaymentText ile paylaşırız.

   2. Gerçekleşen yatırım kâr/zararı ("… Satış Kârı" / "… Satış Zararı") buraya
      GİRMEZ. Gerçek nakit hareketidir, ama YAŞAM GİDERİ değildir: tek bir fon
      satışındaki zarar bir ayın giderini on katına çıkarıp "aylık yakım" ve
      dolayısıyla özgürlük ayını anlamsız kılar. Bu yüzden dashboard'daki "fon
      getirileri dahil" anahtarından BAĞIMSIZ olarak her zaman dışlanır. */

/** Hedef özgürlük ayı. Gelir düzenliyse 3 ay yeter; tek gelirli ya da
 *  değişken gelirli hanelerde 6 ay esas alınır — varsayılan güvenli taraf. */
export const RUNWAY_TARGET_MONTHS = 6

/** Tek bir varlığın yatırılabilir servet içindeki üst sınırı (%). */
export const MAX_SINGLE_ASSET_PCT = 10

/** Ortalamanın alındığı tam ay sayısı (içinde bulunulan ay hariç). */
export const HEALTH_MONTHS_BACK = 3

export type HealthStatus = 'ok' | 'warn' | 'bad'

export interface RunwayMetric {
  /** Nakit ÷ aylık gider. Gider 0 ise null (hesaplanamaz). */
  months: number | null
  /** Bir hafta içinde erişilebilen para: nakit, vadesiz ve vadeli hesaplar. */
  cash: number
  /** Aylık ortalama gider. */
  burn: number
  target: number
  /** Hedefe ulaşmak için gereken ek nakit; hedef aşıldıysa 0. */
  shortfall: number
  status: HealthStatus
}

export interface SavingsMetric {
  /** (gelir − gider) ÷ gelir × 100. Gelir 0 ise null. */
  rate: number | null
  /** Aylık net: + fazla, − açık. */
  net: number
  income: number
  expense: number
  /** Açık varsa nakdin kaç ayda biteceği; açık yoksa null. */
  monthsToZero: number | null
  status: HealthStatus
}

export interface ConcentrationMetric {
  /** En büyük tek varlığın payı (%). Yatırım yoksa null. */
  pct: number | null
  /** En büyük varlığın adı ("ZBJ", "Altın", "USD"); yatırım yoksa null. */
  label: string | null
  value: number
  /** Nakit + yatırımlar. */
  investable: number
  /** %10 kuralının tutar karşılığı. */
  limit: number
  status: HealthStatus
}

export interface FinancialHealth {
  runway: RunwayMetric
  savings: SavingsMetric
  concentration: ConcentrationMetric
  /** 'bad' veya 'warn' olan gösterge sayısı. */
  warnings: number
}

/* ── Erişilebilir nakit ──────────────────────────────────────────────────── */

/** Bir hafta içinde nakde çevirebileceğin para: nakit, vadesiz ve vadeli
 *  hesapların POZİTİF bakiyeleri. Kart, kredi ve yatırım hesapları hariç
 *  (kart borçtur; yatırım hesabının değeri holdings'ten gelir). Eksi bakiyeli
 *  vadesiz hesap nakit saymaz — borçtur, ama nakdi de şişirmemesi için
 *  toplamdan düşülür. */
export function liquidCash(accounts: readonly Account[], prices?: PriceData | null): number {
  let minor = 0
  for (const a of accounts) {
    if (a.isArchived) continue
    if (a.type !== 'cash' && a.type !== 'checking' && a.type !== 'savings') continue
    let balance = a.balance
    if (prices && a.currency !== 'TRY') {
      if (a.currency === 'USD') balance *= prices.usdTry
      else if (a.currency === 'EUR') balance *= prices.eurTry
      else if (a.currency === 'GBP') balance *= prices.gbpTry
    }
    minor += toMinor(balance)
  }
  return toMajor(minor)
}

/* ── Aylık gelir / gider ortalaması ──────────────────────────────────────── */

/** Kendi kartına yapılan ödeme — iki bacağıyla. assignCardPayments kartın
 *  KENDİ hesabına gelir olarak işlenen bacağı ve adı geçen kartın ödemesini
 *  bulur; hangi karta gittiği belirsiz kalan (9 kart varken "Kredi Kartı
 *  Ödemesi" diye yazılmış) gider bacağı da buraya girer: hangi kart olduğu
 *  bilinmese de kendi cebine yapılan bir transfer olduğu kesindir. */
function cardPaymentIds(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): Set<string> {
  const ids = new Set<string>()
  for (const list of assignCardPayments(accounts, transactions).values()) {
    for (const t of list) ids.add(t.id)
  }
  const cardIds = new Set(accounts.filter(a => a.type === 'credit_card').map(a => a.id))
  for (const t of transactions) {
    if (ids.has(t.id) || t.debtId) continue
    if (t.type === 'income' || cardIds.has(t.accountId)) continue
    if (isCardPaymentText(t.description) || isCardPaymentText(t.notes)) ids.add(t.id)
  }
  return ids
}

export interface MonthlyAverages {
  income: number
  expense: number
  /** Ortalamaya giren tam ay sayısı. */
  months: number
}

/** asOf'tan geriye doğru son N TAM ay (eskiden yeniye). İçinde bulunulan ay
 *  dışarıda kalır: yarım ay ortalamayı aşağı çeker ve her ayın başında "gider
 *  düştü" yanılgısı üretir. */
export function completeMonthsBefore(asOf: string, n: number): MonthYear[] {
  const year  = Number(asOf.slice(0, 4))
  const month = Number(asOf.slice(5, 7))
  const out: MonthYear[] = []
  for (let i = n; i >= 1; i--) {
    // month - i; 0 ve altı değerler önceki yıla taşar.
    const zero = month - 1 - i
    out.push({ year: year + Math.floor(zero / 12), month: ((zero % 12) + 12) % 12 + 1 })
  }
  return out
}

/** Son N tam ayın gelir/gider ortalaması. */
export function monthlyAverages(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  monthsBack: number = HEALTH_MONTHS_BACK,
  asOf: string = today(),
): MonthlyAverages {
  const months = completeMonthsBefore(asOf, monthsBack)
  if (months.length === 0) return { income: 0, expense: 0, months: 0 }

  const skip = cardPaymentIds(accounts, transactions)
  const txs = collapseInstallments(
    transactions.filter(t => !skip.has(t.id) && !isRealizedInvestmentPnlTx(t)),
  )

  let income = 0
  let expense = 0
  for (const my of months) {
    const { from, to } = monthRange(my)
    const f = calcPeriodFlow(txs, from, to)
    income  += f.income
    expense += f.expense
  }
  return {
    income:  income  / months.length,
    expense: expense / months.length,
    months:  months.length,
  }
}

/* ── Yoğunlaşma ──────────────────────────────────────────────────────────── */

/** Yoğunlaşma hesabında varlığın ekonomik kimliği. Çeyrek/yarım/tam altın ayrı
 *  satırlardır ama tek bir varlıktır: altın düşerse hepsi birlikte düşer. */
export function concentrationKey(asset: InvestmentAsset): string {
  // GOLD_GRAM / GOLD_QUARTER / GOLD_HALF / GOLD_FULL / GOLD_OZ / GOLD_BRACELET —
  // ön ekle tanınır; investment.store'u (dolayısıyla sync motorunu) içe almayız,
  // bu modül saf kalsın.
  if (asset.startsWith('GOLD_')) return 'Altın'
  if (asset.startsWith('TEFAS:')) return asset.slice('TEFAS:'.length)
  return asset
}

/* ── Birleşik hesap ──────────────────────────────────────────────────────── */

export interface HealthInput {
  cash: number
  monthlyIncome: number
  monthlyExpense: number
  holdings: readonly Pick<InvestmentHolding, 'asset' | 'currentValue'>[]
  runwayTarget?: number
  maxAssetPct?: number
}

export function computeFinancialHealth(input: HealthInput): FinancialHealth {
  const target  = input.runwayTarget ?? RUNWAY_TARGET_MONTHS
  const maxPct  = input.maxAssetPct ?? MAX_SINGLE_ASSET_PCT
  const cash    = input.cash
  const burn    = input.monthlyExpense
  const income  = input.monthlyIncome

  /* 1 — özgürlük ayı */
  const months = burn > 0 ? cash / burn : null
  const runway: RunwayMetric = {
    months,
    cash,
    burn,
    target,
    shortfall: months === null || months >= target ? 0 : toMajor(toMinor(target * burn) - toMinor(cash)),
    status:
      months === null ? 'ok'
      : months >= target ? 'ok'
      : months >= target / 2 ? 'warn'
      : 'bad',
  }

  /* 2 — tasarruf oranı */
  const net  = toMajor(toMinor(income) - toMinor(burn))
  const rate = income > 0 ? (net / income) * 100 : null
  const savings: SavingsMetric = {
    rate,
    net,
    income,
    expense: burn,
    monthsToZero: net < 0 && cash > 0 ? cash / -net : null,
    status:
      net < 0 ? 'bad'
      : rate !== null && rate < 10 ? 'warn'
      : 'ok',
  }

  /* 3 — yoğunlaşma */
  const byKey = new Map<string, number>()
  let invested = 0
  for (const h of input.holdings) {
    if (h.currentValue <= 0) continue
    const key = concentrationKey(h.asset)
    byKey.set(key, toMajor(toMinor(byKey.get(key) ?? 0) + toMinor(h.currentValue)))
    invested = toMajor(toMinor(invested) + toMinor(h.currentValue))
  }
  const investable = toMajor(toMinor(Math.max(cash, 0)) + toMinor(invested))
  let label: string | null = null
  let value = 0
  for (const [key, v] of byKey) {
    if (v > value) { label = key; value = v }
  }
  const pct = label !== null && investable > 0 ? (value / investable) * 100 : null
  const concentration: ConcentrationMetric = {
    pct,
    label,
    value,
    investable,
    limit: toMajor(toMinor(investable) * maxPct / 100),
    status:
      pct === null ? 'ok'
      : pct <= maxPct ? 'ok'
      : pct <= maxPct * 2 ? 'warn'
      : 'bad',
  }

  const warnings = [runway.status, savings.status, concentration.status]
    .filter(s => s !== 'ok').length

  return { runway, savings, concentration, warnings }
}
