import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { InvestmentTransaction, Transaction } from '@/types'

/* Denetim #2 — satıştan önceki alım düzenlenince/silinince satışın kâr/zarar
   ve anapara satırları yeniden hesaplanır (tek toplu yazma). */

const batches: { kind: string; table: string; id?: string; patch?: Record<string, unknown> }[][] = []
let ledger: Transaction[] = []
const added: Transaction[] = []
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async () => {},
  localPatch: async () => {},
  softDelete: async () => {},
  localBatch: async (ops: never[]) => { batches.push(ops) },
  reconcilingPull: async () => [],
}))
vi.mock('./transactions.store', () => ({
  txSortComparator: () => 0,
  useTransactionStore: {
    getState: () => ({ transactions: ledger, add: async (t: Transaction) => { added.push(t) }, remove: async () => {} }),
    setState: (s: { transactions: Transaction[] }) => { ledger = s.transactions },
  },
}))
vi.mock('./accounts.store', () => ({ useAccountStore: { getState: () => ({ accounts: [], recomputeBalances: () => {} }) } }))
vi.mock('./categories.store', () => ({ useCategoryStore: { getState: () => ({ categories: [] }) } }))
vi.mock('./settings.store', () => ({ getFundTaxConfig: () => ({ enabled: false, defaultRate: 0, rates: {} }) }))
const undo = vi.fn()
vi.mock('./undo.store', () => ({ useUndoStore: { getState: () => ({ pushUndo: undo }) } }))

const { useInvestmentStore, scanSellLedger, applySellLedgerFixes } = await import('./investment.store')

const row = (p: Partial<Transaction>): Transaction => ({
  id: 'r', type: 'income', amount: 0, currency: 'TRY', date: '2026-02-01', accountId: 'acc',
  description: '', isInstallment: false, createdAt: 'c', updatedAt: 'c', ...p,
} as Transaction)
const buy: InvestmentTransaction = {
  id: 'b', type: 'buy', asset: 'GOLD_GRAM', quantity: 1000, pricePerUnit: 1,
  date: '2026-01-01', createdAt: '2026-01-01T10:00:00.000Z',
} as InvestmentTransaction
const sale: InvestmentTransaction = {
  id: 's', type: 'sell', asset: 'GOLD_GRAM', quantity: 1000, pricePerUnit: 2,
  date: '2026-02-01', createdAt: '2026-02-01T10:00:00.000Z',
  targetAccountId: 'acc', linkedTransactionId: 'sr', pnlLinkedTransactionId: 'pr',
} as InvestmentTransaction

beforeEach(() => {
  batches.length = 0
  added.length = 0
  undo.mockClear()
  ledger = [row({ id: 'sr', amount: 1000 }), row({ id: 'pr', amount: 1000 })]
  useInvestmentStore.setState({ transactions: [buy, sale] })
})

describe('sonraki satışların yeniden hesabı (#2)', () => {
  it('alımın fiyatı değişince kâr satırı 1000 → 500 olur', async () => {
    await useInvestmentStore.getState().updateTransaction('b', { pricePerUnit: 1.5 })
    expect(batches).toHaveLength(1)
    expect(ledger.find(t => t.id === 'pr')!.amount).toBe(500)
    expect(ledger.find(t => t.id === 'sr')!.amount).toBe(1500)
    expect(undo).not.toHaveBeenCalled()
  })

  it('onarım taraması bozuk satırı bulur, onar geri alınabilir', async () => {
    useInvestmentStore.setState({ transactions: [{ ...buy, pricePerUnit: 1.5 }, sale] })
    const scan = scanSellLedger(useInvestmentStore.getState().transactions)
    expect(scan.fixes).toHaveLength(1)
    expect(scan.fixes[0].pnlTo).toBe(500)
    await applySellLedgerFixes(scan.fixes, 'etiket')
    expect(ledger.find(t => t.id === 'pr')!.amount).toBe(500)
    expect(undo).toHaveBeenCalledOnce()
    await undo.mock.calls[0][1]()
    expect(ledger.find(t => t.id === 'pr')!.amount).toBe(1000)
    expect(scanSellLedger(useInvestmentStore.getState().transactions).fixes).toHaveLength(1)
  })

  it('satırlar doğruysa hiçbir şey yazılmaz', async () => {
    await useInvestmentStore.getState().updateTransaction('b', { note: 'not' })
    expect(batches).toHaveLength(0)
  })
})

describe('defter tutarı kuruşa yuvarlanır (#11)', () => {
  it('alım satırı ham ondalık değil kuruş tutarı', async () => {
    useInvestmentStore.setState({ transactions: [] })
    await useInvestmentStore.getState().addTransaction({
      id: 'b2', type: 'buy', asset: 'GOLD_GRAM', quantity: 0.333, pricePerUnit: 4577.0741, sourceAccountId: 'acc',
      date: '2026-03-01', createdAt: '2026-03-01T10:00:00.000Z',
    } as InvestmentTransaction)
    expect(added[0].amount).toBe(1524.17)
  })
})
