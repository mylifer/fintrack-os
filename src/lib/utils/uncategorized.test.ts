import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { uncategorizedGroups } from './uncategorized'

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), type: 'expense', amount: 100, amountTry: 100, currency: 'TRY', accountId: 'a',
  description: 'x', date: '2026-11-01', createdAt: '', updatedAt: '', ...p,
} as Transaction)

const people = [{ id: 'p1', name: 'Migros' }]

describe('uncategorizedGroups', () => {
  it('alıcıya, yoksa açıklamaya göre gruplar; taksit eki ve harf farkı aynı grup', () => {
    const g = uncategorizedGroups([
      tx({ recipientId: 'p1', description: 'MIGROS KADIKOY', date: '2026-11-03' }),
      tx({ recipientId: 'p1', description: 'Migros Ataşehir', amount: 250, amountTry: 250, date: '2026-11-09' }),
      tx({ description: 'Teknosa (1/3)' }),
      tx({ description: 'TEKNOSA (2/3)' }),
      tx({ description: 'Teknosa (3/3)' }),
      tx({ description: 'Maaş', type: 'income', amount: 50000, amountTry: 50000 }),
    ], people)
    expect(g.map(x => [x.title, x.type, x.ids.length, x.total])).toEqual([
      ['Teknosa (1/3)', 'expense', 3, 300],
      ['Migros', 'expense', 2, 350],
      ['Maaş', 'income', 1, 50000],
    ])
    expect(g[1].lastDate).toBe('2026-11-09')
    expect(g[1].sample.map(s => s.description)).toEqual(['Migros Ataşehir', 'MIGROS KADIKOY'])
  })

  it('kategorili, paylı, transfer, silinmiş, mutabakat ve yatırım satırları listelenmez', () => {
    const g = uncategorizedGroups([
      tx({ categoryId: 'c' }),
      tx({ categorySplits: [{ categoryId: 'c', amount: 100 }] } as Partial<Transaction>),
      tx({ type: 'transfer', toAccountId: 'b' }),
      tx({ deleted_at: '2026-11-02' }),
      tx({ icon: '📈', description: 'Yatırım: altın alımı' }),
      tx({ tags: ['#mutabakat'], systemKind: 'reconciliation' } as Partial<Transaction>),
    ], people)
    expect(g).toEqual([])
  })
})
