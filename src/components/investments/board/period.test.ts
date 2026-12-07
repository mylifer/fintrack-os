import { describe, it, expect } from 'vitest'
import { assetPeriodStats, lastPriceOnOrBefore, dayBefore } from './period'
import type { InvestmentTransaction } from '@/types'

const tx = (date: string, type: 'buy' | 'sell', quantity: number, pricePerUnit: number): InvestmentTransaction => ({
  id: `${date}-${type}-${quantity}`, asset: 'USD', type, quantity, pricePerUnit, date, createdAt: `${date}T10:00:00Z`,
} as InvestmentTransaction)

describe('assetPeriodStats', () => {
  it('dönem başında elde olan varlık: yalnız fiyat hareketi', () => {
    const s = assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30)], '2026-11-01', '2026-11-30', { start: 32, end: 35 })!
    expect(s.valueStart).toBe(3200)
    expect(s.valueEnd).toBe(3500)
    expect(s.pnl).toBeCloseTo(300)
    expect(s.pnlPct).toBeCloseTo(9.375)
    expect(s.costEnd).toBe(3000)
  })

  it('dönem içi alım kazanç sayılmaz', () => {
    const s = assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30), tx('2026-11-10', 'buy', 50, 34)], '2026-11-01', '2026-11-30', { start: 32, end: 35 })!
    // 150×35 − 100×32 − 50×34 = 5250 − 3200 − 1700
    expect(s.pnl).toBeCloseTo(350)
    // Modified Dietz: 10 Kasım alımı 20/30 dönem sermaye sayılır (31 Eki → 30 Kas)
    expect(s.pnlPct).toBeCloseTo((350 / (3200 + 1700 * 20 / 30)) * 100)
  })

  it('dönem içinde tamamı satılan: satış kârı sayılır, dönem sonu fiyatı gerekmez', () => {
    const s = assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30), tx('2026-11-20', 'sell', 100, 36)], '2026-11-01', '2026-11-30', { start: 32, end: undefined })!
    expect(s.qtyEnd).toBe(0)
    expect(s.pnl).toBeCloseTo(3600 - 3200)
  })

  it('dönemden sonraki işlemler sayılmaz', () => {
    const s = assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30), tx('2026-12-02', 'buy', 100, 40)], '2026-11-01', '2026-11-30', { start: 32, end: 35 })!
    expect(s.qtyEnd).toBe(100)
    expect(s.pnl).toBe(300)
  })

  it('dönemle ilgisi olmayan varlık null', () => {
    expect(assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30), tx('2026-10-20', 'sell', 100, 31)], '2026-11-01', '2026-11-30', { start: 32, end: 35 })).toBeNull()
    expect(assetPeriodStats('USD', [tx('2026-12-05', 'buy', 1, 30)], '2026-11-01', '2026-11-30', { start: 32, end: 35 })).toBeNull()
  })

  it('gereken fiyat bilinmiyorsa null', () => {
    expect(assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30)], '2026-11-01', '2026-11-30', { start: undefined, end: 35 })).toBeNull()
    expect(assetPeriodStats('USD', [tx('2026-10-05', 'buy', 100, 30)], '2026-11-01', '2026-11-30', { start: 32, end: undefined })).toBeNull()
  })
})

describe('yardımcılar', () => {
  it('lastPriceOnOrBefore ileri doldurur', () => {
    const pts = [{ date: '2026-11-01', price: 1 }, { date: '2026-11-03', price: 2 }]
    expect(lastPriceOnOrBefore(pts, '2026-10-31')).toBeUndefined()
    expect(lastPriceOnOrBefore(pts, '2026-11-02')).toBe(1)
    expect(lastPriceOnOrBefore(pts, '2026-11-03')).toBe(2)
  })
  it('dayBefore ay ve yıl sınırını geçer', () => {
    expect(dayBefore('2026-12-01')).toBe('2026-11-30')
    expect(dayBefore('2026-01-01')).toBe('2025-12-31')
  })
})
