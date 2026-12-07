import { describe, expect, it } from 'vitest'
import { amountAt, amountSteps, nextChangeAfter, next12Months, normalizeChanges, withCurrentAmount } from './recurring-amount'
import { projectPlannedTransactions } from './planned'
import type { RecurringTransaction } from '@/types'

const kira: RecurringTransaction = {
  id: 'r1', name: 'Ev kirası', type: 'expense', amount: 20000, currency: 'TRY', accountId: 'a1',
  description: 'Kira', frequency: 'monthly', startDate: '2025-01-01', nextDueDate: '2027-01-01',
  isActive: true, createdAt: '2025-01-01',
  amountChanges: [{ from: '2027-03', amount: 32500, note: 'kira artışı' }, { from: '2026-03', amount: 25000 }],
}

describe('amountAt', () => {
  it('ayın tutarı: son geçerli adım, yoksa başlangıç tutarı', () => {
    expect(amountAt(kira, '2025-06-01')).toBe(20000)
    expect(amountAt(kira, '2026-02-28')).toBe(20000)
    expect(amountAt(kira, '2026-03-01')).toBe(25000)
    expect(amountAt(kira, '2027-02-01')).toBe(25000)
    expect(amountAt(kira, '2027-03-01')).toBe(32500)
    expect(amountAt(kira, '2030-01')).toBe(32500)
    expect(amountAt({ amount: 99.99 }, '2027-01-01')).toBe(99.99)
  })

  it('sıralar, aynı ayı tekilleştirir, bozuk adımları atar, kuruşa yuvarlar', () => {
    expect(normalizeChanges([
      { from: '2027-05', amount: 10 }, { from: '2027-01', amount: 5.005 }, { from: '2027-05', amount: 12 },
      { from: 'bozuk', amount: 1 }, { from: '2027-02', amount: Number.NaN },
    ])).toEqual([{ from: '2027-01', amount: 5.01 }, { from: '2027-05', amount: 12 }])
  })
})

describe('amountSteps / nextChangeAfter', () => {
  it('geçmiş, şu an ve gelecek adımlar; artış yüzdesi', () => {
    const steps = amountSteps(kira, '2026-12-07')
    expect(steps.map(s => [s.from, s.until, s.amount, s.status])).toEqual([
      [null, '2026-02', 20000, 'past'],
      ['2026-03', '2027-02', 25000, 'now'],
      ['2027-03', null, 32500, 'future'],
    ])
    expect(steps[1].changePct).toBe(25)
    expect(steps[2].changePct).toBe(30)
    expect(steps[2].note).toBe('kira artışı')
    expect(nextChangeAfter(kira, '2026-12-07')).toMatchObject({ from: '2027-03', amount: 32500 })
    expect(nextChangeAfter(kira, '2027-03-01')).toBeNull()
  })

  it('değişiklik yoksa tek adım: şu an', () => {
    expect(amountSteps({ amount: 50 }, '2026-12-07')).toEqual([{ from: null, until: null, amount: 50, status: 'now', changePct: null }])
  })
})

describe('withCurrentAmount', () => {
  it('şu an geçerli adım varsa o adım güncellenir', () => {
    const r = withCurrentAmount(kira, 26000, '2026-12-07')
    expect(r.amount).toBe(20000)
    expect(r.amountChanges).toEqual([{ from: '2026-03', amount: 26000 }, { from: '2027-03', amount: 32500, note: 'kira artışı' }])
  })
  it('adım henüz başlamadıysa başlangıç tutarı güncellenir', () => {
    const r = withCurrentAmount(kira, 21000, '2026-01-15')
    expect(r.amount).toBe(21000)
    expect(r.amountChanges?.[0]).toMatchObject({ from: '2026-03', amount: 25000 })
  })
})

describe('tutar takvimi tüketicileri', () => {
  it('önümüzdeki 12 ay: 2 × 25.000 + 10 × 32.500', () => {
    const n = next12Months(kira, '2026-12-07')
    expect(n.count).toBe(12)
    expect(n.total).toBe(2 * 25000 + 10 * 32500)
    expect(n.byAmount).toEqual([{ amount: 25000, count: 2 }, { amount: 32500, count: 10 }])
  })

  it('planlanan işlemler o ayın tutarıyla oluşur', () => {
    const out = projectPlannedTransactions({
      recurring: [kira], periodType: 'all', periodEnd: '2027-12-31', todayStr: '2026-12-07', existingIds: new Set(),
    })
    expect(out.slice(0, 3).map(t => [t.date, t.amount])).toEqual([
      ['2027-01-01', 25000], ['2027-02-01', 25000], ['2027-03-01', 32500],
    ])
  })
})
