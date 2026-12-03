import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Transaction } from '@/types'

/* fixRefundSignGroups: taksit grubunda borca dönmüş iade taksitlerini ilk
   taksit tutarına çeker. Yazma yolu (localBatch yamaları) ve geri alma burada
   doğrulanır; bulma kuralları refund-installments.test.ts'de. */

const batches: unknown[][] = []
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async () => {},
  localBulkUpsert: async () => {},
  localPatch: async () => {},
  softDelete: async () => {},
  softDeleteMany: async () => {},
  reconcilingPull: async () => [],
  localBatch: async (ops: unknown[]) => { batches.push(ops) },
}))
vi.mock('./accounts.store', () => ({
  useAccountStore: { getState: () => ({ recomputeBalances: () => {}, accounts: [] }) },
}))
vi.mock('./workspace.store', () => ({ useWorkspaceStore: { getState: () => ({ activeId: 'ws' }) } }))

const { useTransactionStore } = await import('./transactions.store')
const { useUndoStore } = await import('./undo.store')

const row = (p: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 0, currency: 'TRY', date: '2026-11-24', accountId: 'kart',
  description: '[İade] Amazon', isInstallment: true, createdAt: '', updatedAt: '2026-11-01', workspaceId: 'ws', ...p,
})

const broken = () => [
  row({ id: 't1', amount: -495, installGroupId: 'g', installIndex: 1, installTotal: 3 }),
  row({ id: 't2', amount: 990, installGroupId: 'g', installIndex: 2, installTotal: 3, amountTry: 990 }),
  row({ id: 't3', amount: 990, installGroupId: 'g', installIndex: 3, installTotal: 3, amountTry: 990 }),
]

const amounts = () => useTransactionStore.getState().transactions
  .sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0)).map(t => t.amount)

beforeEach(() => {
  batches.length = 0
  useTransactionStore.setState({ transactions: broken(), ready: true, loading: false })
})

describe('fixRefundSignGroups', () => {
  it('borca dönmüş taksitleri iadeye çevirir ve TRY damgasını yeniler', async () => {
    expect(await useTransactionStore.getState().fixRefundSignGroups()).toBe(1)
    expect(amounts()).toEqual([-495, -495, -495])
    const txs = useTransactionStore.getState().transactions
    expect(txs.map(t => t.amountTry)).toEqual([undefined, -495, -495])
    // Yalnız bozuk taksitler yamalanır; 1. taksite dokunulmaz
    const ops = batches[0] as { id: string; patch: Record<string, unknown> }[]
    expect(ops.map(o => o.id)).toEqual(['t2', 't3'])
    expect(ops[0].patch.amount).toBe(-495)
  })

  it('ikinci çağrıda yapacak iş kalmaz', async () => {
    await useTransactionStore.getState().fixRefundSignGroups()
    expect(await useTransactionStore.getState().fixRefundSignGroups()).toBe(0)
  })

  it('geri al eski tutarları ve damgaları aynen yazar', async () => {
    await useTransactionStore.getState().fixRefundSignGroups()
    const toast = useUndoStore.getState().toasts.at(-1)
    expect(toast?.label).toBe('1 taksitli iadenin işareti düzeltildi')
    await useUndoStore.getState().runUndo(toast!.id)
    expect(amounts()).toEqual([-495, 990, 990])
    expect(useTransactionStore.getState().transactions.map(t => t.amountTry)).toEqual([undefined, 990, 990])
  })
})
