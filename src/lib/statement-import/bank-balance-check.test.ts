import { describe, expect, it } from 'vitest'
import type { Account, Transaction } from '@/types'
import { findBankBalanceIssues, type CommittedStatement } from './bank-balance-check'
import type { ParsedStatement } from './statement'

const card = { id: 'k', name: 'Kart', type: 'credit_card', currency: 'TRY', initialBalance: 0 } as unknown as Account
const stmt = (date: string, debt: number, extra: Partial<ParsedStatement> = {}) =>
  ({ type: 'credit_card', statementDate: date, summary: { debt }, lines: [], ...extra }) as unknown as ParsedStatement
const doc = (id: string, statement: ParsedStatement, committedAt: string | undefined = '2026-12-06T10:00:00Z'): CommittedStatement =>
  ({ id, accountId: 'k', committedAt, statement })
const tx = (id: string, date: string, amount: number): Transaction =>
  ({ id, type: 'expense', amount, currency: 'TRY', accountId: 'k', date, description: id, createdAt: '', updatedAt: '' }) as Transaction

const rows = [tx('a', '2026-11-10', 1000), tx('b', '2026-11-20', 500)]
const nov = doc('nov', stmt('2026-12-05', 1500))

describe('findBankBalanceIssues', () => {
  it('borç ekstreyle tutuyorsa sessiz; sonraki harcama bozmaz', () => {
    expect(findBankBalanceIssues([nov], [card], [...rows, tx('c', '2026-12-10', 80)])).toEqual([])
  })

  it('onaydan sonra silinen ya da değişen kayıt farkı ortaya çıkarır', () => {
    const [issue, ...rest] = findBankBalanceIssues([nov], [card], [rows[0]])
    expect(rest).toEqual([])
    expect(issue).toMatchObject({ key: 'k|50000', accountId: 'k', draftId: 'nov' })
    expect(issue.diff).toMatchObject({ after: 1000, bank: 1500, diff: 500 })
  })

  it('yalnız en son ekstreye bakar; dönem içi liste ve onaysız taslak sayılmaz', () => {
    const old = doc('old', stmt('2026-11-05', 9999))
    const period = doc('per', stmt('2026-12-20', 1, { provisional: true }))
    const open = { ...doc('open', stmt('2026-12-22', 1)), committedAt: undefined }
    expect(findBankBalanceIssues([old, period, open, nov], [card], rows)).toEqual([])
  })

  it('1 liradan küçük fark, arşiv ve daha yeni bir Bakiye Eşitle sessizdir', () => {
    const near = doc('n', stmt('2026-12-05', 1500.4))
    expect(findBankBalanceIssues([near], [card], rows)).toEqual([])
    expect(findBankBalanceIssues([nov], [{ ...card, isArchived: true }], [])).toEqual([])
    const stamp = (through: string) => ({ ...card, reconciliations: [{ at: '', through, balance: 0, diff: 0 }] }) as Account
    expect(findBankBalanceIssues([nov], [stamp('2026-12-15')], [])).toEqual([])
    // O ekstrenin kendi damgası susturmaz: tuttuktan sonra bozulmuştur
    expect(findBankBalanceIssues([nov], [stamp('2026-12-05')], [])).toHaveLength(1)
  })
})
