import { describe, it, expect } from 'vitest'
import type { Account, Transaction } from '@/types'
import type { ParsedStatement, StatementLine } from './statement'
import { txIdFromSeed } from './classify'
import { accountLineSeeds, buildAccountPlan } from './classify-account'
import { buildCommit } from './commit'
import { findAccountRefundSignFixes, type DraftForRepair } from './account-refund-repair'

const A = 'acc-nakit'
type L = [string, string, number, string]   // [tarih, saat, + çıkış / − giriş, açıklama]
function statement(rows: L[]): ParsedStatement {
  const lines: StatementLine[] = rows.map(([date, time, amount, description], index) => ({
    index, date, time, amount, description, bonus: null, installment: null, foreign: null, kind: amount > 0 ? 'debit' : 'credit',
  }))
  return {
    bank: 'odeabank', bankLabel: 'Odeabank', type: 'checking', currency: 'TRY', cards: [],
    statementDate: '2026-11-30', dueDate: null, prevStatementDate: null, nextStatementDate: null, nextDueDate: null, summary: null,
    lines, check: { ok: true, computed: 0, expected: 0, diff: 0, issues: [] },
    account: { iban: 'TR09', owner: 'AYŞE YILMAZ', periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: 0, closingBalance: 0 },
  }
}
const st = statement([
  ['2026-11-10', '10:00', -400, 'Banka: 0062 SN: 1 TRENDYOL Açk: iade'],
  ['2026-11-12', '09:00', 120, 'ATM PARA ÇEKME-9900'],
])
const seeds = accountLineSeeds(st.lines, A)
const idIn = txIdFromSeed(seeds.get(0)!)
const idOut = txIdFromSeed(seeds.get(1)!)
const tx = (id: string, p: Partial<Transaction> = {}): Transaction => ({
  id, type: 'expense', amount: 400, amountTry: 400, currency: 'TRY', date: '2026-11-10', accountId: A,
  description: '[İade] Trendyol', isInstallment: false, createdAt: '', updatedAt: '', ...p,
} as Transaction)
const draft = (p: Partial<DraftForRepair> = {}): DraftForRepair => ({
  id: 'd1', fileName: 'kasim.pdf', statement: st, accountId: A, committedAt: '2026-12-01T10:00:00Z', createdTxIds: [idIn, idOut], ...p,
})

describe('vadesiz dökümde gider yazılmış iadelerin taranması', () => {
  it('giriş satırından oluşmuş artı gider bulunur, tutarı eksiye çevrilir', () => {
    const scan = findAccountRefundSignFixes([draft()], [tx(idIn), tx(idOut, { amount: 120, description: 'ATM' })])
    expect(scan.scanned).toBe(1)
    expect(scan.fixes.map(f => [f.tx.id, f.to])).toEqual([[idIn, -400]])
    expect(scan.manual).toEqual([])
  })

  it('doğru yazılmış kayıt (eksi gider, gelir) ve çıkış satırı listelenmez', () => {
    expect(findAccountRefundSignFixes([draft()], [tx(idIn, { amount: -400 })]).fixes).toEqual([])
    expect(findAccountRefundSignFixes([draft()], [tx(idIn, { type: 'income' })]).fixes).toEqual([])
    expect(findAccountRefundSignFixes([draft()], [tx(idOut, { amount: 120 })]).fixes).toEqual([])
  })

  it('kesin olmayan kayda dokunulmaz: bu dökümün girmediği, onaylanmamış taslak, başka hesaba taşınmış', () => {
    expect(findAccountRefundSignFixes([draft({ createdTxIds: [idOut] })], [tx(idIn)]).fixes).toEqual([])
    expect(findAccountRefundSignFixes([draft({ committedAt: undefined })], [tx(idIn)]).scanned).toBe(0)
    expect(findAccountRefundSignFixes([draft()], [tx(idIn, { accountId: 'başka' })]).fixes).toEqual([])
    expect(findAccountRefundSignFixes([draft()], [tx(idIn, { deleted_at: '2026-12-02' })]).fixes).toEqual([])
  })

  it('borca bağlı, bölünmüş ya da tutarı sonradan değişmiş kayıt elle kontrol listesine düşer', () => {
    const split = tx(idIn, { categorySplits: [{ categoryId: 'a', amount: 200 }, { categoryId: 'b', amount: 200 }] })
    expect(findAccountRefundSignFixes([draft()], [split]).manual.map(m => m.reason)).toEqual(['kategorilere bölünmüş'])
    expect(findAccountRefundSignFixes([draft()], [tx(idIn, { debtId: 'd' })]).manual.map(m => m.reason)).toEqual(['borca bağlı'])
    const changed = findAccountRefundSignFixes([draft()], [tx(idIn, { amount: 350 })])
    expect(changed.fixes).toEqual([])
    expect(changed.manual[0].reason).toContain('tutarı sonradan değişmiş')
  })

  it('bugünkü sınıflandırıcıyla girilen kayıt (iade = eksi gider) taramada çıkmaz', () => {
    const refund = tx('old', { amount: -250, date: '2026-10-05', merchant: 'Trendyol', categoryId: 'c-giyim' })
    const account = { id: A, name: 'Nakit', currency: 'TRY', createdAt: '2026-01-01', type: 'checking' } as Pick<Account, 'id' | 'name' | 'currency' | 'createdAt' | 'type'>
    const plan = buildAccountPlan({ statement: statement([['2026-11-10', '10:00', -400, 'Banka: 0062 SN: 1 TRENDYOL Açk: iade']]), account, accounts: [account as Account], transactions: [refund], people: [], categories: [], todayStr: '2026-12-01' })
    const res = buildCommit({ rows: plan.rows, choices: {}, edits: {}, accountId: A, existing: new Map(), people: [], nowIso: '2026-12-01T00:00:00Z', todayStr: '2026-12-01' })
    const made = res.ops.filter(o => o.kind === 'upsert').map(o => (o as unknown as { entity: Transaction }).entity)
    expect(made.map(t => t.id)).toEqual([idIn])
    expect(findAccountRefundSignFixes([draft({ createdTxIds: res.createdTxIds })], [refund, ...made]).fixes).toEqual([])
  })
})
