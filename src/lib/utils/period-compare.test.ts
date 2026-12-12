import { describe, it, expect } from 'vitest'
import { clipToElapsed, comparisonRange, pctChange } from './period-compare'

describe('comparisonRange', () => {
  it('önceki dönem: tam aylar → önceki tam aylar', () => {
    expect(comparisonRange({ from: '2026-09-01', to: '2026-09-30' }, 'previous')).toEqual({ from: '2026-08-01', to: '2026-08-31' })
    expect(comparisonRange({ from: '2026-03-01', to: '2026-03-31' }, 'previous')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(comparisonRange({ from: '2026-07-01', to: '2026-09-30' }, 'previous')).toEqual({ from: '2026-04-01', to: '2026-06-30' })
    expect(comparisonRange({ from: '2026-01-01', to: '2026-12-31' }, 'previous')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  })

  it('önceki dönem: diğer aralıklarda aynı uzunlukta önceki günler', () => {
    expect(comparisonRange({ from: '2026-09-05', to: '2026-09-30' }, 'previous')).toEqual({ from: '2026-08-10', to: '2026-09-04' })
    expect(comparisonRange({ from: '2026-09-21', to: '2026-09-27' }, 'previous')).toEqual({ from: '2026-09-14', to: '2026-09-20' })
  })

  it('geçen yıl: aynı tarihlerin bir yıl öncesi; 29 Şubat → 28 Şubat', () => {
    expect(comparisonRange({ from: '2026-09-01', to: '2026-09-30' }, 'year')).toEqual({ from: '2025-09-01', to: '2025-09-30' })
    expect(comparisonRange({ from: '2028-02-01', to: '2028-02-29' }, 'year')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })
})

describe('süren dönem: kıyas aralığı geçen süreye kırpılır', () => {
  it('Bu Ay (10 Ara) → 1–10 Kas; tam Kasım değil', () => {
    expect(comparisonRange({ from: '2026-12-01', to: '2026-12-31' }, 'previous', '2026-12-10'))
      .toEqual({ from: '2026-11-01', to: '2026-11-10' })
  })

  it('geçen yılın aynı dönemi de aynı güne kadar', () => {
    expect(comparisonRange({ from: '2026-12-01', to: '2026-12-31' }, 'year', '2026-12-10'))
      .toEqual({ from: '2025-12-01', to: '2025-12-10' })
    expect(comparisonRange({ from: '2026-01-01', to: '2026-12-31' }, 'previous', '2026-12-10'))
      .toEqual({ from: '2025-01-01', to: '2025-12-10' })
  })

  it('kısa önceki ayda ay sonuna kırpılır (Aylık Özet ile aynı)', () => {
    expect(comparisonRange({ from: '2026-03-01', to: '2026-03-31' }, 'previous', '2026-03-30'))
      .toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('3 ay ve hafta: aynı noktaya kadar', () => {
    expect(comparisonRange({ from: '2026-10-01', to: '2026-12-31' }, 'previous', '2026-12-10'))
      .toEqual({ from: '2026-07-01', to: '2026-09-10' })
    // Pazartesi 7 Ara – Pazar 13 Ara, bugün Perşembe → önceki Pzt–Per
    expect(clipToElapsed({ from: '2026-12-07', to: '2026-12-13' }, { from: '2026-11-30', to: '2026-12-06' }, '2026-12-10'))
      .toEqual({ from: '2026-11-30', to: '2026-12-03' })
  })

  it('biten, son günündeki ya da başlamamış aralıkta kırpma yok', () => {
    const nov = { from: '2026-11-01', to: '2026-11-30' }
    expect(comparisonRange(nov, 'previous', '2026-12-10')).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(comparisonRange({ from: '2026-12-01', to: '2026-12-31' }, 'previous', '2026-12-31')).toEqual(nov)
    expect(comparisonRange({ from: '2027-01-01', to: '2027-01-31' }, 'previous', '2026-12-10'))
      .toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('ayın ilk günü: önceki dönemin ilk günü', () => {
    expect(comparisonRange({ from: '2026-12-01', to: '2026-12-31' }, 'previous', '2026-12-01'))
      .toEqual({ from: '2026-11-01', to: '2026-11-01' })
  })
})

describe('pctChange', () => {
  it('yüzde değişim; önceki sıfırsa yeni (null) ya da 0', () => {
    expect(pctChange(150, 100)).toBe(50)
    expect(pctChange(50, 100)).toBe(-50)
    expect(pctChange(10, 0)).toBeNull()
    expect(pctChange(0, 0)).toBe(0)
  })
})
