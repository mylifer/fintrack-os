import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { findRefundSignFixes } from './refund-installments'

const tx = (p: Partial<Transaction> & Pick<Transaction, 'id' | 'amount'>): Transaction => ({
  type: 'expense', currency: 'TRY', accountId: 'card-1', date: '2026-11-24', description: '[İade] Amazon',
  isInstallment: true, createdAt: '', updatedAt: '', ...p,
})

/** Bozuk grup: ilk taksit iade (−495), türetilen taksitler borca dönmüş (+990) */
const brokenGroup = (gid = 'G1') => [
  tx({ id: `${gid}-1`, amount: -495, installGroupId: gid, installIndex: 1, installTotal: 3 }),
  tx({ id: `${gid}-2`, amount: 990, installGroupId: gid, installIndex: 2, installTotal: 3, date: '2026-12-24' }),
  tx({ id: `${gid}-3`, amount: 990, installGroupId: gid, installIndex: 3, installTotal: 3, date: '2027-01-24' }),
]

describe('findRefundSignFixes', () => {
  it('karışık işaretli iade grubunu bulur ve taksitleri ilk taksite eşitler', () => {
    const { fixes, unresolved } = findRefundSignFixes(brokenGroup())
    expect(unresolved).toEqual([])
    expect(fixes).toHaveLength(1)
    expect(fixes[0].changes.map(c => [c.tx.id, c.from, c.to])).toEqual([
      ['G1-2', 990, -495],
      ['G1-3', 990, -495],
    ])
    // Borç 2.970 azalır: iki satır +990'dan −495'e iner
    expect(fixes[0].debtDelta).toBe(2970)
    expect(fixes[0].count).toBe(3)
  })

  it('sağlam grupları (hepsi iade / hepsi borç) ellemez', () => {
    const allRefund = [1, 2, 3].map(i => tx({ id: `r${i}`, amount: -495, installGroupId: 'R', installIndex: i, installTotal: 3 }))
    const allDebt = [1, 2, 3].map(i => tx({ id: `d${i}`, amount: 495, installGroupId: 'D', installIndex: i, installTotal: 3 }))
    expect(findRefundSignFixes([...allRefund, ...allDebt]).fixes).toEqual([])
  })

  it('1. taksidi olmayan grupta tahminde bulunmaz', () => {
    const noFirst = brokenGroup().filter(t => t.installIndex !== 1)
    expect(findRefundSignFixes(noFirst).fixes).toEqual([])
  })

  it('borca bağlı ya da çoklu kategorili grupları onarmaz, "elle kontrol" listesine koyar', () => {
    const debt = brokenGroup('D1').map(t => ({ ...t, debtId: 'debt-1' }))
    const split = brokenGroup('S1').map((t, i) => i === 0
      ? { ...t, categorySplits: [{ categoryId: 'c1', amount: -200 }, { categoryId: 'c2', amount: -295 }] }
      : t)
    const scan = findRefundSignFixes([...debt, ...split])
    expect(scan.fixes).toEqual([])
    expect(scan.unresolved.map(u => [u.groupId, u.reason])).toEqual([
      ['D1', 'borca bağlı taksitler'],
      ['S1', 'çoklu kategori payı var'],
    ])
  })

  it('gelir satırlarına ve taksitsiz kayıtlara bakmaz', () => {
    const income = brokenGroup('I1').map(t => ({ ...t, type: 'income' as const }))
    const flat = brokenGroup('F1').map(t => ({ ...t, isInstallment: false }))
    expect(findRefundSignFixes([...income, ...flat]).fixes).toEqual([])
  })

  it('birden çok bozuk grup, borç etkisi büyükten küçüğe sıralanır', () => {
    const small = [
      tx({ id: 's1', amount: -100, installGroupId: 'S', installIndex: 1, installTotal: 2 }),
      tx({ id: 's2', amount: 300, installGroupId: 'S', installIndex: 2, installTotal: 2 }),
    ]
    const { fixes } = findRefundSignFixes([...small, ...brokenGroup()])
    expect(fixes.map(f => [f.groupId, f.debtDelta])).toEqual([['G1', 2970], ['S', 400]])
  })
})
