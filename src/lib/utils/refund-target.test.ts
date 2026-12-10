import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { refundTarget } from './refund-target'

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 1000, currency: 'TRY', date: '2026-08-16',
  accountId: 'kart', description: 'Telefon', isInstallment: false,
  createdAt: '2026-08-16T00:00:00.000Z', updatedAt: '2026-08-16T00:00:00.000Z',
  ...over,
})

// 6.000 TL'lik 6 taksitli alım
const group = Array.from({ length: 6 }, (_, i) => tx({
  id: `g${i + 1}`, amount: 1000, isInstallment: true, installGroupId: 'G', installIndex: i + 1, installTotal: 6,
}))

describe('refundTarget — İade İşle', () => {
  it('taksitli alımda tam iade grubun toplamıdır ve 1. taksite bağlanır', () => {
    const r = refundTarget(group[2], group)
    expect(r.anchor.id).toBe('g1')
    expect(r.total).toBe(6000)
    expect(r.remaining).toBe(6000)
    expect(r.installments).toBe(6)
  })

  it('sınır grup düzeyinde: herhangi bir taksite bağlı iadeler düşülür', () => {
    const refunds = [
      tx({ id: 'r1', amount: -1500, refundOfId: 'g1' }),
      tx({ id: 'r2', amount: -1000, refundOfId: 'g3' }),   // eski davranışla 3. taksite bağlanmış
      tx({ id: 'r3', amount: -999, refundOfId: 'g4', deleted_at: '2026-09-01T00:00:00.000Z' }),
    ]
    const r = refundTarget(group[4], [...group, ...refunds])
    expect(r.refunded).toBe(2500)
    expect(r.remaining).toBe(3500)
  })

  it('toplam kuruş üzerinden, fazla iade kalanı eksiye düşürmez', () => {
    const odd = [0.1, 0.2, 0.3].map((a, i) => tx({
      id: `k${i + 1}`, amount: a, isInstallment: true, installGroupId: 'K', installIndex: i + 1,
    }))
    expect(refundTarget(odd[0], odd).total).toBe(0.6)
    const over = [...odd, tx({ id: 'r', amount: -5, refundOfId: 'k1' })]
    expect(refundTarget(odd[1], over).remaining).toBe(0)
  })

  it('tekil alım kendi tutarı ve kendi iadeleriyle', () => {
    const single = tx({ id: 's', amount: 250.5 })
    const r = refundTarget(single, [single, tx({ id: 'r', amount: -50.25, refundOfId: 's' })])
    expect(r.anchor.id).toBe('s')
    expect(r.installments).toBe(0)
    expect(r.remaining).toBe(200.25)
  })

  it('bölünmüş taksitli alımın payları grubun toplamı üzerinden', () => {
    const split = [
      tx({ id: 'p1', amount: 300, isInstallment: true, installGroupId: 'P', installIndex: 1,
        categorySplits: [{ categoryId: 'a', amount: 200 }, { categoryId: 'b', amount: 100 }] }),
      tx({ id: 'p2', amount: 300, isInstallment: true, installGroupId: 'P', installIndex: 2,
        categorySplits: [{ categoryId: 'a', amount: 200 }, { categoryId: 'b', amount: 100 }] }),
    ]
    expect(refundTarget(split[1], split).splits).toEqual([
      { categoryId: 'a', amount: 400 }, { categoryId: 'b', amount: 200 },
    ])
  })
})
