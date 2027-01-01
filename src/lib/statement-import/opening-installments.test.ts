import { describe, expect, it } from 'vitest'
import type { Account, Transaction } from '@/types'
import { bankDiff, statementStamp } from './bank-diff'
import { findBankBalanceIssues, type CommittedStatement } from './bank-balance-check'
import { explainBankDiff } from './diff-explain'
import type { ParsedStatement, StatementLine } from './statement'

/* Kart 1 Ekim'de açılmış. Eylül'de yapılan 6 taksitli 6.000 ₺'lik alımın kalan
   taksitleri kullanıcının girdiği açılış borcunun içinde (bankanın "toplam
   borç"u / kullanılan limit). Bankanın dönem borcu ise yalnız o ayın taksidini
   içerir: aradaki fark hata değildir. */

const account = (initialBalance: number): Account => ({
  id: 'k', name: 'Kart', type: 'credit_card', currency: 'TRY', initialBalance, createdAt: '2026-10-01T09:00:00Z',
}) as Account

const tx = (id: string, date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, type: 'expense', amount, currency: 'TRY', accountId: 'k', date, description: id, createdAt: '', updatedAt: '', ...extra,
}) as Transaction

const line = (index: number, date: string, amount: number, description: string, installment: StatementLine['installment'] = null): StatementLine =>
  ({ index, date, amount, description, installment, bonus: null, foreign: null, kind: 'purchase' }) as StatementLine

// 5 Aralık ekstresi: Eylül alımının 3/6'sı + Kasım'da 500 ₺'lik harcama, geçen
// ayın taksidi (2/6) ödenmiş
const taksit = line(0, '2026-11-20', 1000, 'VATAN BİLGİSAYAR', { index: 3, count: 6, total: 6000 } as StatementLine['installment'])
const odeme = { ...line(2, '2026-11-10', -1000, 'ÖDEME'), kind: 'payment' } as StatementLine
const statement = (debt: number, lines = [taksit, line(1, '2026-11-20', 500, 'MİGROS'), odeme]): ParsedStatement => ({
  type: 'credit_card', statementDate: '2026-12-05', prevStatementDate: '2026-11-05', lines,
  summary: { previous: 0, spending: debt, fees: 0, payments: 0, debt, minPayment: null },
}) as unknown as ParsedStatement
const doc = (st: ParsedStatement): CommittedStatement => ({ id: 'd', accountId: 'k', committedAt: '2026-12-06T10:00:00Z', statement: st })

// Açılışta kalan 5 taksit (2-6) = 5.000 ₺; 2. taksit ödenmiş. Kesimde bankada:
// 1.000 (bu ayın taksidi) + 500. Sistemde: 5.000 − 1.000 ödeme + 500 = 4.500.
const included = account(-5000)
const paid = tx('odeme', '2026-11-10', 1000, { type: 'transfer', accountId: 'banka', toAccountId: 'k' })
const market = tx('Migros', '2026-11-20', 500)

describe('açılış bakiyesi gelecek taksitleri de içeren kart', () => {
  it('gelecek taksitler fark sayılmaz, uyarı çıkmaz', () => {
    const d = bankDiff(statement(1500), included, [paid, market], 0)!
    expect(d).toMatchObject({ after: 1500, bank: 1500, diff: 0, openingFuture: 3000 })
    expect(findBankBalanceIssues([doc(statement(1500))], [included], [paid, market])).toEqual([])
  })

  it('mutabakat damgası hesabın gerçek bakiyesini yazar', () => {
    const d = bankDiff(statement(1500), included, [paid, market], 0)
    expect(statementStamp(d, '2026-12-06T10:00:00Z')).toMatchObject({ balance: -4500, diff: 0 })
  })

  it('gerçek hata yine görünür ve taksit "eksik satır" diye önerilmez', () => {
    // Migros silinmiş: yalnız 500 ₺ eksik
    const [issue] = findBankBalanceIssues([doc(statement(1500))], [included], [paid])
    expect(issue.diff).toMatchObject({ diff: 500 })
    const ex = explainBankDiff(statement(1500), included, [paid])!
    expect(ex.total).toBe(-500)
    expect(ex.causes.map(c => [c.kind, c.line])).toEqual([['missing', 1]])
    expect(ex.unexplained).toBe(0)
  })

  it('son taksit de "eksik satır" diye önerilmez', () => {
    const last = line(0, '2026-11-20', 1000, 'VATAN', { index: 3, count: 3, total: 3000 } as StatementLine['installment'])
    const ex = explainBankDiff(statement(1400, [last, line(1, '2026-11-20', 400, 'MİGROS'), odeme]), account(-2000), [paid])!
    expect(ex.causes.map(c => [c.kind, c.line])).toEqual([['missing', 1]])
  })

  it('bölmedeki kuruş yuvarlaması fark sayılmaz', () => {
    // 1.000 ₺ / 3: 333,34 + 333,33 + 333,33; ilk taksit açılıştan sonraki ilk ekstrede
    const st = { ...statement(333.34, [line(0, '2026-09-28', 333.34, 'VATAN', { index: 1, count: 3, total: 1000 } as StatementLine['installment'])]), statementDate: '2026-10-05', prevStatementDate: '2026-09-05' }
    const d = bankDiff(st, account(-1000), [], 0)!
    expect(d.diff).toBe(0)
  })
})

describe('açılış bakiyesi yalnız o günkü borcu içeren kart', () => {
  it('taksitler sistemde gerçekten eksikse fark ve öneri kalır', () => {
    // Açılış 0 girilmiş: bu ayın 1.000 ₺'lik taksidi sistemde yok
    const d = bankDiff(statement(1500), account(0), [market], 0)!
    expect(d).toMatchObject({ after: 500, diff: 1000, openingFuture: 0 })
    const ex = explainBankDiff(statement(1500, [taksit, line(1, '2026-11-20', 500, 'MİGROS')]), account(0), [market])!
    expect(ex.causes.map(c => [c.kind, c.line])).toEqual([['missing', 0]])
  })

  it('açılıştan sonraki alımın taksitleri hiç hesaba katılmaz', () => {
    const later = statement(1500, [line(0, '2026-11-20', 1000, 'VATAN', { index: 2, count: 6, total: 6000 } as StatementLine['installment'])])
    expect(bankDiff(later, included, [paid, market], 0)).toMatchObject({ after: 4500, diff: -3000, openingFuture: 0 })
  })

  it('taksitler sisteme kayıt olarak girilmişse açılışta sayılmaz', () => {
    const rows = ['2026-11-20', '2026-12-20', '2027-01-20', '2027-02-20'].map((date, i) =>
      tx(`v${i + 3}`, date, 1000, { isInstallment: true, installGroupId: 'g', installIndex: i + 3, installTotal: 6 }))
    expect(bankDiff(statement(1500), included, [paid, market, ...rows], 0)?.openingFuture).toBe(0)
  })
})
