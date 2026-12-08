import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addMonths, newMonthsAfter, parseTcmbTufe } from './tcmb'
import { TUFE_FIRST, TUFE_MONTHLY_PCT } from './tufe-data'

const html = readFileSync(join(__dirname, '__fixtures__/tcmb-tufe.html'), 'utf8')

describe('parseTcmbTufe', () => {
  it('TCMB tablosundaki ayları eskiden yeniye okur (aylık sütun)', () => {
    const months = parseTcmbTufe(html)
    expect(months).toHaveLength(14)
    expect(months[0].month).toBe('2025-10')
    expect(months.at(-1)).toEqual({ month: '2026-11', pct: 1.11 })
    expect(months.find(m => m.month === '2026-04')?.pct).toBe(4.18)
  })
  it('tanınmayan sayfada boş döner', () => {
    expect(parseTcmbTufe('<html>bakım</html>')).toEqual([])
  })
})

describe('newMonthsAfter', () => {
  const months = parseTcmbTufe(html)
  // Gömülü veri Ekim 2026'da bitseydi: Kasım eklenmeli (örnek sayfa Kasım'da
  // bitiyor; gömülü veri ileride uzasa da test sabit kalır)
  const baseLast = '2026-10'
  const base = TUFE_MONTHLY_PCT.slice(0, (2026 - 2005) * 12 + 10)
  const full = TUFE_MONTHLY_PCT.slice(0, (2026 - 2005) * 12 + 11)

  it('gömülü verinin ardındaki ayı ekler', () => {
    expect(newMonthsAfter(months, base, TUFE_FIRST, baseLast)).toEqual([{ month: '2026-11', pct: 1.11 }])
  })
  it('yeni ay yoksa boş', () => {
    expect(newMonthsAfter(months, full, TUFE_FIRST, '2026-11')).toEqual([])
  })
  it('ortak aylar tutmuyorsa (yanlış tablo) hiçbir şey eklemez', () => {
    const wrong = months.map(m => ({ ...m, pct: m.pct + 1 }))
    expect(newMonthsAfter(wrong, base, TUFE_FIRST, baseLast)).toEqual([])
  })
  it('boşluklu ya da akıl dışı ayda durur', () => {
    const gap = [...months, { month: '2027-01', pct: 1 }]
    expect(newMonthsAfter(gap, base, TUFE_FIRST, baseLast).map(m => m.month)).toEqual(['2026-11'])
    const crazy = [...months, { month: '2026-12', pct: 900 }]
    expect(newMonthsAfter(crazy, full, TUFE_FIRST, '2026-11')).toEqual([])
  })
  it('ortak ay sayısı azsa güvenmez', () => {
    expect(newMonthsAfter(months.slice(-2), base, TUFE_FIRST, baseLast)).toEqual([])
  })
})

describe('addMonths', () => {
  it('yıl geçişleri', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2027-01', -2)).toBe('2026-11')
  })
})
