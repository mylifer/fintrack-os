import { describe, it, expect } from 'vitest'
import type { Budget, Category, Transaction } from '@/types'
import { budgetPace } from './budget-pace'
import { calcBudgetSpent } from './calculations'

const cats = [{ id: 'market', name: 'Market', scope: 'expense' } as Category]
const budget: Budget = { id: 'b', categoryId: 'market', amount: 3000, period: 'monthly', rollover: false, alertThreshold: 80 }
const my = { year: 2026, month: 11 }

const tx = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: crypto.randomUUID(), type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: 'a',
  categoryId: 'market', description: 'x', date, createdAt: '', updatedAt: '', ...extra,
} as Transaction)

const pace = (txs: Transaction[], asOf: string) =>
  budgetPace(budget, calcBudgetSpent(budget, txs, my, cats), budget.amount, txs, cats, my, asOf)

describe('budgetPace', () => {
  // 10 günde 10 × 150 ₺ = 1.500 ₺ (limitin yarısı, eşik altında). Günde 150 ₺
  // sürerse ay sonu ~4.500 ₺.
  const steady = Array.from({ length: 10 }, (_, i) => tx(`2026-11-${String(i + 1).padStart(2, '0')}`, 150))

  it('düzenli harcama bu hızla limiti aşacaksa tahmin verir', () => {
    const p = pace(steady, '2026-11-10')!
    // hız en büyük kalem hariç: 1.350 / 10 gün = 135 ₺/gün → 1.500 + 135 × 20 (Kasım 30 gün)
    expect(p.projected).toBe(4200)
    expect(p.overBy).toBe(1200)
  })

  it('ayda bir ödenen büyük kalem (kira gibi) hızı şişirmez', () => {
    const txs = [tx('2026-11-02', 2000), tx('2026-11-05', 50), tx('2026-11-08', 60), tx('2026-11-09', 40)]
    // spent 2.150; hız (150) / 10 = 15 ₺/gün → ~2.465: limit altı
    expect(pace(txs, '2026-11-10')).toBeNull()
  })

  it('ayın ilk haftası, 3 kalemden az ve sınırda (%5 içinde) aşımda uyarı yok', () => {
    expect(pace(steady.slice(0, 5), '2026-11-05')).toBeNull()
    expect(pace([tx('2026-11-02', 900), tx('2026-11-09', 900)], '2026-11-10')).toBeNull()
    // 3.000 × 1,05 = 3.150 sınırı: ay sonu ~3.100 ₺ (limit üstü ama sınır içinde)
    const days = (amount: number) => Array.from({ length: 10 }, (_, i) => tx(`2026-11-${String(i + 1).padStart(2, '0')}`, amount))
    expect(pace(days(110), '2026-11-10')).toBeNull()               // 1.100 + 99 × 20 = 3.080
    expect(pace(days(120), '2026-11-10')?.projected).toBe(3360)     // 1.200 + 108 × 20
  })

  it('geçmiş ay, zaten aşılmış ya da başka kategori: null', () => {
    expect(pace(steady, '2026-12-10')).toBeNull()
    const over = [...steady, tx('2026-11-10', 2000)]
    expect(pace(over, '2026-11-10')).toBeNull()
    expect(pace(steady.map(t => ({ ...t, categoryId: 'other' })), '2026-11-10')).toBeNull()
  })

  it('onay bekleyen kayıtlar hıza girmez', () => {
    const pending = steady.map(t => ({ ...t, approvalStatus: 'pending' as const }))
    expect(pace(pending, '2026-11-10')).toBeNull()
  })
})
