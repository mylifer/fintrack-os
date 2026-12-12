import type { PriceData, TefasFundPrice } from '@/types'

/* ── Son bilinen fiyatlar (cihazda) ──────────────────────────────────────────
   Piyasa fiyatları ve kurlar yalnız bellekte tutuluyordu: her açılışta boş
   başlıyor, sunucu yanıt verene kadar (çevrimdışı PWA'da hiç) fon/hisse 0 TL,
   dolar hesabı 1:1 TL sayılıyordu. Net varlık ve "geçen aya göre" bu yüzden
   sahte düşüş gösteriyordu (denetim: yatırım #1, para #4).

   Son başarılı fiyatlar localStorage'da saklanır ve açılışta canlı fiyat
   gelene kadar kullanılır. Kalıcı kayıtlara (amountTry damgası) yazılmaz —
   bkz. fx.baseSnapshot. Çıkışta localStorage tamamen temizlenir (auth.ts). */

export const LAST_PRICES_KEY = 'fintrack:last-prices'

export interface LastPrices {
  prices: PriceData | null
  fundPrices: Record<string, TefasFundPrice>
  savedAt: number
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Saklı PriceData'nın en az kurları ve gram altını sayı mı (bozuk/eski biçim düşer). */
function validPrices(p: unknown): p is PriceData {
  if (!p || typeof p !== 'object') return false
  const o = p as Record<string, unknown>
  return isNum(o.usdTry) && isNum(o.eurTry) && isNum(o.gbpTry) && isNum(o.goldGramTry)
}

export function readLastPrices(): LastPrices | null {
  const ls = storage()
  if (!ls) return null
  try {
    const raw = ls.getItem(LAST_PRICES_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LastPrices>
    const fundPrices: Record<string, TefasFundPrice> = {}
    if (parsed.fundPrices && typeof parsed.fundPrices === 'object') {
      for (const [k, v] of Object.entries(parsed.fundPrices)) {
        if (v && isNum(v.price) && v.price > 0 && v.source !== 'trade') fundPrices[k] = v
      }
    }
    return {
      prices: validPrices(parsed.prices) ? parsed.prices : null,
      fundPrices,
      savedAt: isNum(parsed.savedAt) ? parsed.savedAt : 0,
    }
  } catch {
    return null
  }
}

/** Eldeki son fiyatları saklar. Boş alanlar eski saklı değeri silmez
 *  (fiyat isteği düştüyse son bilinen korunur). */
export function writeLastPrices(next: { prices?: PriceData | null; fundPrices?: Record<string, TefasFundPrice> }): void {
  const ls = storage()
  if (!ls) return
  try {
    const prev = readLastPrices()
    const value: LastPrices = {
      prices: next.prices ?? prev?.prices ?? null,
      fundPrices: {
        ...(prev?.fundPrices ?? {}),
        // İşlem fiyatından türetilen tahmin saklanmaz (gerçek fiyatı ezmesin)
        ...Object.fromEntries(Object.entries(next.fundPrices ?? {}).filter(([, v]) => v.source !== 'trade')),
      },
      savedAt: Date.now(),
    }
    ls.setItem(LAST_PRICES_KEY, JSON.stringify(value))
  } catch { /* kota/serileştirme hatası: önbelleksiz devam */ }
}
