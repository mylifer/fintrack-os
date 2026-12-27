import { describe, expect, it } from 'vitest'
import type { RecurringTransaction, Transaction, Trip } from '@/types'
import { defaultTripDates, setTripMember, tripStatus, tripSummary } from '.'

/* Ana senaryolar ortak sette (ortak-kurallar.test.ts, "trips"); burada kenar durumlar. */

const tx = (id: string, date: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id, type: 'expense', amount, currency: 'TRY', date, accountId: 'a', description: id, isInstallment: false, createdAt: '', updatedAt: '', ...over,
} as Transaction)
const trip = (over: Partial<Trip> = {}): Trip => ({
  id: 't', name: 'Tatil', startDate: '2026-08-03', endDate: '2026-08-05', createdAt: '', updatedAt: '', ...over,
})
const input = (transactions: Transaction[], recurring: RecurringTransaction[] = []) => ({ transactions, recurring, asOf: '2026-08-20' })

describe('seyahat', () => {
  it('ilk ve son gün dahildir', () => {
    const s = tripSummary(trip(), input([tx('bir', '2026-08-03', 10), tx('iki', '2026-08-05', 20), tx('once', '2026-08-02', 5), tx('sonra', '2026-08-06', 5)]))
    expect(s.items.map(t => t.id)).toEqual(['iki', 'bir'])
    expect([s.total, s.daily, s.days]).toEqual([30, 10, 3])
  })

  it('durum: yarın başlayan yaklaşıyor, bugün biten sürüyor', () => {
    expect(tripStatus(trip(), '2026-08-02')).toBe('upcoming')
    expect(tripStatus(trip(), '2026-08-05')).toBe('active')
    expect(tripStatus(trip(), '2026-08-06')).toBe('past')
  })

  it('çıkarılıp geri eklenen harcama listelerde iz bırakmaz', () => {
    const t = tx('kahve', '2026-08-04', 90), i = input([t])
    const out = setTripMember(trip(), t, false, i)
    expect(out).toEqual({ includedIds: [], excludedIds: ['kahve'] })
    expect(tripSummary(trip(out), i).items).toEqual([])
    expect(setTripMember(trip(out), t, true, i)).toEqual({ includedIds: [], excludedIds: [] })
  })

  it('aynı yere iki ay gidilmişse seyahat harcaması düzenli sayılmaz', () => {
    const s = tripSummary(trip(), input([tx('b1', '2026-07-04', 300, { description: 'Benzin' }), tx('b2', '2026-08-04', 310, { description: 'Benzin' })]))
    expect(s.items.map(t => t.id)).toEqual(['b2'])
  })

  it('varsayılan tarihler geçerli bir aralıktır', () => {
    const d = defaultTripDates('2026-12-30')
    expect(d.startDate <= d.endDate).toBe(true)
  })
})
