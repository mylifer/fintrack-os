import { describe, it, expect } from 'vitest'
import { exceedsQty } from './sell-limit'

/* Denetim #7 — kesirli adette "Tümünü sat" kaydedilemiyordu: 0,7 + 0,1 alım
   elde 0,7999999999999999 bırakır, düğme 0,8 yazar, `0,8 > 0,79…` kaydı kapatırdı. */
describe('exceedsQty — ondalık gürültüye toleranslı sınır', () => {
  const cases: number[][] = [[0.7, 0.1], [0.1, 0.2], [12.3456, 0.0011], [100.25, 33.33, 0.01]]
  for (const qs of cases) {
    it(`${qs.join(' + ')} alımında "Tümünü sat" kaydedilebilir`, () => {
      const held = qs.reduce((s, q) => s + q, 0)
      // BuySellModal "Tümünü sat" düğmesinin yazdığı değer
      const filled = held % 1 === 0 ? String(held) : held.toFixed(8).replace(/\.?0+$/, '')
      expect(exceedsQty(parseFloat(filled), held)).toBe(false)
    })
  }

  it('gerçek aşım yine yakalanır', () => {
    expect(exceedsQty(0.81, 0.8)).toBe(true)
    expect(exceedsQty(10.000001, 10)).toBe(true)
    expect(exceedsQty(1_000_001, 1_000_000)).toBe(true)
  })
})
