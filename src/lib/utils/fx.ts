import type { CurrencyCode, PriceData, Transaction } from '@/types'
import { mulMoney } from './money'

/* ────────────────────────────────────────────────────────────────────────
   FX / base-currency normalization (S2, S3)

   The base (reporting) currency is TRY. Every transaction persists a snapshot
   `amountTry` = amount converted at the rate in effect when it was created or
   edited (see transactions.store). All analytical aggregators sum `amountTry`,
   never the raw `amount`, so a mixed-currency ledger can't add ₺ + $ as bare
   numbers, and a historical row keeps its rate even as the live rate moves.

   Live rates are pushed here from the investment store's price fetch, so this
   module has NO store imports (avoids an import cycle: stores → fx → money).
──────────────────────────────────────────────────────────────────────── */

type Rates = { usdTry: number; eurTry: number; gbpTry: number }

/* İki kaynak: `rates` bu oturumda sunucudan gelen CANLI kurlar; `cachedRates`
   cihazda saklanan SON BİLİNEN kurlar (açılışta, canlı gelene kadar; bkz.
   lib/last-prices). Okuma/çevirme ikisini de kullanır — kur gelene kadar dolar
   bakiyesini 1:1 TL saymaktansa dünkü kurla göstermek doğrudur. Kalıcı
   `amountTry` damgası (baseSnapshot) ise yalnız canlı kurla vurulur. */
let rates: Rates | null = null
let cachedRates: Rates | null = null

const pick = (p: PriceData): Rates => ({ usdTry: p.usdTry, eurTry: p.eurTry, gbpTry: p.gbpTry })

/** Publish the latest live rates (called after prices are fetched). */
export function setBaseRates(prices: PriceData | null): void {
  if (!prices) return
  rates = pick(prices)
}

/** Cihazda saklı son bilinen kurları yayınla (açılışta). Canlı kur varsa o önceliklidir. */
export function setCachedBaseRates(prices: PriceData | null): void {
  if (!prices) return
  cachedRates = pick(prices)
}

function rateIn(r: Rates | null, currency: CurrencyCode): number | null {
  if (currency === 'TRY') return 1
  if (!r) return null
  const v = currency === 'USD' ? r.usdTry
    : currency === 'EUR' ? r.eurTry
    : currency === 'GBP' ? r.gbpTry
    : null
  // 0/negatif kur (bütün kaynaklar düştüyse) "kur yok" sayılır
  return v != null && v > 0 ? v : null
}

/** TRY per 1 unit of `currency` — canlı, yoksa cihazda saklı son bilinen;
 *  ikisi de yoksa null. */
export function rateFor(currency: CurrencyCode): number | null {
  return rateIn(rates, currency) ?? rateIn(cachedRates, currency)
}

/** Yalnız bu oturumda sunucudan gelmiş canlı kur (kalıcı damga için). */
export function liveRateFor(currency: CurrencyCode): number | null {
  return rateIn(rates, currency)
}

/** Kur bilinmediği için kalıcı yazma yapılamayan durumların ortak uyarısı. */
export function missingRateMessage(currency: CurrencyCode): string {
  return `${currency} kuru henüz yüklenmedi, bu yüzden tutarı TL'ye çeviremiyoruz. İnternet bağlantını kontrol edip biraz sonra yeniden dene.`
}

/** Kalıcı tutar yazan bir yolda kur yokken fırlatılır (ham tutar 1:1 TL yazılmasın). */
export class MissingRateError extends Error {
  readonly currency: CurrencyCode
  constructor(currency: CurrencyCode) {
    super(missingRateMessage(currency))
    this.name = 'MissingRateError'
    this.currency = currency
  }
}

/** Çevirisi gerekecek her para biriminin kuru (canlı ya da son bilinen) var mı;
 *  yoksa HİÇBİR şey yazılmadan MissingRateError. TRY'nin kuru her zaman 1. */
export function assertRates(...currencies: CurrencyCode[]): void {
  for (const c of currencies) {
    if (rateFor(c) === null) throw new MissingRateError(c)
  }
}

/** Convert an amount in `currency` into base TRY. Falls back to the raw amount
 *  only when no rate is available (degraded — affects foreign amounts booked
 *  before prices load; TRY is always exact). Sign is preserved. */
export function toBaseTry(amount: number, currency: CurrencyCode): number {
  const r = rateFor(currency)
  if (r === null) return amount
  return mulMoney(amount, r)
}

/** The `amountTry` snapshot to PERSIST for a write — the converted value, or
 *  `null` when no rate is available yet.
 *
 *  Neden ayrı bir fonksiyon: toBaseTry kur yokken ham tutara düşer, bu OKUMA
 *  için kasıtlı bir degrade. Ama snapshot KALICIDIR — baseAmount() bir kez
 *  yazılmış değeri döndürür, kurlar sonradan gelse bile düzelmez. Ham fallback'i
 *  damgalamak $100'ü sonsuza dek 100₺ yapar. Bu yüzden yazma yolunun tamamı
 *  (withBase + update) kararı BURADAN alır; null gelince alan temizlenir. */
export function baseSnapshot(amount: number, currency: CurrencyCode): number | null {
  // Yalnız CANLI kur: cihazda saklı eski kur kalıcı damgaya yazılmaz (null
  // bırakılan damgayı baseAmount okurken güncel kurla çevirir).
  const r = liveRateFor(currency)
  return r === null ? null : mulMoney(amount, r)
}

/** Convert a base-TRY amount back into `currency` (cross-currency transfer legs). */
export function fromBaseTry(amountTry: number, currency: CurrencyCode): number {
  const r = rateFor(currency)
  if (r === null) return amountTry
  return mulMoney(amountTry, 1 / r)
}

/** TRY-normalized value of a transaction: the snapshot if present, else a
 *  best-effort live conversion for legacy rows without `amountTry`. */
export function baseAmount(
  tx: Pick<Transaction, 'amount' | 'currency'> & { amountTry?: number | null },
): number {
  if (tx.amountTry != null) return tx.amountTry
  return toBaseTry(tx.amount, tx.currency)
}
