import { describe, it, expect } from 'vitest'
import { recapMonthFor } from './month-recap'

const tx = (date: string, createdAt = '2026-11-15T10:00:00Z') => ({ date, createdAt, deleted_at: null })
const nov = [tx('2026-11-03'), tx('2026-11-10'), tx('2026-11-21')]

describe('recapMonthFor', () => {
  it('ayın ilk 7 günü geçen ayı verir', () => {
    expect(recapMonthFor('2026-12-05', null, nov)).toEqual({ year: 2026, month: 11 })
    expect(recapMonthFor('2026-12-07', null, nov)).toEqual({ year: 2026, month: 11 })
    expect(recapMonthFor('2026-12-08', null, nov)).toBeNull()
  })

  it('bir kez gösterilir: o ay saklandıysa çıkmaz', () => {
    expect(recapMonthFor('2026-12-05', '2026-11', nov)).toBeNull()
    expect(recapMonthFor('2026-12-05', '2026-10', nov)).toEqual({ year: 2026, month: 11 })
  })

  it('yılbaşında Aralık özeti', () => {
    const dec = [tx('2026-12-03', '2026-12-03T00:00:00Z'), tx('2026-12-10', '2026-12-10T00:00:00Z'), tx('2026-12-20', '2026-12-20T00:00:00Z')]
    expect(recapMonthFor('2027-01-02', null, dec)).toEqual({ year: 2026, month: 12 })
  })

  it('geçen ay 3 kayıttan az, silinmiş kayıtlar ya da uygulama bu ay kurulduysa yok', () => {
    expect(recapMonthFor('2026-12-05', null, nov.slice(0, 2))).toBeNull()
    expect(recapMonthFor('2026-12-05', null, [...nov.slice(0, 2), { ...tx('2026-11-25'), deleted_at: '2026-11-26' }])).toBeNull()
    const importedNow = nov.map(t => ({ ...t, createdAt: '2026-12-02T09:00:00Z' }))
    expect(recapMonthFor('2026-12-05', null, importedNow)).toBeNull()
  })
})
