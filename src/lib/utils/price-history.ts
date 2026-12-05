import type { InvestmentAsset } from '@/types'
import { isTefasAsset, tefasCode } from '@/lib/tefas'
import { isMarketAsset } from '@/lib/market'

/* ── Geçmiş fiyat serileri: anahtar, önbellek ve tarihe göre fiyat ───────────
   Net varlık grafiği varlıkları GÜNÜN fiyatıyla değerler; kenar çubuğundaki
   "geçen aya göre" karşılaştırması da geçen ay sonundaki fiyatı ister. İkisi de
   aynı kuralı uygulamalı, yoksa aynı ekranda iki farklı "net varlık değişimi"
   çıkar — bu yüzden çözüm tek yerde.

   Kurallar:
   • Boş günler (hafta sonu, eksik veri) son bilinen fiyatla İLERİ doldurulur;
     serinin başından önceki günler ilk bilinen fiyatla GERİ doldurulur.
   • Altın türleri tek "GOLD" (gram) serisinden gram çarpanıyla türetilir.
   • Oran ankrajı: geçmiş seri (spot türevi) ile canlı kaynak (Kapalıçarşı,
     ziynet primi) farklı fiyat evrenleridir; seri bugünkü canlı fiyata
     oturacak şekilde ölçeklenir ki bugünkü değer header'daki net varlıkla
     birebir kapansın.
   • Serisi olmayan varlık canlı fiyatına düşer (eski davranış). */

export interface PricePoint { date: string; price: number }

/** Grafiğin çektiği seriler localStorage'da tutulur: tarihi fiyatlar değişmez,
 *  bayatlama riski yalnız son 1-2 gündedir ve onu oran ankrajı kapatır. */
export const HIST_CACHE_KEY = 'networth-price-history-v1'

export interface HistCacheEntry { from: string; points: PricePoint[] }

export function readHistCache(): Record<string, HistCacheEntry> {
  try {
    const parsed = JSON.parse(localStorage.getItem(HIST_CACHE_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

/** Önbellekteki serileri seri anahtarı → nokta listesi olarak verir. */
export function historiesFromCache(): Record<string, PricePoint[]> {
  const out: Record<string, PricePoint[]> = {}
  for (const [key, entry] of Object.entries(readHistCache())) {
    if (entry?.points?.length) out[key] = entry.points
  }
  return out
}

/** Bir yatırım varlığının geçmiş fiyat serisi anahtarı: TEFAS fonları kod
 *  bazında ayrı seri, tüm altın türleri tek GOLD (gram) serisinden çarpanla,
 *  dövizler kendi serisinden okunur. */
export function seriesKeyOf(asset: InvestmentAsset): string {
  if (isTefasAsset(asset)) return `TEFAS:${tefasCode(asset)}`
  if (isMarketAsset(asset)) return `MARKET:${asset}`   // MARKET:BIST:THYAO
  if (asset.startsWith('GOLD')) return 'GOLD'
  return asset // USD | EUR | GBP
}

/** Seride `date` gününde geçerli ham fiyat: o güne kadarki son nokta; seri
 *  o tarihte henüz başlamamışsa ilk nokta. Grafik bunu gün × varlık sayısı
 *  kadar çağırdığı için ikili arama. Noktalar tarih sıralı varsayılır. */
function rawPriceAt(points: readonly PricePoint[], date: string): number {
  let lo = 0, hi = points.length - 1, found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].date <= date) { found = mid; lo = mid + 1 }
    else hi = mid - 1
  }
  return points[found >= 0 ? found : 0].price
}

export interface PriceAtOptions {
  /** Altın türlerinin gram çarpanı (GOLD_QUARTER → 1,54 vb.) */
  goldGrams: Partial<Record<string, number>>
  /** Varlığın bugünkü canlı fiyatı (oran ankrajı ve seri yoksa yedek) */
  liveOf: (asset: InvestmentAsset) => number
  /** Seri anahtarı → tarih sıralı noktalar */
  histories: Record<string, readonly PricePoint[]>
}

/**
 * `(asset, 'YYYY-MM-DD') → fiyat` çözücüsü üretir. Varlık başına çarpan ve
 * ankraj bir kez hesaplanır; sonraki çağrılar yalnız seride arama yapar.
 */
export function makePriceAt({ goldGrams, liveOf, histories }: PriceAtOptions) {
  const cache = new Map<InvestmentAsset, { points: readonly PricePoint[] | null; mult: number; scale: number; live: number }>()

  const resolve = (asset: InvestmentAsset) => {
    const hit = cache.get(asset)
    if (hit) return hit
    const live = liveOf(asset)
    const mult = asset.startsWith('GOLD') ? (goldGrams[asset] ?? 1) : 1
    const points = histories[seriesKeyOf(asset)] ?? null
    const histToday = points?.length ? points[points.length - 1].price * mult : 0
    const scale = live > 0 && histToday > 0 ? live / histToday : 1
    const entry = { points: points?.length ? points : null, mult, scale, live }
    cache.set(asset, entry)
    return entry
  }

  return (asset: InvestmentAsset, date: string): number => {
    const { points, mult, scale, live } = resolve(asset)
    if (!points) return live
    return rawPriceAt(points, date) * mult * scale
  }
}

/** Kurları (USD/EUR/GBP) `date` günündeki değerle değiştirilmiş fiyat seti.
 *  "Geçen aya göre" kıyasında yabancı paralı hesapların geçen ayki bakiyesi
 *  GEÇEN AYIN kuruyla TL'ye çevrilir; aksi halde bugünkü kurla çevrilen iki
 *  bakiye arasında kur farkı hiç görünmüyordu (dolar %5 yükselse bile kıyas
 *  sıfır). Seri yoksa canlı kur kalır (makePriceAt'in yedeği). */
export function fxPricesAt<P extends { usdTry: number; eurTry: number; gbpTry: number }>(
  prices: P,
  priceAt: (asset: InvestmentAsset, date: string) => number,
  date: string,
): P {
  return {
    ...prices,
    usdTry: priceAt('USD', date) || prices.usdTry,
    eurTry: priceAt('EUR', date) || prices.eurTry,
    gbpTry: priceAt('GBP', date) || prices.gbpTry,
  }
}
