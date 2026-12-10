import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Account, Transaction } from '@/types'
import type { PaymentRow } from './schedule'

/* Denetim yatırım #4 — Ödeme Takibi'nde kur yokken çeviri ham tutara düşüyordu:
   TL kart borcu USD hesaptan ödenince kart borcu kadar $ transfer yazılıyor,
   borç ödemesinde 500 $ borçtan 500 ₺ olarak düşülüyordu. Artık kur yokken
   HİÇBİR şey yazılmaz, Türkçe uyarı döner. */

const added: Transaction[] = []
const payments: number[] = []
let accounts: Account[] = []

vi.mock('@/store/payments.store', () => ({
  usePaymentsStore: { getState: () => ({ occurrences: [], saveOccurrence: async () => {} }) },
}))
vi.mock('@/store/accounts.store', () => ({ useAccountStore: { getState: () => ({ accounts }) } }))
vi.mock('@/store/transactions.store', () => ({
  useTransactionStore: { getState: () => ({ transactions: [], add: async (t: Transaction) => { added.push(t) } }) },
}))
vi.mock('@/store/debts.store', () => ({
  useDebtStore: { getState: () => ({ recordPayment: async (_id: string, amt: number) => { payments.push(amt) } }) },
}))

const usd: Account = {
  id: 'usd', name: 'Dolar', type: 'checking', currency: 'USD', balance: 1000, initialBalance: 1000,
  color: '#000', isArchived: false, createdAt: '2026-01-01T00:00:00.000Z',
} as Account

function row(kind: 'card' | 'debt'): PaymentRow {
  return {
    target: { key: `${kind}:t1`, kind, id: 't1', name: 'Hedef', currency: 'TRY' },
    month: '2026-12', amount: 500, remaining: 500, paidAmount: 0, fromAccountId: 'usd',
    dueDate: '2026-12-15', paidVia: null,
  } as unknown as PaymentRow
}

beforeEach(() => {
  vi.resetModules()
  added.length = 0
  payments.length = 0
  accounts = [usd]
})

describe('payRow — kur yokken yazmaz', () => {
  for (const kind of ['card', 'debt'] as const) {
    it(`${kind}: USD hesaptan TL hedefe ödeme kur yokken reddedilir`, async () => {
      const { payRow, quickApproveBlocker } = await import('./actions')
      const { MissingRateError } = await import('@/lib/utils/fx')
      await expect(payRow(row(kind), { amount: 500, fromAccountId: 'usd', date: '2026-12-10', createTransaction: true }))
        .rejects.toBeInstanceOf(MissingRateError)
      expect(added).toHaveLength(0)
      expect(payments).toHaveLength(0)
      expect(quickApproveBlocker(row(kind))).toMatch(/USD kuru henüz yüklenmedi/)
    })
  }

  it('kur gelince çevrilmiş tutarla yazar', async () => {
    const fx = await import('@/lib/utils/fx')
    fx.setBaseRates({ usdTry: 40, eurTry: 45, gbpTry: 50, goldGramTry: 1, updatedAt: 0 } as never)
    const { payRow } = await import('./actions')
    await payRow(row('debt'), { amount: 500, fromAccountId: 'usd', date: '2026-12-10', createTransaction: true })
    expect(added[0]).toMatchObject({ amount: 12.5, currency: 'USD' })
    expect(payments).toEqual([500])
  })
})
