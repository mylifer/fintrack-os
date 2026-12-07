import { describe, expect, it } from 'vitest'
import { inflationBetween, periodChange, toMoneyOf, toTodayMoney, tufeIndex, TUFE_FIRST, TUFE_LAST, TUFE_LAST_LABEL } from './index'
import { TUFE_MONTHLY_PCT } from './tufe-data'

describe('TÜFE verisi', () => {
  it('ay sayısı ilk ve son aya uyar (güncellemede TUFE_LAST unutulmasın)', () => {
    const [fy, fm] = TUFE_FIRST.split('-').map(Number)
    const [ly, lm] = TUFE_LAST.split('-').map(Number)
    expect(TUFE_MONTHLY_PCT.length).toBe((ly - fy) * 12 + (lm - fm) + 1)
  })

  it('zincirlenmiş endeks TCMB yıllık oranlarını verir', () => {
    // TCMB yıllık TÜFE: Kasım 2026 %30,08, Aralık 2024 %44,38, Aralık 2023 %64,77
    expect(inflationBetween('2025-11', '2026-11')!).toBeCloseTo(30.08, 0)
    expect(inflationBetween('2023-12', '2024-12')!).toBeCloseTo(44.38, 0)
    expect(inflationBetween('2022-12', '2023-12')!).toBeCloseTo(64.77, 0)
  })
})

describe('bugünün parası', () => {
  it('aynı ay → aynı tutar; açıklanmamış aylar son aya eşitlenir', () => {
    expect(toTodayMoney(1000, `${TUFE_LAST}-15`)).toBeCloseTo(1000, 6)
    expect(toTodayMoney(1000, '2099-01-01')).toBeCloseTo(1000, 6)
  })
  it('bir yıl önceki 1.000 TL bugün yıllık enflasyon kadar fazladır', () => {
    expect(toTodayMoney(1000, '2025-11-20')!).toBeCloseTo(1300.8, 0)
  })
  it('veri öncesi → null', () => {
    expect(tufeIndex('2004-12-31')).toBeNull()
    expect(toTodayMoney(5, '1999-01-01')).toBeNull()
  })
  it('iki tarih arası çeviri', () => {
    expect(toMoneyOf(100, '2025-11-01', '2026-11-30')!).toBeCloseTo(130.08, 0)
  })
  it('etiket', () => {
    expect(TUFE_LAST_LABEL).toMatch(/^[A-ZÇĞİÖŞÜ][a-zçğıöşü]+ \d{4}$/)
  })
})

describe('periodChange', () => {
  it('geçen yılın aynı ayıyla: nominal ve gerçek', () => {
    const c = periodChange(13008, 10000, { from: '2026-11-01', to: '2026-11-30' }, { from: '2025-11-01', to: '2025-11-30' })
    expect(c.nominal).toBeCloseTo(30.08, 1)
    expect(c.real!).toBeCloseTo(0, 0)
  })
  it('önceki 0 → null', () => {
    expect(periodChange(5, 0, { from: '2026-11-01', to: '2026-11-30' }, { from: '2026-10-01', to: '2026-10-31' })).toEqual({ nominal: null, real: null })
  })
  it('açıklanmamış aylar arası → gerçek yok', () => {
    const c = periodChange(13, 10, { from: '2099-02-01', to: '2099-02-28' }, { from: '2099-01-01', to: '2099-01-31' })
    expect(c.nominal).toBeCloseTo(30, 6)
    expect(c.real).toBeNull()
  })
})
