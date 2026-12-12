import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Debt, Transaction } from '@/types'

/* ────────────────────────────────────────────────────────────────────────
   Borç ödemesi tek yazmada (veri denetimi #5)

   Form eskiden işlemi (add/update) ve borcu (recordPayment/adjustPaidAmount)
   ayrı yazıyordu: İşlem Kaydı'nda iki ayrı grup doğuyor, işlemi geri almak
   borcun ödenen tutarını bozuk bırakıyordu. Artık yamalar YAZILMADAN
   hesaplanır (debtPaymentEditPatches) ve işlemle aynı localBatch'e girer.
──────────────────────────────────────────────────────────────────────── */

let dexieDebts: Debt[] = []
const batches: { kind: string; table: string; id?: string; entity?: Transaction; patch?: Record<string, unknown> }[][] = []
const singles: string[] = []

vi.mock('@/lib/db', () => ({
  db: {
    transactions: { toArray: async () => [] },
    debts: {
      get: async (id: string) => dexieDebts.find(d => d.id === id),
      bulkGet: async (ids: string[]) => ids.map(id => dexieDebts.find(d => d.id === id)),
    },
  },
}))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async () => { singles.push('upsert') },
  localBulkUpsert: async () => {},
  localPatch: async () => { singles.push('patch') },
  softDelete: async () => {},
  softDeleteMany: async () => {},
  reconcilingPull: async () => [],
  localBatch: async (ops: typeof batches[number]) => { batches.push(ops) },
}))
vi.mock('./accounts.store', () => ({
  useAccountStore: { getState: () => ({ recomputeBalances: () => {}, accounts: [] }) },
}))
vi.mock('./workspace.store', () => ({
  useWorkspaceStore: { getState: () => ({ activeId: 'ws-a' }) },
}))

const { useTransactionStore } = await import('./transactions.store')
const { useDebtStore, debtPaymentEditPatches } = await import('./debts.store')

const debt = (p: Partial<Debt> = {}): Debt => ({
  id: 'd1', name: 'Kredi', type: 'loan', direction: 'owe', totalAmount: 1_000,
  paidAmount: 0, paidInstallments: 0, startDate: '2026-01-01', isSettled: false,
  createdAt: '2026-01-01', workspaceId: 'ws-a', ...p,
} as Debt)
const pay = (p: Partial<Transaction> = {}): Transaction => ({
  id: 'p1', type: 'transfer', amount: 200, currency: 'TRY', accountId: 'a1', description: 'Ödeme',
  date: '2026-03-01', isInstallment: false, createdAt: '2026-03-01', updatedAt: '2026-03-01', debtId: 'd1', ...p,
})

beforeEach(() => {
  batches.length = 0
  singles.length = 0
  dexieDebts = []
  useTransactionStore.setState({ transactions: [], ready: true, loading: false })
  useDebtStore.setState({ debts: [debt()] })
})

describe('debtPaymentEditPatches — eski recordPayment/revertPayment/adjustPaidAmount aritmetiği', () => {
  it('yeni ödeme: +tutar, +1 taksit', async () => {
    const m = await debtPaymentEditPatches(null, { debtId: 'd1', amount: 200 })
    expect(m.get('d1')).toEqual({ paidAmount: 200, paidInstallments: 1, isSettled: false })
  })
  it('aynı borçta tutar düzeltmesi: yalnız fark, taksit sayısı değişmez; fark yoksa yama yok', async () => {
    useDebtStore.setState({ debts: [debt({ paidAmount: 200, paidInstallments: 1 })] })
    const m = await debtPaymentEditPatches({ debtId: 'd1', amount: 200 }, { debtId: 'd1', amount: 250.1 })
    expect(m.get('d1')).toEqual({ paidAmount: 250.1, isSettled: false })
    expect((await debtPaymentEditPatches({ debtId: 'd1', amount: 200 }, { debtId: 'd1', amount: 200 })).size).toBe(0)
  })
  it('borç değişti: eski geri alınır, yeni uygulanır; ödeme kaldırıldı: geri alınır', async () => {
    useDebtStore.setState({ debts: [debt({ paidAmount: 200, paidInstallments: 1 }), debt({ id: 'd2' })] })
    const m = await debtPaymentEditPatches({ debtId: 'd1', amount: 200 }, { debtId: 'd2', amount: 300 })
    expect(m.get('d1')).toEqual({ paidAmount: 0, paidInstallments: 0, isSettled: false })
    expect(m.get('d2')).toEqual({ paidAmount: 300, paidInstallments: 1, isSettled: false })
    const r = await debtPaymentEditPatches({ debtId: 'd1', amount: 200 }, null)
    expect(r.get('d1')).toEqual({ paidAmount: 0, paidInstallments: 0, isSettled: false })
  })
  it('başka alandaki borç Dexie\'den okunur', async () => {
    useDebtStore.setState({ debts: [] })
    dexieDebts = [debt({ id: 'dx', workspaceId: 'ws-b', paidAmount: 100 })]
    const m = await debtPaymentEditPatches(null, { debtId: 'dx', amount: 50 })
    expect(m.get('dx')).toMatchObject({ paidAmount: 150 })
  })
})

describe('işlem + borç yaması tek localBatch', () => {
  it('add: ödeme satırı ve borç yaması aynı toplu yazmada; bellekteki borç güncellenir', async () => {
    const patches = await debtPaymentEditPatches(null, { debtId: 'd1', amount: 200 })
    await useTransactionStore.getState().add(pay(), 'form', patches)
    expect(singles).toEqual([])
    expect(batches).toHaveLength(1)
    expect(batches[0].map(o => o.table)).toEqual(['transactions', 'debts'])
    expect(useDebtStore.getState().debts[0].paidAmount).toBe(200)
  })
  it('update: işlem yaması ve borç yaması aynı toplu yazmada', async () => {
    useTransactionStore.setState({ transactions: [pay()] })
    useDebtStore.setState({ debts: [debt({ paidAmount: 200, paidInstallments: 1 })] })
    const patches = await debtPaymentEditPatches({ debtId: 'd1', amount: 200 }, { debtId: 'd1', amount: 300 })
    await useTransactionStore.getState().update('p1', { amount: 300 }, 'form', patches)
    expect(batches).toHaveLength(1)
    expect(batches[0].map(o => `${o.kind}:${o.table}`)).toEqual(['patch:transactions', 'patch:debts'])
    expect(batches[0][1].patch).toEqual({ paidAmount: 300, isSettled: false })
  })
  it('borçsuz kayıt eskisi gibi tek satırlık yazmayla gider', async () => {
    await useTransactionStore.getState().add(pay({ debtId: undefined }))
    expect(singles).toEqual(['upsert'])
    expect(batches).toHaveLength(0)
  })
})
