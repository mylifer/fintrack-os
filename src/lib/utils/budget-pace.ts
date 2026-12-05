import type { Budget, Category, MonthYear, Transaction } from '@/types'
import { expandByCategory } from './categorySplits'
import { expandCategoryIds, getBudgetCategoryIds, isFlowTx, isTotalBudget } from './calculations'
import { baseAmount } from './fx'
import { monthRange } from './date'
import { toMajor, toMinor } from './money'

/* ── Bütçe gidişatı ──────────────────────────────────────────────────────
   Bütçe uyarısı ancak eşik geçilince geliyordu; ay ortasında "bu hızla
   gidersen ay sonunda aşacaksın" demek daha erken uyarır.

   Tahmin = harcanan + günlük hız × kalan gün. Günlük hız, ayın EN BÜYÜK tek
   kalemi çıkarılarak hesaplanır: kira, okul taksiti gibi ayda bir ödenen
   büyük gider hıza katılırsa (5. günde 10.000 ₺ → günde 2.000 ₺) her ay
   sahte bir aşım uyarısı üretirdi.

   Uyarı ancak tahmin güvenilirse verilir:
   • ayın en az 7. günü (ilk günlerin hızı gürültü),
   • ay içinde en az 3 ayrı harcama (tek-iki kalemden hız çıkmaz),
   • tahmin limiti %5'ten fazla aşıyor (sınırda dalgalanma bildirim olmasın). */

export const PACE_MIN_DAY = 7
export const PACE_MIN_TXS = 3
export const PACE_MARGIN = 1.05

export interface BudgetPace {
  /** Ay sonunda tahmini harcama (₺, tam sayıya yuvarlı) */
  projected: number
  /** Tahmini aşım: projected − limit */
  overBy: number
}

/** Bütçenin bu ayki harcama kalemleri (₺, kuruş) — calcBudgetSpent ile aynı süzgeç. */
function budgetItems(budget: Budget, ledger: readonly Transaction[], from: string, to: string, categories: Category[], asOf: string): number[] {
  const inRange = (t: Transaction) => { const d = t.date.slice(0, 10); return d >= from && d <= to }
  if (isTotalBudget(budget)) {
    return ledger.filter(t => t.type === 'expense' && inRange(t) && isFlowTx(t, asOf)).map(t => toMinor(baseAmount(t)))
  }
  const ids = expandCategoryIds(getBudgetCategoryIds(budget), categories)
  return expandByCategory(ledger)
    .filter(t => t.type === 'expense' && t.categoryId !== undefined && ids.has(t.categoryId) && inRange(t) && isFlowTx(t, asOf))
    .map(t => toMinor(baseAmount(t)))
}

/**
 * Bütçe bu hızla ay sonunda aşılacak mı? Aşılmayacaksa ya da tahmin güvenilir
 * değilse null. `spent` ve `limit` bütçe kartıyla aynı değerlerdir
 * (BudgetWithSpent) — tahmin onların üstüne kurulur.
 */
export function budgetPace(
  budget: Budget,
  spent: number,
  limit: number,
  ledger: readonly Transaction[],
  categories: Category[],
  my: MonthYear,
  asOf: string,
): BudgetPace | null {
  if (limit <= 0 || spent >= limit) return null
  const { from, to } = monthRange(my)
  if (asOf < from || asOf >= to) return null   // yalnız devam eden ay
  const day = Number(asOf.slice(8, 10))
  if (day < PACE_MIN_DAY) return null
  const daysInMonth = Number(to.slice(8, 10))

  const items = budgetItems(budget, ledger, from, asOf, categories, asOf).filter(m => m > 0)
  if (items.length < PACE_MIN_TXS) return null
  const largest = Math.max(...items)
  const spread = items.reduce((s, m) => s + m, 0) - largest
  const daily = spread / day
  const projectedMinor = toMinor(spent) + Math.round(daily * (daysInMonth - day))
  if (projectedMinor <= toMinor(limit) * PACE_MARGIN) return null
  const projected = Math.round(toMajor(projectedMinor))
  return { projected, overBy: Math.round(projected - limit) }
}
