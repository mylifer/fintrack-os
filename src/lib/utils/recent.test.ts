import { describe, it, expect } from 'vitest'
import { recentTransactions } from './recent'

const tx = (id: string, date: string, createdAt: string) => ({ id, date, createdAt })

describe('recentTransactions', () => {
  const list = [
    tx('eski', '2026-12-01', '2026-12-01T10:00:00Z'),
    tx('taksit2', '2027-01-15', '2026-12-07T09:00:00Z'),
    tx('maas', '2026-12-07', '2026-12-07T21:54:00Z'),
    tx('taksit3', '2027-02-15', '2026-12-07T09:00:01Z'),
  ]
  it('varsayılan: gelecek tarihliler atlanır, en son eklenen üstte', () => {
    expect(recentTransactions(list, 5, false, '2026-12-08').map(t => t.id)).toEqual(['maas', 'eski'])
  })
  it('açıkken gelecek tarihliler de gelir', () => {
    expect(recentTransactions(list, 3, true, '2026-12-08').map(t => t.id)).toEqual(['maas', 'taksit3', 'taksit2'])
  })
  it('bugünün işlemi gelecek sayılmaz', () => {
    expect(recentTransactions([tx('bugun', '2026-12-08T00:00', 'x')], 5, false, '2026-12-08')).toHaveLength(1)
  })
})
