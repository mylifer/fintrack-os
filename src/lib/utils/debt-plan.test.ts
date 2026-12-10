import { describe, it, expect } from 'vitest'
import { buildPaymentPlan } from './debt-plan'

/* ────────────────────────────────────────────────────────────────────────
   Borçlar sayfası ödeme planı — ödeme denetimi #10
   Tutarlar kuruş üzerinden toplanır; ondalık sayı birikimi ve 0,005
   toleransı yok.
──────────────────────────────────────────────────────────────────────── */

const base = { totalAmount: 30_000, paidAmount: 0, startDate: '2026-09-15', monthlyPayment: 5_000, totalInstallments: 6 }

describe('buildPaymentPlan', () => {
  it('ödenen tutarı taksitlere kümülatif dağıtır', () => {
    const rows = buildPaymentPlan({ ...base, paidAmount: 7_500 }, '2026-10-20')
    expect(rows.map(r => [r.date, r.amount, r.status])).toEqual([
      ['2026-09-15', 5_000, 'paid'],
      ['2026-10-15', 5_000, 'partial'],
      ['2026-11-15', 5_000, 'pending'],
      ['2026-12-15', 5_000, 'pending'],
      ['2027-01-15', 5_000, 'pending'],
      ['2027-02-15', 5_000, 'pending'],
    ])
  })

  it('ödenmemiş geçmiş taksit gecikmiştir, bugünkü değil', () => {
    const rows = buildPaymentPlan(base, '2026-10-15')
    expect(rows.slice(0, 3).map(r => r.status)).toEqual(['overdue', 'pending', 'pending'])
  })

  it('kuruşlu taksitlerde birikim kayması olmadan tam ödenmiş sayar', () => {
    // 10 × 0,10 + 0,20 ondalık toplamda 1,2000000000000002 olur
    const rows = buildPaymentPlan(
      { totalAmount: 1.2, paidAmount: 1.2, startDate: '2026-01-10', monthlyPayment: 0.1, totalInstallments: 11 },
      '2026-12-01',
    )
    expect(rows).toHaveLength(11)
    expect(rows[10].amount).toBe(0.2)
    expect(rows.every(r => r.status === 'paid')).toBe(true)
  })

  it('son taksit kalan tutara küçülür; taksit sayısı yoksa tutardan bulunur', () => {
    const rows = buildPaymentPlan({ ...base, totalAmount: 28_000.5, totalInstallments: undefined }, '2026-09-01')
    expect(rows).toHaveLength(6)
    expect(rows[5].amount).toBe(3_000.5)
  })

  it('aylık taksit yoksa plan yok', () => {
    expect(buildPaymentPlan({ ...base, monthlyPayment: undefined })).toEqual([])
  })
})
