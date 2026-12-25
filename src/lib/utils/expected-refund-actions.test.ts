import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Transaction } from '@/types'

const h = vi.hoisted(() => ({ transactions: [] as unknown[], updateMany: vi.fn(async () => {}) }))
vi.mock('@/store/transactions.store', () => ({ useTransactionStore: { getState: () => h } }))
import { saveExpectedRefund } from './expected-refund-actions'

const row = (id: string, o: Partial<Transaction> = {}) => ({ id, ...o }) as Transaction
beforeEach(() => { h.updateMany.mockClear() })

describe('saveExpectedRefund', () => {
  it('taksitli alımda not bütün taksitlere yazılır; farklı notlar korunur', async () => {
    const g = [row('1', { installGroupId: 'g' }), row('2', { installGroupId: 'g' }), row('3', { installGroupId: 'g', notes: 'Kargo' })]
    h.transactions = [...g, row('x')]
    await saveExpectedRefund(g[1], { since: '2026-12-22', amount: 50 })
    const line = 'İade bekleniyor: 22.12.2026 · 50,00'
    expect(h.updateMany.mock.calls).toEqual([
      [['1', '2'], { notes: line }, undefined, 'refund'],
      [['3'], { notes: `Kargo\n${line}` }, undefined, 'refund'],
    ])
  })
  it('tek alımda yalnız o satır; bırakınca satır silinir', async () => {
    const t = row('x', { notes: 'Kargo\nİade bekleniyor: 22.12.2026 · 50,00' })
    h.transactions = [t]
    await saveExpectedRefund(t, null)
    expect(h.updateMany.mock.calls).toEqual([[['x'], { notes: 'Kargo' }, undefined, 'refund']])
  })
})
