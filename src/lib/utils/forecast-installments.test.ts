import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { installmentsInRange } from './forecast-installments'

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), type: 'expense', amount: 500, currency: 'TRY', accountId: 'card',
  description: 'Teknosa', date: '2026-12-10', isInstallment: true, installGroupId: 'g1', installTotal: 6,
  createdAt: '2026-10-01', updatedAt: '2026-10-01', ...p,
} as Transaction)

/** Teknosa 6 × 500: 10 Ekim'den başlar; 1–2 geçmişte, 3–6 Aralık–Mart. */
const teknosa = [1, 2, 3, 4, 5, 6].map(i => tx({
  installIndex: i, description: `Teknosa (${i}/6)`, date: `2026-${String(9 + i).padStart(2, '0')}-10`.replace('2026-13', '2027-01').replace('2026-14', '2027-02').replace('2026-15', '2027-03'),
}))

describe('installmentsInRange', () => {
  it('aralıktaki taksitleri alım alım toplar; geçmiş ve ufuk sonrası ayrılır', () => {
    const r = installmentsInRange(teknosa, '2026-12-05', '2027-02-05')
    expect(r.plans).toHaveLength(1)
    expect(r.plans[0]).toMatchObject({
      name: 'Teknosa', fromIndex: 3, toIndex: 4, countInRange: 2, totalInRange: 1000,
      nextDate: '2026-12-10', lastDateInRange: '2027-01-10', countAfter: 2, totalAfter: 1000, installTotal: 6,
    })
    expect(r.total).toBe(1000)
    expect(r.byMonth).toEqual([{ month: '2026-12', total: 500 }, { month: '2027-01', total: 500 }])
  })

  it('bugünün taksidi, silinen, taksitsiz ve gelir satırları dışarıda; kuruş doğru', () => {
    const rows = [
      tx({ date: '2026-12-05', installIndex: 1 }),                     // bugün: bakiyede
      tx({ date: '2026-12-20', installIndex: 2, deleted_at: 'x' }),
      tx({ date: '2026-12-20', isInstallment: false, installGroupId: undefined }),
      tx({ date: '2026-12-20', type: 'income', installGroupId: 'g2' }),
      tx({ date: '2026-12-21', installGroupId: 'g3', amount: 0.1, installIndex: 1 }),
      tx({ date: '2027-01-21', installGroupId: 'g3', amount: 0.2, installIndex: 2 }),
    ]
    const r = installmentsInRange(rows, '2026-12-05', '2027-06-05')
    expect(r.plans.map(p => p.groupId)).toEqual(['g3'])
    expect(r.total).toBe(0.3)
  })

  it('yabancı para: amountTry damgası kullanılır, büyük toplam önce gelir', () => {
    const rows = [
      tx({ installGroupId: 'usd', currency: 'USD', amount: 100, amountTry: 3500, description: 'Apple' }),
      tx({ installGroupId: 'g1', amount: 500 }),
    ]
    const r = installmentsInRange(rows, '2026-12-05', '2027-06-05')
    expect(r.plans.map(p => [p.name, p.totalInRange])).toEqual([['Apple', 3500], ['Teknosa', 500]])
  })
})
