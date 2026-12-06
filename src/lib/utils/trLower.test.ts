import { describe, it, expect } from 'vitest'
import { trLower } from './trLower'
import { isInRange } from './date'

describe('trLower', () => {
  it("toLocaleLowerCase('tr-TR') ile aynı sonucu verir", () => {
    for (const s of ['İŞLEM', 'ISPARTA', 'Iğdır İzmir', 'MIGROS TİCARET', 'ÇĞÖŞÜ çğıöşü', 'abc 123', '', 'Ünal ILIK İNCİ'])
      expect(trLower(s)).toBe(s.toLocaleLowerCase('tr-TR'))
  })
})

describe('isInRange hızlı yol', () => {
  it('uçlar dahil, ters aralık ve tam ISO tarih', () => {
    expect(isInRange('2026-07-01', '2026-07-01', '2026-07-31')).toBe(true)
    expect(isInRange('2026-07-31', '2026-07-01', '2026-07-31')).toBe(true)
    expect(isInRange('2026-08-01', '2026-07-01', '2026-07-31')).toBe(false)
    expect(isInRange('2026-06-30', '2026-07-01', '2026-07-31')).toBe(false)
    expect(isInRange('2026-07-15', '2026-07-31', '2026-07-01')).toBe(true)
    expect(isInRange('2026-07-31T15:00:00', '2026-07-01', '2026-07-31')).toBe(true)
  })
})
