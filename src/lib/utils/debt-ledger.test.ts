import { describe, it, expect } from 'vitest'
import { findDebtPaidExcess, findDebtPaidFixes } from './debt-ledger'
import type { Debt, Transaction } from '@/types'

const debt = (p: Partial<Debt> = {}): Debt => ({
  id: 'd1', name: 'Kredi', type: 'bank_loan', direction: 'owe', totalAmount: 10_000, paidAmount: 0,
  paidInstallments: 0, startDate: '2026-09-01', isSettled: false, createdAt: '2026-09-01', ...p,
})
const pay = (id: string, amount: number, p: Partial<Transaction> = {}): Transaction => ({
  id, type: 'transfer', amount, currency: 'TRY', accountId: 'a', description: 'ödeme', date: '2026-10-01',
  isInstallment: false, createdAt: '', updatedAt: '', debtId: 'd1', ...p,
})

describe('findDebtPaidFixes', () => {
  it('iki cihazdan girilen ödemenin biri sayaçtan düştüyse defter toplamına çeker', () => {
    // telefon 1.000, bilgisayar 2.000 girdi; sayaç son yazanı (2.000) tutuyor
    const [f] = findDebtPaidFixes([debt({ paidAmount: 2_000, paidInstallments: 1 })], [pay('p1', 1_000), pay('p2', 2_000)])
    expect(f.from).toBe(2_000)
    expect(f.patch).toEqual({ paidAmount: 3_000, paidInstallments: 2, isSettled: false })
  })

  it('sayaç defterden fazlaysa (uygulama öncesi ödeme) dokunmaz', () => {
    expect(findDebtPaidFixes([debt({ paidAmount: 5_000 })], [pay('p1', 1_000)])).toEqual([])
  })

  it('silinmiş ödeme ve silinmiş borç sayılmaz; kuruş farkı yuvarlamadan doğmaz', () => {
    const txs = [pay('p1', 0.1), pay('p2', 0.2), pay('p3', 500, { deleted_at: '2026-10-02' })]
    expect(findDebtPaidFixes([debt({ paidAmount: 0.3 })], txs)).toEqual([])
    expect(findDebtPaidFixes([debt({ paidAmount: 0, deleted_at: '2026-10-02' })], txs)).toEqual([])
  })

  it('defter toplamı borcu kapatıyorsa borç kapanır', () => {
    const [f] = findDebtPaidFixes([debt({ paidAmount: 6_000 })], [pay('p1', 6_000), pay('p2', 4_000)])
    expect(f.patch.isSettled).toBe(true)
  })
})

describe('findDebtPaidExcess — fazla ödenmiş görünen borç (veri denetimi #5)', () => {
  it('işlemi geri alınıp borç yaması kalan ödeme listelenir, onarılmaz', () => {
    // 1000 TL borca 200 TL ödeme; işlem silindi ama paidAmount 200'de kaldı
    const [x] = findDebtPaidExcess([debt({ paidAmount: 200, paidInstallments: 1 })], [pay('p1', 200, { deleted_at: '2026-10-02' })])
    expect(x).toMatchObject({ ledger: 0, count: 0, excess: 200 })
    expect(findDebtPaidFixes([debt({ paidAmount: 200 })], [])).toEqual([])
  })
  it('tutarlı ya da eksik borç listelenmez; kuruş hesabı tam', () => {
    expect(findDebtPaidExcess([debt({ paidAmount: 0.3 })], [pay('p1', 0.1), pay('p2', 0.2)])).toEqual([])
    expect(findDebtPaidExcess([debt({ paidAmount: 100 })], [pay('p1', 300)])).toEqual([])
    expect(findDebtPaidExcess([debt({ paidAmount: 0.3 })], [pay('p1', 0.1)])[0].excess).toBe(0.2)
  })
})
