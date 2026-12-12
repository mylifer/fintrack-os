import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { InvestmentTransaction } from '@/types'

/* Denetim #3 — store geriye tarihli aşırı satışı ve sonraki satışı aşıma
   düşüren alım silmeyi HİÇBİR şey yazmadan reddeder. */

const upserts: unknown[] = []
const deletes: string[] = []
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async (_t: string, e: unknown) => { upserts.push(e) },
  localPatch: async () => {},
  softDelete: async (_t: string, id: string) => { deletes.push(id) },
  reconcilingPull: async () => [],
}))
vi.mock('./transactions.store', () => ({
  useTransactionStore: { getState: () => ({ transactions: [], add: async () => {}, remove: async () => {} }) },
}))
vi.mock('./accounts.store', () => ({ useAccountStore: { getState: () => ({ accounts: [] }) } }))
vi.mock('./categories.store', () => ({ useCategoryStore: { getState: () => ({ categories: [] }) } }))
vi.mock('./settings.store', () => ({ getFundTaxConfig: () => ({ enabled: false, defaultRate: 0, rates: {} }) }))

const b = (o: Partial<InvestmentTransaction>): InvestmentTransaction => ({
  id: crypto.randomUUID(), type: 'buy', asset: 'GOLD_GRAM', quantity: 10, pricePerUnit: 3000,
  date: '2026-01-10', createdAt: '2026-01-10T10:00:00.000Z', ...o,
} as InvestmentTransaction)

// Modül bir kez, testlerin dışında yüklenir (soğuk import süresi test süresine sayılmasın)
const { useInvestmentStore } = await import('./investment.store')

beforeEach(() => { upserts.length = 0; deletes.length = 0 })

describe('aşırı satış koruması (#3)', () => {
  it('1 Şubat tarihli 15 gr satış reddedilir', async () => {
    useInvestmentStore.setState({ transactions: [
      b({ date: '2026-01-10' }),
      b({ date: '2026-03-10', createdAt: '2026-03-10T10:00:00.000Z', pricePerUnit: 3500 }),
    ] })
    await expect(useInvestmentStore.getState().addTransaction(b({
      id: 'sell-x', type: 'sell', quantity: 15, pricePerUnit: 4000, date: '2026-02-01', createdAt: '2026-12-10T10:00:00.000Z',
    }))).rejects.toThrow(/elde 10 Gr Altın vardı/)
    expect(upserts).toHaveLength(0)
  })

  it('satışın dayandığı alım silinemez', async () => {
    useInvestmentStore.setState({ transactions: [
      b({ id: 'buy-1' }),
      b({ id: 's', type: 'sell', quantity: 8, date: '2026-02-01', createdAt: '2026-02-01T10:00:00.000Z' }),
    ] })
    await expect(useInvestmentStore.getState().removeTransaction('buy-1')).rejects.toThrow(/Önce o satışı düzelt ya da sil/)
    expect(deletes).toHaveLength(0)
    expect(useInvestmentStore.getState().transactions).toHaveLength(2)
  })

  it('satışın dayandığı alımın adedi azaltılamaz', async () => {
    useInvestmentStore.setState({ transactions: [
      b({ id: 'buy-1' }),
      b({ id: 's', type: 'sell', quantity: 8, date: '2026-02-01', createdAt: '2026-02-01T10:00:00.000Z' }),
    ] })
    await expect(useInvestmentStore.getState().updateTransaction('buy-1', { quantity: 5 })).rejects.toThrow(/satışı/)
  })
})
