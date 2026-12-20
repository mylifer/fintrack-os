import { describe, it, expect } from 'vitest'
import type { Category, Transaction } from '@/types'
import { suggestBudget } from './budget-suggest'

let n = 0
const tx = (o: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, type: 'expense', amount: 0, currency: 'TRY', date: '2026-11-10', categoryId: 'market',
  accountId: 'a', description: '', isInstallment: false, createdAt: '', updatedAt: '', ...o,
  amountTry: o.amountTry ?? o.amount ?? 0,
})
const dec = { month: 12, year: 2026 }
const cats = [
  { id: 'market', name: 'Market' },
  { id: 'firin', name: 'Fırın', parentId: 'market' },
  { id: 'kira', name: 'Kira' },
] as Category[]

describe('suggestBudget', () => {
  it('son 3 tam ayın ortalaması; bu ay ve başka kategori sayılmaz; 100e yukarı yuvarlanır', () => {
    const s = suggestBudget(['market'], [
      tx({ date: '2026-09-05', amount: 4000 }),
      tx({ date: '2026-10-05', amount: 5000 }),
      tx({ date: '2026-11-05', amount: 5500 }),
      tx({ date: '2026-11-06', amount: 300, categoryId: 'firin' }),   // alt kategori dahil
      tx({ date: '2026-12-05', amount: 9000 }),                       // bu ay — sayılmaz
      tx({ date: '2026-10-05', amount: 20000, categoryId: 'kira' }),  // başka kategori
    ], cats, dec)
    expect(s?.average).toBe(4933.33)
    expect(s?.amount).toBe(5000)
    expect(s?.months.map(m => m.spent)).toEqual([4000, 5000, 5800])
  })

  it('defterin ilk ayından önceki aylar ortalamaya girmez; küçük tutar 50ye yuvarlanır', () => {
    const s = suggestBudget(['market'], [tx({ date: '2026-11-03', amount: 612 })], cats, dec)
    expect(s?.months).toHaveLength(1)
    expect(s?.amount).toBe(650)
  })

  it('harcama yoksa ya da kategori seçilmemişse öneri yok', () => {
    expect(suggestBudget(['kira'], [tx({ date: '2026-11-03', amount: 612 })], cats, dec)).toBeNull()
    expect(suggestBudget([], [tx({ amount: 5 })], cats, dec)).toBeNull()
    expect(suggestBudget(['market'], [tx({ date: '2026-12-03', amount: 612 })], cats, dec)).toBeNull()
  })
})
