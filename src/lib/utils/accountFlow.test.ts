import { describe, expect, it } from 'vitest'
import { accountFlowMinor } from './accountFlow'
import type { Transaction } from '@/types'

const tx = (p: Partial<Transaction>) => ({ id: 'x', type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-01', accountId: 'A', description: '', ...p }) as Transaction

describe('accountFlowMinor — ekstre düzeninde Çıkan / Giren', () => {
  it('gider çıkan, iade (negatif gider) giren', () => {
    expect(accountFlowMinor(tx({ amount: 245.5 }), 'A')).toBe(-24550)
    expect(accountFlowMinor(tx({ amount: -99.9 }), 'A')).toBe(9990)
  })
  it('gelir giren', () => {
    expect(accountFlowMinor(tx({ type: 'income', amount: 8500 }), 'A')).toBe(850000)
  })
  it('transfer: kaynak hesapta çıkan, hedef hesapta giren', () => {
    const t = tx({ type: 'transfer', amount: 3000, accountId: 'A', toAccountId: 'B' })
    expect(accountFlowMinor(t, 'A')).toBe(-300000)
    expect(accountFlowMinor(t, 'B')).toBe(300000)
  })
})
