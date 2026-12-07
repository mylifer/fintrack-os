import { describe, expect, it } from 'vitest'
import { accountDailyBalance, accountEffect } from './account-balance'
import type { Account, Transaction } from '@/types'

const acc = { id: 'a', name: 'Banka', currency: 'TRY', balance: 1300 } as unknown as Account
const tx = (o: Partial<Transaction>) => ({ id: Math.random().toString(), currency: 'TRY', description: '', tags: [], ...o }) as Transaction

describe('accountDailyBalance', () => {
  it('bugünkü bakiyeden geriye yürür; açılış günü ilk işlemden önce', () => {
    const txs = [
      tx({ type: 'income', amount: 1000, accountId: 'a', date: '2026-12-01', description: 'Maaş' }),
      tx({ type: 'expense', amount: 200, accountId: 'a', date: '2026-12-03', description: 'Market' }),
      tx({ type: 'transfer', amount: 500, accountId: 'b', toAccountId: 'a', date: '2026-12-03' }),
      tx({ type: 'expense', amount: 999, accountId: 'b', date: '2026-12-02' }),       // başka hesap
      tx({ type: 'expense', amount: 50, accountId: 'a', date: '2026-12-09' }),        // gelecek
    ]
    const days = accountDailyBalance(acc, txs, '2026-12-04')
    expect(days.map(d => [d.date, d.balance, d.delta])).toEqual([
      ['2026-11-30', 0, 0],
      ['2026-12-01', 1000, 1000],
      ['2026-12-02', 1000, 0],
      ['2026-12-03', 1300, 300],
      ['2026-12-04', 1300, 0],
    ])
    expect(days[3].items).toEqual([{ label: 'Transfer', amount: 500 }, { label: 'Market', amount: -200 }])
  })

  it('işlem yoksa boş', () => {
    expect(accountDailyBalance(acc, [], '2026-12-04')).toEqual([])
  })

  it('giden transfer bakiyeyi düşürür', () => {
    expect(accountEffect(tx({ type: 'transfer', amount: 70, accountId: 'a', toAccountId: 'b', date: '2026-12-01' }), acc)).toBe(-70)
  })
})
