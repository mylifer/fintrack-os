import { describe, it, expect } from 'vitest'
import { fxPricesAt, makePriceAt, seriesKeyOf, type PricePoint } from './price-history'
import { calcNetWorth } from './calculations'
import type { Account, InvestmentAsset, PriceData } from '@/types'

const GOLD_GRAMS = { GOLD_GRAM: 1, GOLD_QUARTER: 1.54, GOLD_FULL: 6.16 }
const asset = (a: string) => a as InvestmentAsset

const gold: PricePoint[] = [
  { date: '2026-11-01', price: 100 },
  { date: '2026-11-15', price: 120 },
  { date: '2026-11-30', price: 110 },
]

describe('seriesKeyOf', () => {
  it('altın türlerini tek seriye, fon/hisse/kriptoyu kendi anahtarına bağlar', () => {
    expect(seriesKeyOf(asset('GOLD_QUARTER'))).toBe('GOLD')
    expect(seriesKeyOf(asset('GOLD_GRAM'))).toBe('GOLD')
    expect(seriesKeyOf(asset('USD'))).toBe('USD')
    expect(seriesKeyOf(asset('TEFAS:AFA'))).toBe('TEFAS:AFA')
    expect(seriesKeyOf(asset('BIST:THYAO'))).toBe('MARKET:BIST:THYAO')
  })
})

describe('makePriceAt', () => {
  const priceAt = makePriceAt({
    goldGrams: GOLD_GRAMS,
    // Canlı gram altın serinin son günündekiyle aynı → ankraj 1
    liveOf: a => (a === 'GOLD_GRAM' ? 110 : a === 'GOLD_QUARTER' ? 110 * 1.54 : a === 'USD' ? 42 : 0),
    histories: { GOLD: gold },
  })

  it('o güne kadarki son fiyatı verir (boş günler ileri doldurulur)', () => {
    expect(priceAt(asset('GOLD_GRAM'), '2026-11-20')).toBeCloseTo(120, 6)
    expect(priceAt(asset('GOLD_GRAM'), '2026-11-30')).toBeCloseTo(110, 6)
  })

  it('serinin başından önceki günde ilk fiyatı verir', () => {
    expect(priceAt(asset('GOLD_GRAM'), '2026-01-01')).toBeCloseTo(100, 6)
  })

  it('altın türünü gram çarpanıyla ölçekler', () => {
    expect(priceAt(asset('GOLD_QUARTER'), '2026-11-15')).toBeCloseTo(120 * 1.54, 6)
  })

  it('serisi olmayan varlık canlı fiyatına düşer', () => {
    expect(priceAt(asset('USD'), '2026-11-15')).toBe(42)
  })

  it('oran ankrajı: seri bugünkü canlı fiyata oturur', () => {
    // Canlı gram altın 220 iken serinin son günü 110 → tüm seri 2 katına ölçeklenir
    const anchored = makePriceAt({
      goldGrams: GOLD_GRAMS,
      liveOf: () => 220,
      histories: { GOLD: gold },
    })
    expect(anchored(asset('GOLD_GRAM'), '2026-11-30')).toBeCloseTo(220, 6)
    expect(anchored(asset('GOLD_GRAM'), '2026-11-15')).toBeCloseTo(240, 6)
  })
})

describe('fxPricesAt', () => {
  const live: PriceData = { usdTry: 36, eurTry: 40, gbpTry: 46, goldGramTry: 3000, updatedAt: 0 }
  const priceAt = makePriceAt({
    goldGrams: {},
    liveOf: a => (a === 'USD' ? 36 : a === 'EUR' ? 40 : 0),
    histories: { USD: [{ date: '2026-10-31', price: 34 }, { date: '2026-12-05', price: 36 }] },
  })

  it('kurları o günün değeriyle değiştirir, serisi olmayan kur canlı kalır', () => {
    const p = fxPricesAt(live, priceAt, '2026-11-30')
    expect(p.usdTry).toBe(34)
    expect(p.eurTry).toBe(40)
    expect(p.gbpTry).toBe(46)       // liveOf 0 → canlı fiyat korunur
    expect(p.goldGramTry).toBe(3000)
  })

  it('geçen ayki dolar bakiyesi geçen ayın kuruyla: kur farkı kıyasa girer', () => {
    const acc = [{ id: 'a', currency: 'USD', balance: 1000, isArchived: false }] as unknown as Account[]
    const prev = calcNetWorth(acc, fxPricesAt(live, priceAt, '2026-11-30'))
    const now  = calcNetWorth(acc, live)
    expect(now - prev).toBe(2000)
  })
})
