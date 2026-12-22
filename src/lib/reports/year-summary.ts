import type { Category, Person, Transaction } from '@/types'
import { calcPeriodFlow, excludeFuture, isDebtCollectionTx, isFlowTx, isRealizedInvestmentPnlTx, sumExpenseByKey } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { baseAmount } from '@/lib/utils/fx'
import { toMajor, toMinor } from '@/lib/utils/money'
import { isReconciliation } from '@/lib/utils/reconciliation'
import { pctChange } from '@/lib/utils/period-compare'

/* ── Yıl Özeti ───────────────────────────────────────────────────────────────
   Aylık Özet'in (monthly-summary.ts) yıllık karşılığı, aynı hesap kuralları:
   taksit alım ayına toplu, yalnız gerçekleşenler, mutabakat hariç, "Fon
   getirisi" kapalıyken realize yatırım K/Z hariç. Devam eden yılda geçen yıl
   aynı güne kadar kırpılır. */

export interface YearFlow { income: number; expense: number; net: number; savingsRate: number | null }

export interface YearSummary {
  year: number
  partial: boolean
  current: YearFlow
  /** Geçen yılda hiç kayıt yoksa null: "%100 arttı" denmesin */
  previous: YearFlow | null
  /** 12 ay; gelecekteki aylar 0 ve `future` */
  months: { month: string; income: number; expense: number; future: boolean }[]
  topMonth: { month: string; expense: number } | null
  bestMonth: { month: string; net: number } | null
  avgExpense: number
  categories: { categoryId: string | null; name: string; color: string; amount: number; share: number; change: number | null }[]
  /** En çok ödenen yerler (alıcı, yoksa işyeri) */
  places: { key: string; name: string; amount: number; count: number }[]
  largest: Transaction[]
  txCount: number
}

export function buildYearSummary(
  transactions: Transaction[],
  year: number,
  opts: { categories: Pick<Category, 'id' | 'name' | 'color'>[]; people: Pick<Person, 'id' | 'name'>[]; includeRealizedPnl: boolean; asOf: string },
): YearSummary {
  const { asOf } = opts
  const ledger = excludeFuture(collapseInstallments(transactions), asOf)
    .filter(t => !t.deleted_at && !isReconciliation(t) && (opts.includeRealizedPnl || !isRealizedInvestmentPnlTx(t)))
  const partial = asOf.slice(0, 4) === String(year) && asOf.slice(5, 10) < '12-31'
  const day = partial ? asOf.slice(5, 10) : '12-31'
  const range = (y: number) => ({ from: `${y}-01-01`, to: `${y}-${day}` })
  const within = (t: Transaction, r: { from: string; to: string }) => { const d = t.date.slice(0, 10); return d >= r.from && d <= r.to }
  const flow = (r: { from: string; to: string }): YearFlow => {
    const f = calcPeriodFlow(ledger, r.from, r.to)
    return { ...f, savingsRate: f.income > 0 ? (f.net / f.income) * 100 : null }
  }
  const cur = range(year), prev = range(year - 1)
  const curTxs = ledger.filter(t => within(t, cur))
  const prevTxs = ledger.filter(t => within(t, prev))
  const current = flow(cur)

  const months = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const f = calcPeriodFlow(ledger, `${month}-01`, `${month}-31`)
    return { month, income: f.income, expense: f.expense, future: month > asOf.slice(0, 7) }
  })
  const used = months.filter(m => m.income !== 0 || m.expense !== 0)
  const top = used.filter(m => m.expense > 0).sort((a, b) => b.expense - a.expense)[0]
  // "En çok biriktirdiğin ay" yarım kalan ay olmasın: gideri henüz tamamlanmadı
  const best = used.filter(m => m.month !== asOf.slice(0, 7))
    .map(m => ({ month: m.month, net: toMajor(toMinor(m.income) - toMinor(m.expense)) }))
    .sort((a, b) => b.net - a.net)[0]

  const byCat = sumExpenseByKey(curTxs, t => t.categoryId ?? '')
  const byPrev = sumExpenseByKey(prevTxs, t => t.categoryId ?? '')
  const catById = new Map(opts.categories.map(c => [c.id, c]))
  const catTotal = [...byCat.values()].reduce((s, v) => s + Math.max(0, toMinor(v)), 0)
  const categories = [...byCat].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([id, amount]) => ({
    categoryId: id || null,
    name: catById.get(id)?.name ?? 'Kategorisiz',
    color: catById.get(id)?.color ?? '#8C8C8C',
    amount,
    share: catTotal > 0 ? (toMinor(amount) / catTotal) * 100 : 0,
    change: prevTxs.length ? pctChange(amount, byPrev.get(id) ?? 0) : null,
  }))

  const nameById = new Map(opts.people.map(p => [p.id, p.name]))
  const places = new Map<string, { name: string; minor: number; count: number }>()
  const spend = curTxs.filter(t => t.type === 'expense' && !t.icon && isFlowTx(t, asOf) && !isDebtCollectionTx(t))
  for (const t of spend) {
    const name = (t.recipientId && nameById.get(t.recipientId)) || t.merchant
    if (!name) continue
    const key = name.toLocaleLowerCase('tr-TR')
    const p = places.get(key) ?? { name, minor: 0, count: 0 }
    p.minor += toMinor(baseAmount(t))
    if (t.amount > 0) p.count++
    places.set(key, p)
  }

  const elapsed = partial ? Number(asOf.slice(5, 7)) : 12
  // Kayıtlar yıl ortasında başladıysa boş aylar ortalamayı düşürmesin
  const firstUsed = used.length ? Number(used[0].month.slice(5, 7)) : 1
  return {
    year, partial, current,
    previous: prevTxs.some(t => t.type !== 'transfer') ? flow(prev) : null,
    months,
    topMonth: top ? { month: top.month, expense: top.expense } : null,
    bestMonth: best && best.net > 0 ? best : null,
    avgExpense: toMajor(Math.round(toMinor(current.expense) / Math.max(1, elapsed - firstUsed + 1))),
    categories,
    places: [...places].map(([key, p]) => ({ key, name: p.name, amount: toMajor(p.minor), count: p.count }))
      .filter(p => p.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 5),
    largest: spend.filter(t => t.amount > 0).sort((a, b) => baseAmount(b) - baseAmount(a)).slice(0, 5),
    txCount: curTxs.filter(t => t.type !== 'transfer').length,
  }
}
