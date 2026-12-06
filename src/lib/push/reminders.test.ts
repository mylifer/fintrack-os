import { describe, expect, it } from 'vitest'
import { buildReminders, remindersFingerprint } from './reminders'
import type { PaymentRow } from '@/lib/payments/schedule'
import type { Account, RecurringTransaction, Transaction } from '@/types'

const money = (n: number) => `₺${n.toFixed(2)}`
const base = { todayStr: '2026-12-06', payments: [], recurring: [], transactions: [], accounts: [], money }

function row(over: Partial<PaymentRow>): PaymentRow {
  return {
    id: 'card:k1:2026-12', month: '2026-12', dueDate: '2026-12-10', daysLeft: 4, amount: 1000,
    remaining: 1000, state: 'open', timing: 'soon',
    target: { key: 'card:k1', kind: 'card', id: 'k1', name: 'Bonus', currency: 'TRY' },
    ...over,
  } as unknown as PaymentRow
}

describe('buildReminders', () => {
  it('ödeme için 2 gün önce, son gün ve ertesi gün hatırlatır', () => {
    const list = buildReminders({ ...base, payments: [row({})] })
    expect(list.map(r => [r.key, r.fireDate])).toEqual([
      ['payment:card:k1:2026-12:soon', '2026-12-08'],
      ['payment:card:k1:2026-12:due', '2026-12-10'],
      ['payment:card:k1:2026-12:late', '2026-12-11'],
    ])
    expect(list[1].title).toBe('Bonus ödemesinin son günü bugün')
    expect(list[1].body).toContain('₺1000.00')
  })

  it('ödenmiş ya da geçmiş günler atlanır', () => {
    expect(buildReminders({ ...base, payments: [row({ timing: 'done', remaining: 0 })] })).toEqual([])
    const late = buildReminders({ ...base, payments: [row({ dueDate: '2026-12-05', timing: 'overdue' })] })
    expect(late.map(r => r.key)).toEqual(['payment:card:k1:2026-12:late'])
    expect(late[0].fireDate).toBe('2026-12-06')
  })

  it('tekrarlayan her dönem, aralık sonuna kadar', () => {
    const r = {
      id: 'r1', name: 'Kira', type: 'expense', amount: 20000, currency: 'TRY', frequency: 'monthly',
      nextDueDate: '2026-12-15', startDate: '2026-01-15', isActive: true,
    } as unknown as RecurringTransaction
    const list = buildReminders({ ...base, recurring: [r], horizonDays: 45 })
    expect(list.map(x => x.fireDate)).toEqual(['2026-12-15', '2027-01-15'])
    expect(list[0].title).toBe('Bugün ödenecek: Kira')
    expect(buildReminders({ ...base, recurring: [{ ...r, isActive: false }] })).toEqual([])
  })

  it('onay bekleyen işlem ve vade sonu', () => {
    const t = { id: 't1', type: 'expense', amount: 300, currency: 'TRY', date: '2026-12-20', description: 'Sigorta', approvalStatus: 'pending' } as unknown as Transaction
    const a = { id: 'a1', name: 'Mevduat', type: 'savings', depositRate: 40, depositStart: '2026-11-01', depositEnd: '2026-12-31' } as unknown as Account
    const list = buildReminders({ ...base, transactions: [t], accounts: [a] })
    expect(list.map(x => [x.key, x.fireDate])).toEqual([['tx:t1', '2026-12-20'], ['deposit:a1', '2026-12-31']])
  })

  it('parmak izi içerik değişince değişir', () => {
    const a = buildReminders({ ...base, payments: [row({})] })
    const b = buildReminders({ ...base, payments: [row({ remaining: 500 })] })
    expect(remindersFingerprint(a)).toBe(remindersFingerprint(buildReminders({ ...base, payments: [row({})] })))
    expect(remindersFingerprint(a)).not.toBe(remindersFingerprint(b))
  })
})
