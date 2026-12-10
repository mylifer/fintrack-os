'use client'

import Link from 'next/link'
import { useCategoryStore } from '@/store'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { formatCurrency } from '@/lib/utils/currency'
import { formatMonthYear, currentMonthYear } from '@/lib/utils/date'
import { resolveBudgetCategories, topLevelBudgets } from '@/lib/utils/calculations'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { BudgetStatus, BudgetWithSpent, MonthYear } from '@/types'

/* ── Bütçeler, telefon görünümü (Ara 2026 mobil yeniden tasarım, yön B) ──────
   Masaüstündeki büyük kart listesi telefonda her bütçe için ~250 px yer
   tutuyordu. Burada üstte tek "kalan" kartı, altında iki sütunlu halka
   ızgarası: bir bakışta hangi bütçenin dolduğu görünür. Halkaya dokunmak
   bütçe detayına götürür (düzenleme ve silme orada). */

const RING: Record<BudgetStatus, string> = {
  ok:       '#16a34a',
  warning:  '#f59e0b',
  exceeded: '#dc2626',
}

export function MobileBudgetSummary({ budgets, period }: { budgets: BudgetWithSpent[]; period: MonthYear }) {
  // İç içe bütçeler (Yemek ⊃ Restoran) bir kez sayılır: üst bütçe altı kapsar.
  const categories = useCategoryStore(s => s.categories)
  const top   = topLevelBudgets(budgets, categories)
  const spent = top.reduce((s, b) => s + toMinor(b.spent), 0)
  const limit = top.reduce((s, b) => s + toMinor(b.limit), 0)
  const left  = limit - spent
  const pct   = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0
  const cur   = currentMonthYear()
  const isCurrent = period.year === cur.year && period.month === cur.month
  const now = new Date()
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate()
  const over = left < 0
  return (
    <div className="rounded-2xl border border-border bg-card p-4" data-testid="mobile-budget-summary">
      <p className="text-sm text-muted-foreground">
        {formatMonthYear(period)}{isCurrent ? ` · ${daysLeft} gün kaldı` : ''}
      </p>
      <p className="mt-0.5 text-2xl font-bold tabular-nums text-foreground">
        {formatCurrency(toMajor(Math.abs(left)), 'TRY')}{' '}
        <span className={`text-base font-medium ${over ? 'text-destructive' : 'text-muted-foreground'}`}>{over ? 'aşım' : 'kaldı'}</span>
      </p>
      <div className="mt-3 h-2 rounded-full bg-secondary overflow-hidden" aria-hidden>
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: over ? RING.exceeded : pct >= 80 ? RING.warning : RING.ok }}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground tabular-nums">
        {formatCurrency(toMajor(spent), 'TRY')} / {formatCurrency(toMajor(limit), 'TRY')} harcandı
      </p>
    </div>
  )
}

export function BudgetRingGrid({ budgets }: { budgets: BudgetWithSpent[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3" data-testid="budget-rings">
      {budgets.map(b => <li key={b.id}><BudgetRing b={b} /></li>)}
    </ul>
  )
}

function BudgetRing({ b }: { b: BudgetWithSpent }) {
  const categories = useCategoryStore(s => s.categories)
  const { cats, label } = resolveBudgetCategories(b, categories)
  const cat = cats[0]
  const pct = Math.round(b.percentUsed)
  const r = 26
  const len = 2 * Math.PI * r
  const fill = (Math.min(pct, 100) / 100) * len
  return (
    <Link
      href={`/budgets/${b.id}`}
      aria-label={`${label}: %${pct}, ${formatCurrency(b.spent, 'TRY')} / ${formatCurrency(b.limit, 'TRY')}`}
      className="h-full flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-3 py-4 text-center active:bg-secondary/60"
    >
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="7" className="stroke-secondary" />
        {fill > 0 && (
          <circle
            cx="32" cy="32" r={r} fill="none" stroke={RING[b.status]} strokeWidth="7" strokeLinecap="round"
            strokeDasharray={`${fill} ${len}`} transform="rotate(-90 32 32)"
          />
        )}
        <text x="32" y="37" textAnchor="middle" fontSize="13" fontWeight="700" className="fill-foreground">%{pct}</text>
      </svg>
      <span className="flex items-center gap-1.5 max-w-full min-w-0">
        {cat && <CategoryIcon icon={cat.icon} color={cat.color} size={14} />}
        <span className="text-sm font-semibold text-foreground truncate">{label}</span>
      </span>
      <span className={`text-xs tabular-nums ${b.status === 'exceeded' ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
        {formatCurrency(b.spent, 'TRY')} / {formatCurrency(b.limit, 'TRY')}
      </span>
    </Link>
  )
}
