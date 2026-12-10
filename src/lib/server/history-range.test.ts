import { describe, it, expect } from 'vitest'
import { clampHistoryFrom } from './history-range'

const NOW = new Date('2026-12-10T12:00:00Z')

describe('clampHistoryFrom (#12)', () => {
  it('2000 öncesi ve geçersiz tarih reddedilir', () => {
    expect(clampHistoryFrom('0001-01-01', NOW)).toBeNull()
    expect(clampHistoryFrom('1999-12-31', NOW)).toBeNull()
    expect(clampHistoryFrom('2026-02-30', NOW)).toBeNull()
    expect(clampHistoryFrom('abc', NOW)).toBeNull()
  })
  it('4000 günden eskisi döngüden önce kırpılır', () => {
    expect(clampHistoryFrom('2000-01-01', NOW)).toBe('2015-12-28')
  })
  it('yakın tarih aynen kalır', () => {
    expect(clampHistoryFrom('2026-11-01', NOW)).toBe('2026-11-01')
  })
})
