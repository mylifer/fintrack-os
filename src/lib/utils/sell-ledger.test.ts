import { describe, it, expect } from 'vitest'
import type { InvestmentTransaction, Transaction } from '@/types'
import { planSellLedger, planSellResync, isManual, type SellResyncContext, type SellResync } from './sell-ledger'
import { toMinor } from './money'

const inv = (p: Partial<InvestmentTransaction>): InvestmentTransaction => ({
  id: 'x', type: 'buy', asset: 'AFA' as InvestmentTransaction['asset'], quantity: 0, pricePerUnit: 0,
  date: '2026-01-01', createdAt: '2026-01-01T10:00:00.000Z', ...p,
})
const row = (p: Partial<Transaction>): Transaction => ({
  id: 'r', type: 'income', amount: 0, currency: 'TRY', date: '2026-02-01', accountId: 'acc',
  description: '', isInstallment: false, createdAt: 'c', updatedAt: 'c', ...p,
} as Transaction)

let n = 0
const ctx = (investTxs: InvestmentTransaction[], ledger: Transaction[], taxRate = 0): SellResyncContext => ({
  investTxs, ledger,
  rateOf: () => null,
  configTaxRate: () => taxRate,
  text: { sale: () => 'Satış', profit: () => 'Kâr', loss: () => 'Zarar', tax: () => 'Stopaj' },
  icon: () => 'i', newId: () => `new-${++n}`, now: 'now',
})

describe('planSellLedger (kuruş kuralı, #11)', () => {
  it('anapara + kâr her zaman satış bedelini tutar', () => {
    for (const [p, c] of [[1000.005, 333.333], [12.345, 6.789], [99.995, 100.004], [0.015, 0.005]]) {
      const plan = planSellLedger(p, c, 0, 1)
      expect(toMinor(plan.sale) + toMinor(plan.pnl)).toBe(toMinor(p))
    }
  })
  it('dövizde de bedel = anapara + kâr (hesap biriminde)', () => {
    const plan = planSellLedger(3500, 2000, 0, 35)
    expect(plan.sale).toBe(57.14)
    expect(toMinor(plan.sale) + toMinor(plan.pnl)).toBe(10000)
  })
  it('maliyet yoksa tek satır: bedel', () => {
    expect(planSellLedger(500, 0, 10, 1)).toMatchObject({ hasCost: false, sale: 500, pnl: 0, tax: 0 })
  })
  it('stopaj yalnız kârda', () => {
    expect(planSellLedger(1500, 1000, 10, 1).tax).toBe(50)
    expect(planSellLedger(900, 1000, 10, 1).tax).toBe(0)
  })
})

describe('planSellResync (#2)', () => {
  const sale = inv({
    id: 's', type: 'sell', quantity: 1000, pricePerUnit: 2, date: '2026-02-01', createdAt: '2026-02-01T10:00:00.000Z',
    targetAccountId: 'acc', linkedTransactionId: 'sr', pnlLinkedTransactionId: 'pr',
  })
  const saleRow = row({ id: 'sr', amount: 1000 })
  const pnlRow = row({ id: 'pr', amount: 1000 })

  it('alım düzeltilince kâr satırı 1000 → 500, anapara 1000 → 1500', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 1.5 })
    const r = planSellResync(sale, ctx([buy, sale], [saleRow, pnlRow])) as SellResync
    expect(r.pnlFrom).toBe(1000)
    expect(r.pnlTo).toBe(500)
    expect(r.changes).toEqual([
      expect.objectContaining({ kind: 'patch', before: saleRow, patch: expect.objectContaining({ amount: 1500, amountTry: 1500 }) }),
      expect.objectContaining({ kind: 'patch', before: pnlRow, patch: expect.objectContaining({ type: 'income', amount: 500 }) }),
    ])
  })

  it('satırlar doğruysa değişiklik yok', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 1 })
    expect(planSellResync(sale, ctx([buy, sale], [saleRow, pnlRow]))).toBeNull()
  })

  it('kâr zarara dönerse satırın türü değişir', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 2.5 })
    const r = planSellResync(sale, ctx([buy, sale], [saleRow, pnlRow])) as SellResync
    expect(r.pnlTo).toBe(-500)
    expect(r.changes[1]).toMatchObject({ kind: 'patch', patch: { type: 'expense', amount: 500 } })
  })

  it('maliyet tam bedele eşitse kâr satırı silinir, bağ boşalır', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 2 })
    const r = planSellResync(sale, ctx([buy, sale], [saleRow, pnlRow])) as SellResync
    expect(r.changes.some(c => c.kind === 'delete' && c.row.id === 'pr')).toBe(true)
    expect('pnlLinkedTransactionId' in r.linkPatch).toBe(true)
  })

  it('kâr satırı yokken gerekirse yeni satır açar ve bağlar', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 1 })
    const noPnl = { ...sale, pnlLinkedTransactionId: undefined }
    const r = planSellResync(noPnl, ctx([buy, noPnl], [row({ id: 'sr', amount: 2000 })])) as SellResync
    const created = r.changes.find(c => c.kind === 'create')
    expect(created).toBeTruthy()
    expect(r.linkPatch.pnlLinkedTransactionId).toBe(created!.kind === 'create' ? created!.row.id : '')
  })

  it('borca bağlı ya da bölünmüş satır elle kontrol listesine düşer', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 1.5 })
    const r1 = planSellResync(sale, ctx([buy, sale], [row({ id: 'sr', amount: 1000, debtId: 'd' }), pnlRow]))
    expect(r1 && isManual(r1)).toBe(true)
    const splits = [{ categoryId: 'a', amount: 1 }, { categoryId: 'b', amount: 1 }] as Transaction['categorySplits']
    const r2 = planSellResync(sale, ctx([buy, sale], [saleRow, row({ id: 'pr', amount: 1000, categorySplits: splits })]))
    expect(r2 && isManual(r2)).toBe(true)
  })

  it('1 kuruşluk eski yuvarlama farkı değişiklik sayılmaz', () => {
    const buy = inv({ id: 'b', quantity: 1000, pricePerUnit: 1 })
    expect(planSellResync(sale, ctx([buy, sale], [row({ id: 'sr', amount: 1000.01 }), row({ id: 'pr', amount: 999.99 })]))).toBeNull()
  })

  it('bağsız eski satışa dokunmaz', () => {
    const old = { ...sale, linkedTransactionId: undefined }
    expect(planSellResync(old, ctx([old], []))).toBeNull()
  })
})
