import { calcBudgetSpent } from './calculations'
import { prevMonth } from './date'
import { toMinor } from './money'
import type { Budget, Category, MonthYear, Transaction } from '@/types'

/* ── Bütçeyi geçmişten öner ──────────────────────────────────────────────────
   Bütçe eklerken "ne kadar yazayım?" sorusunun cevabı: seçilen kategorilerde
   son 3 TAM ayda (içinde bulunulan ay sayılmaz, yarım kalmış olur) ortalama
   ne harcandığı. Harcama bütçe sayfasının kendi hesabıyla (calcBudgetSpent:
   alt kategoriler, bölünmüş işlem payları, onaylı satırlar, TL karşılığı)
   bulunur, yani öneri bütçe çubuğunun ölçtüğüyle aynı şeyi ölçer.

   Defterin ilk işleminden önceki aylar ortalamaya girmez (uygulamayı geçen ay
   kuran birinin ortalaması üçe bölünüp küçülmesin). Ortalama yukarı yuvarlanır:
   1.000'in altı 50'ye, üstü 100'e. Hiç harcama yoksa öneri yok. Saf fonksiyon. */

export interface BudgetSuggestion {
  amount:  number
  average: number
  months:  { my: MonthYear; spent: number }[]
}

const LOOKBACK = 3

export function suggestBudget(
  categoryIds: readonly string[],
  transactions: Transaction[],
  categories: Category[],
  current: MonthYear,
): BudgetSuggestion | null {
  if (categoryIds.length === 0 || transactions.length === 0) return null
  let first = ''
  for (const t of transactions) {
    const d = t.date.slice(0, 7)
    if (!first || d < first) first = d
  }

  const probe: Budget = {
    id: 'suggest', amount: 0, period: 'monthly', rollover: false, alertThreshold: 80,
    categoryId: categoryIds.length === 1 ? categoryIds[0] : JSON.stringify(categoryIds),
  }

  const months: { my: MonthYear; spent: number }[] = []
  let my = current
  for (let i = 0; i < LOOKBACK; i++) {
    my = prevMonth(my)
    const ym = `${my.year}-${String(my.month).padStart(2, '0')}`
    if (ym < first) break
    months.push({ my, spent: calcBudgetSpent(probe, transactions, my, categories) })
  }
  if (months.length === 0) return null

  const totalMinor = months.reduce((s, m) => s + toMinor(m.spent), 0)
  if (totalMinor <= 0) return null
  const average = Math.round(totalMinor / months.length) / 100
  const step = average < 1000 ? 50 : 100
  const amount = Math.ceil(average / step) * step
  return { amount, average, months: months.reverse() }
}
