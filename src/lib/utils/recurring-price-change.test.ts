import { describe, it, expect } from 'vitest'
import type { RecurringTransaction, Transaction } from '@/types'
import { detectPriceChanges } from './recurring-price-change'

let n = 0
const tx = (o: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-05',
  accountId: 'a', description: '', isInstallment: false, createdAt: '', updatedAt: '', ...o,
})
const rec = (o: Partial<RecurringTransaction> = {}): RecurringTransaction => ({
  id: 'r1', name: 'Netflix', type: 'expense', amount: 229.99, currency: 'TRY', accountId: 'a',
  description: 'Netflix', frequency: 'monthly', dayOfMonth: 5, startDate: '2026-06-05',
  nextDueDate: '2027-01-05', isActive: true, createdAt: '', ...o,
})
const asOf = '2026-12-20'

describe('detectPriceChanges', () => {
  it('son ödeme şablondan farklıysa öneri çıkar', () => {
    const s = detectPriceChanges([
      tx({ description: 'NETFLIX.COM 4412', amount: 229.99, date: '2026-11-05' }),
      tx({ description: 'NETFLIX.COM 9921', amount: 279.99, date: '2026-12-05' }),
    ], [rec()], { asOf })
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ oldAmount: 229.99, newAmount: 279.99, from: '2026-12', key: 'r1|2026-12|27999' })
  })

  it('aynı tutar, gizlenmiş, ya da şablon zaten güncel → öneri yok', () => {
    const txs = [tx({ description: 'Netflix', amount: 279.99 })]
    expect(detectPriceChanges([tx({ description: 'Netflix', amount: 229.99 })], [rec()], { asOf })).toEqual([])
    expect(detectPriceChanges(txs, [rec()], { asOf, dismissed: ['r1|2026-12|27999'] })).toEqual([])
    expect(detectPriceChanges(txs, [rec({ amountChanges: [{ from: '2027-01', amount: 279.99 }] })], { asOf })).toEqual([])
  })

  it('alıcıyla eşleşir; başka hesap, eski tarih ya da çok büyük fark sayılmaz', () => {
    const r = rec({ name: 'Kira', description: 'Kira', amount: 15000, recipientId: 'p1' })
    expect(detectPriceChanges([tx({ description: 'EFT', recipientId: 'p1', amount: 17500 })], [r], { asOf })[0]?.newAmount).toBe(17500)
    expect(detectPriceChanges([tx({ description: 'Kira', accountId: 'b', amount: 17500 })], [r], { asOf })).toEqual([])
    expect(detectPriceChanges([tx({ description: 'Kira', date: '2026-09-01', amount: 17500 })], [r], { asOf })).toEqual([])
    expect(detectPriceChanges([tx({ description: 'Kira', amount: 45000 })], [r], { asOf })).toEqual([])
    expect(detectPriceChanges([tx({ description: 'Kira', amount: 30000 })], [r], { asOf })).toEqual([])   // iki dönem birden
  })

  it('pasif, silinmiş şablon ve başlangıçtan önceki ödeme atlanır', () => {
    const t = [tx({ description: 'Netflix', amount: 279.99 })]
    expect(detectPriceChanges(t, [rec({ isActive: false })], { asOf })).toEqual([])
    expect(detectPriceChanges(t, [rec({ deleted_at: '2026-12-01' })], { asOf })).toEqual([])
    expect(detectPriceChanges(t, [rec({ startDate: '2026-12-10' })], { asOf })).toEqual([])
  })

  it('tutar takvimindeki o ayın tutarıyla karşılaştırır', () => {
    const r = rec({ amountChanges: [{ from: '2026-10', amount: 279.99 }] })
    expect(detectPriceChanges([tx({ description: 'Netflix', amount: 279.99 })], [r], { asOf })).toEqual([])
  })
})
