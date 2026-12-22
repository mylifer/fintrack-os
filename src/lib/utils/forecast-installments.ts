import type { Transaction } from '@/types'
import { baseAmount } from './fx'
import { toMajor, toMinor } from './money'

/* ── Tahmin aralığına giren taksitler ────────────────────────────────────
   Taksitli bir alım defterde taksit başına ayrı, ileri tarihli satır olarak
   durur (installGroupId ile bağlı). Tahmin bu satırları zaten olay olarak
   sayar; burada aynı satırlar ALIM ALIM toplanır: aralıkta kaç taksit, ne
   kadar, son taksit ne zaman, aralık dışında kaç taksit kalıyor.

   Kapsam: bugünden SONRA, ufuk sonuna kadar (dahil) tarihli, silinmemiş
   taksitli GİDER satırları — tahminin olay kuralıyla aynı aralık. Tutarlar
   ₺ (baseAmount), pozitif büyüklük, kuruş üzerinden toplanır. */

export interface InstallmentPlan {
  groupId: string
  /** Taksit eki atılmış açıklama: "Teknosa (2/6)" → "Teknosa" */
  name: string
  accountId: string
  installTotal: number | null
  /** Aralıktaki ilk ve son taksitin sırası (1 tabanlı) */
  fromIndex: number | null
  toIndex: number | null
  countInRange: number
  totalInRange: number
  nextDate: string
  lastDateInRange: string
  /** Ufuk sonrasına kalan taksit sayısı ve tutarı */
  countAfter: number
  totalAfter: number
}

export interface InstallmentsInRange {
  plans: InstallmentPlan[]
  total: number
  /** Ay ay toplam ('yyyy-MM' → ₺), artan sırada */
  byMonth: { month: string; total: number }[]
}

export const stripInstallmentSuffix = (d: string) => d.replace(/\s*\(\s*\d+\s*\/\s*\d+\s*\)\s*$/, '').trim()

export function installmentsInRange(
  transactions: readonly Transaction[],
  todayStr: string,
  horizonEnd: string,
): InstallmentsInRange {
  type Acc = { rows: Transaction[] }
  const groups = new Map<string, Acc>()
  for (const t of transactions) {
    if (t.deleted_at || !t.isInstallment || !t.installGroupId || t.type !== 'expense') continue
    const d = t.date.slice(0, 10)
    if (d <= todayStr) continue
    const g = groups.get(t.installGroupId) ?? { rows: [] }
    g.rows.push(t)
    groups.set(t.installGroupId, g)
  }

  const plans: InstallmentPlan[] = []
  const monthMinor = new Map<string, number>()
  let totalMinor = 0
  for (const [groupId, { rows }] of groups) {
    const inRange = rows.filter(t => t.date.slice(0, 10) <= horizonEnd)
      .sort((a, b) => a.date.localeCompare(b.date))
    if (inRange.length === 0) continue
    const after = rows.filter(t => t.date.slice(0, 10) > horizonEnd)
    const minor = (list: Transaction[]) => list.reduce((s, t) => s + Math.abs(toMinor(baseAmount(t))), 0)
    const inMinor = minor(inRange)
    totalMinor += inMinor
    for (const t of inRange) {
      const m = t.date.slice(0, 7)
      monthMinor.set(m, (monthMinor.get(m) ?? 0) + Math.abs(toMinor(baseAmount(t))))
    }
    const first = inRange[0], last = inRange.at(-1)!
    plans.push({
      groupId,
      name: stripInstallmentSuffix(first.description || first.merchant || '') || 'Taksitli alım',
      accountId: first.accountId,
      installTotal: first.installTotal ?? null,
      fromIndex: first.installIndex ?? null,
      toIndex: last.installIndex ?? null,
      countInRange: inRange.length,
      totalInRange: toMajor(inMinor),
      nextDate: first.date.slice(0, 10),
      lastDateInRange: last.date.slice(0, 10),
      countAfter: after.length,
      totalAfter: toMajor(minor(after)),
    })
  }

  plans.sort((a, b) => b.totalInRange - a.totalInRange || a.nextDate.localeCompare(b.nextDate))
  const byMonth = [...monthMinor.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([month, m]) => ({ month, total: toMajor(m) }))
  return { plans, total: toMajor(totalMinor), byMonth }
}
