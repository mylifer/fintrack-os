import type { Account, CurrencyCode, PriceData } from '@/types'
import { rateFor } from './fx'

/* ── Net varlıkta değerlenemeyen kalemler ────────────────────────────────────
   Fiyatı ya da kuru HİÇ bilinmeyen (ne canlı ne cihazda saklı) bir kalem net
   varlığa ham sayıyla girmez: dolar hesabı 1:1 TL, fiyatı gelmeyen fon 0 TL
   sayılınca toplam ve "geçen aya göre" sahte düşüş gösteriyordu. Böyle kalemler
   toplamdan çıkar ve ekranda "… bekleniyor, toplama katılmadı" diye belirtilir. */

/** Hesabın 1 biriminin TL karşılığı: verilen fiyat setinden (geçmiş kıyasta o
 *  günün kuru), yoksa fx'in canlı / son bilinen kuru. Hiçbiri yoksa null. */
export function accountTryRate(currency: CurrencyCode, prices?: PriceData | null): number | null {
  if (currency === 'TRY') return 1
  const p = !prices ? undefined
    : currency === 'USD' ? prices.usdTry
    : currency === 'EUR' ? prices.eurTry
    : currency === 'GBP' ? prices.gbpTry
    : undefined
  if (p != null && p > 0) return p
  return rateFor(currency)
}

/** Kuru bilinmediği için net varlığa katılamayan (bakiyesi sıfır olmayan) hesapların para birimleri. */
export function unvaluedCurrencies(
  accounts: readonly Pick<Account, 'currency' | 'balance' | 'isArchived'>[],
  prices?: PriceData | null,
): CurrencyCode[] {
  const out = new Set<CurrencyCode>()
  for (const a of accounts) {
    if (a.isArchived || a.currency === 'TRY' || Math.abs(a.balance) < 0.005) continue
    if (accountTryRate(a.currency, prices) === null) out.add(a.currency)
  }
  return [...out].sort()
}

const joinTr = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ve ${items[items.length - 1]}`

/** "AFA fiyatı ve USD kuru bekleniyor" — eksik yoksa null. Varlık adları
 *  çağıranda etiketlenmiş gelir (assetLabel). */
export function valuationGapLabel(assetLabels: readonly string[], currencies: readonly string[]): string | null {
  const parts: string[] = []
  const assets = [...new Set(assetLabels)]
  if (assets.length) parts.push(assets.length > 3 ? `${assets.length} varlığın fiyatı` : `${joinTr(assets)} fiyatı`)
  if (currencies.length) parts.push(`${joinTr([...currencies])} kuru`)
  if (!parts.length) return null
  return `${parts.join(' ve ')} bekleniyor`
}
