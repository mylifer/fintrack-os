import type { InvestmentAsset, InvestmentTransaction, TefasFundPrice } from '@/types'
import { isTefasAsset, tefasCode } from './tefas'
import { isMarketAsset, marketSymbol } from './market'

/* ── Fiyatı hiç bilinmeyen fon/hisse için son çare ───────────────────────────
   TEFAS (ya da hisse kaynağı) cevap vermiyor, cihazda ve bulutta da son fiyat
   yoksa varlık 0 TL / "fiyat bekleniyor" görünüyordu (12 Ara 2026, Takasbank
   bakımı). Bu durumda son alım/satım işleminin birim fiyatı kullanılır ve
   `source: 'trade'` ile işaretlenir: saklanmaz (last-prices, bulut), gerçek
   fiyat gelince ezilir, ekranda "son işlem fiyatı" diye belirtilir. */

/** fundPrices'taki anahtar: TEFAS fonu → kod, hisse/kripto → tam varlık. Diğerleri null. */
export function priceKeyOf(asset: InvestmentAsset): string | null {
  if (isTefasAsset(asset)) return tefasCode(asset)
  if (isMarketAsset(asset)) return asset
  return null
}

/** Verilen varlıklar için son işlemin fiyatından türetilmiş fiyatlar. */
export function tradePriceFallback(
  transactions: readonly InvestmentTransaction[],
  assets: readonly InvestmentAsset[],
): Record<string, TefasFundPrice> {
  const want = new Set(assets)
  const last = new Map<InvestmentAsset, InvestmentTransaction>()
  for (const tx of transactions) {
    if (!want.has(tx.asset) || !(tx.pricePerUnit > 0) || tx.deleted_at) continue
    const cur = last.get(tx.asset)
    if (!cur || tx.date.localeCompare(cur.date) > 0
      || (tx.date === cur.date && tx.createdAt.localeCompare(cur.createdAt) > 0)) last.set(tx.asset, tx)
  }
  const out: Record<string, TefasFundPrice> = {}
  for (const [asset, tx] of last) {
    const key = priceKeyOf(asset)
    if (!key) continue
    const label = isTefasAsset(asset) ? key : marketSymbol(asset)
    out[key] = { code: label, name: label, price: tx.pricePerUnit, date: tx.date.slice(0, 10), source: 'trade' }
  }
  return out
}

const fmtDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
}

/** "ZBJ güncel fiyatı alınamadı; son işlem fiyatı (8 Eki) kullanılıyor" — yoksa null. */
export function tradeFallbackNote(prices: readonly TefasFundPrice[]): string | null {
  const list = prices.filter(p => p.source === 'trade').sort((a, b) => a.code.localeCompare(b.code))
  if (!list.length) return null
  if (list.length === 1) {
    return `${list[0].code} güncel fiyatı alınamadı; son işlem fiyatı (${fmtDay(list[0].date)}) kullanılıyor`
  }
  const names = list.length > 3 ? `${list.length} varlığın` : list.map(p => p.code).join(', ')
  return `${names} güncel fiyatı alınamadı; son işlem fiyatları kullanılıyor`
}
