import { describe, it, expect } from 'vitest'
import { makePriceAt, seriesKeyOf, type PricePoint } from './price-history'
import type { InvestmentAsset } from '@/types'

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
