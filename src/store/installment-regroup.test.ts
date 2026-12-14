import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Transaction } from '@/types'
import { findInstallmentRegroups } from '@/lib/utils/installment-regroup'

/* regroupInstallments: tek çekim girilmiş taksitleri taksitli alıma çevirir.
   Tutar ve tarih DEĞİŞMEZ; yalnız taksit bağı yazılır ve geri alınabilir. */

const CARD = 'kart'
const written: { forward: unknown[]; undo: unknown[] } = { forward: [], undo: [] }
let undoFn: (() => Promise<void>) | null = null

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async () => {},
  localBulkUpsert: async () => {},
  localPatch: async () => {},
  softDelete: async () => {},
  softDeleteMany: async () => {},
  reconcilingPull: async () => [],
  localBatch: async (ops: unknown[], meta?: { source?: string }) => {
    if (meta?.source === 'undo') written.undo.push(...ops)
    else written.forward.push(...ops)
  },
}))
vi.mock('./accounts.store', () => ({
  useAccountStore: {
    getState: () => ({
      recomputeBalances: () => {},
      accounts: [{ id: CARD, name: 'Odeabank Private', type: 'credit_card' }],
    }),
  },
}))
vi.mock('./workspace.store', () => ({ useWorkspaceStore: { getState: () => ({ activeId: 'ws' }) } }))
vi.mock('./undo.store', () => ({
  useUndoStore: { getState: () => ({ pushUndo: (_l: string, fn: () => Promise<void>) => { undoFn = fn } }) },
}))

const { useTransactionStore } = await import('./transactions.store')

let n = 0
const row = (amount: number, date: string, p: Partial<Transaction> = {}): Transaction => ({
  id: `t${++n}`, type: 'expense', amount, currency: 'TRY', date, accountId: CARD,
  description: 'Maltepe Universal Hayvan Hastanesi', merchant: 'VET HAST UNIVERSAL FATIISTANBUL',
  isInstallment: false, amountTry: amount, createdAt: '2026-11-07', updatedAt: '2026-11-07', workspaceId: 'ws', ...p,
})

const SEED = () => [
  row(1382.5, '2026-11-07'), row(1382.5, '2026-12-07'),
  row(720, '2026-11-07'), row(720, '2026-12-07'),
  row(99.9, '2026-11-01'), row(99.9, '2026-12-01'),
]

const keysOf = (txs: Transaction[]) =>
  findInstallmentRegroups(txs, [{ id: CARD, name: 'Odeabank Private', type: 'credit_card' }]).candidates

beforeEach(() => {
  n = 0
  written.forward = []
  written.undo = []
  undoFn = null
  useTransactionStore.setState({ transactions: SEED() })
})

describe('regroupInstallments', () => {
  it('yalnız seçilen grubu taksitli yapar, ötekine dokunmaz', async () => {
    const txs = useTransactionStore.getState().transactions
    const cands = keysOf(txs)
    expect(cands).toHaveLength(3)
    const pick = cands.find(c => c.amount === 1382.5)!

    expect(await useTransactionStore.getState().regroupInstallments([pick.key])).toBe(1)

    const after = useTransactionStore.getState().transactions
    const made = after.filter(t => t.isInstallment).sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0))
    expect(made).toHaveLength(2)
    expect(made.map(t => [t.amount, t.date, t.installIndex, t.installTotal])).toEqual([
      [1382.5, '2026-11-07', 1, 2], [1382.5, '2026-12-07', 2, 2],
    ])
    expect(new Set(made.map(t => t.installGroupId)).size).toBe(1)
    // Öteki adaylar olduğu gibi
    expect(after.filter(t => !t.isInstallment)).toHaveLength(4)
  })

  it('tutar, tarih ve TRY damgası değişmez', async () => {
    const before = useTransactionStore.getState().transactions.map(t => [t.id, t.amount, t.date, t.amountTry])
    const pick = keysOf(useTransactionStore.getState().transactions).find(c => c.amount === 720)!
    await useTransactionStore.getState().regroupInstallments([pick.key])
    const after = useTransactionStore.getState().transactions.map(t => [t.id, t.amount, t.date, t.amountTry])
    expect(after).toEqual(before)
  })

  it('geri alma taksit bağını tamamen kaldırır', async () => {
    const pick = keysOf(useTransactionStore.getState().transactions).find(c => c.amount === 1382.5)!
    await useTransactionStore.getState().regroupInstallments([pick.key])
    expect(undoFn).not.toBeNull()
    await undoFn!()
    const after = useTransactionStore.getState().transactions
    expect(after.some(t => t.isInstallment)).toBe(false)
    expect(after.some(t => t.installGroupId)).toBe(false)
    // Geri alma yaması alanları temizlemek için undefined gönderir
    const undo = written.undo as { patch: Record<string, unknown> }[]
    expect(undo[0].patch).toMatchObject({ isInstallment: false })
    expect('installGroupId' in undo[0].patch).toBe(true)
    expect(undo[0].patch.installGroupId).toBeUndefined()
  })

  it('birden çok grup tek seferde onarılır', async () => {
    const cands = keysOf(useTransactionStore.getState().transactions)
    expect(await useTransactionStore.getState().regroupInstallments(cands.map(c => c.key))).toBe(3)
    const after = useTransactionStore.getState().transactions
    expect(after.every(t => t.isInstallment)).toBe(true)
    expect(new Set(after.map(t => t.installGroupId)).size).toBe(3)
  })

  it('tanınmayan anahtarla hiçbir şey yazılmaz', async () => {
    expect(await useTransactionStore.getState().regroupInstallments(['yok'])).toBe(0)
    expect(written.forward).toHaveLength(0)
    expect(useTransactionStore.getState().transactions.some(t => t.isInstallment)).toBe(false)
  })
})
