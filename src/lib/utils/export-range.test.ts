import { describe, it, expect } from 'vitest'
import { exportRange, inExportRange, monthsWithData, exportRangeSlug } from './export-range'

const NOW = new Date(2026, 11, 18) // 18 Aralık 2026

describe('exportRange', () => {
  it('Tümü sınırsızdır', () => {
    expect(exportRange('all', null, NOW)).toBeNull()
  })
  it('hazır aralıklar ay/yıl sınırlarına oturur', () => {
    expect(exportRange('this-month', null, NOW)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(exportRange('last-month', null, NOW)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(exportRange('last-3', null, NOW)).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(exportRange('this-year', null, NOW)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(exportRange('last-year', null, NOW)).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  })
  it('Ocak ayında "Geçen ay" önceki yılın Aralığıdır', () => {
    expect(exportRange('last-month', null, new Date(2027, 0, 5))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })
  it('özel aralık ayların ilk ve son gününü kapsar; ters seçim düzelir', () => {
    expect(exportRange('custom', { from: '2026-02', to: '2026-04' }, NOW)).toEqual({ from: '2026-02-01', to: '2026-04-30' })
    expect(exportRange('custom', { from: '2026-04', to: '2026-02' }, NOW)).toEqual({ from: '2026-02-01', to: '2026-04-30' })
    expect(exportRange('custom', { from: '2024-02', to: '2024-02' }, NOW)).toEqual({ from: '2024-02-01', to: '2024-02-29' })
  })
  it('özel aralık eksikse sınır yok', () => {
    expect(exportRange('custom', null, NOW)).toBeNull()
    expect(exportRange('custom', { from: '', to: '2026-02' }, NOW)).toBeNull()
  })
})

describe('inExportRange', () => {
  const r = { from: '2026-11-01', to: '2026-11-30' }
  it('iki uç dahil', () => {
    expect(inExportRange('2026-11-01', r)).toBe(true)
    expect(inExportRange('2026-11-30', r)).toBe(true)
    expect(inExportRange('2026-10-31', r)).toBe(false)
    expect(inExportRange('2026-12-01', r)).toBe(false)
  })
  it('saatli eski tarih de günüyle karşılaştırılır', () => {
    expect(inExportRange('2026-11-30T15:00', r)).toBe(true)
  })
  it('aralık yoksa hepsi geçer', () => {
    expect(inExportRange('1999-01-01', null)).toBe(true)
  })
})

describe('monthsWithData', () => {
  it('tekil aylar, yeniden eskiye, Türkçe adla', () => {
    expect(monthsWithData(['2026-03-05', '2026-12-01', '2026-03-20', 'bozuk'])).toEqual([
      { value: '2026-12', label: 'Aralık 2026' },
      { value: '2026-03', label: 'Mart 2026' },
    ])
  })
})

describe('exportRangeSlug', () => {
  it('dosya adı eki', () => {
    expect(exportRangeSlug(null)).toBe('')
    expect(exportRangeSlug({ from: '2026-11-01', to: '2026-11-30' })).toBe('-2026-11-01_2026-11-30')
  })
})
