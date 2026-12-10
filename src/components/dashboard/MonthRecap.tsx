'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import { Modal } from '@/components/ui/Modal'
import { buttonVariants } from '@/components/ui/button'
import {
  useBudgetStore, useCategoryStore, useSettingsStore, useTransactionStore, useWorkspaceStore,
} from '@/store'
import { buildMonthlySummary } from '@/lib/utils/monthly-summary'
import { collapseInstallments } from '@/lib/utils/installments'
import { enrichBudget, isMonthlyCategoryBudget } from '@/lib/utils/calculations'
import { formatCurrency } from '@/lib/utils/currency'
import { formatMonthYear, prevMonth, today } from '@/lib/utils/date'
import { recapKey, recapMonthFor, recapStorageKey } from '@/lib/utils/month-recap'
import { cn } from '@/lib/utils'
import type { MonthYear } from '@/types'

function readLastShown(workspaceId: string | null): string | null {
  if (typeof window === 'undefined') return null
  try { return localStorage.getItem(recapStorageKey(workspaceId)) } catch { return null }
}

/** Yeni ayın ilk günlerinde, ana sayfada geçen ayın tek ekranlık özeti
 *  (bkz. month-recap.ts — ne zaman gösterileceği orada). */
export function MonthRecap() {
  const txReady      = useTransactionStore(s => s.ready)
  const transactions = useTransactionStore(s => s.transactions)
  const workspaceId  = useWorkspaceStore(s => s.activeId)
  const [dismissed, setDismissed] = useState<string | null>(null)

  const month = useMemo(
    () => (txReady ? recapMonthFor(today(), readLastShown(workspaceId), transactions) : null),
    [txReady, transactions, workspaceId],
  )
  const open = !!month && dismissed !== `${workspaceId}:${recapKey(month)}`

  const close = () => {
    if (!month) return
    try { localStorage.setItem(recapStorageKey(workspaceId), recapKey(month)) } catch { /* özel mod: bir kez daha gösterilir */ }
    setDismissed(`${workspaceId}:${recapKey(month)}`)
  }

  if (!month) return null
  return (
    <Modal open={open} onClose={close} title={`${formatMonthYear(month)} özeti`} size="md">
      <RecapBody month={month} onClose={close} />
    </Modal>
  )
}

function RecapBody({ month, onClose }: { month: MonthYear; onClose: () => void }) {
  const transactions = useTransactionStore(s => s.transactions)
  const categories   = useCategoryStore(s => s.categories)
  const budgets      = useBudgetStore(useShallow(s => s.budgets))
  const includePnl   = useSettingsStore(s => s.includeFundGain)

  const s = useMemo(
    () => buildMonthlySummary(transactions, month, categories, { includeRealizedPnl: includePnl, asOf: today() }),
    [transactions, month, categories, includePnl],
  )
  const budgetResult = useMemo(() => {
    const ledger = collapseInstallments(transactions)
    const list = budgets.filter(isMonthlyCategoryBudget).map(b => enrichBudget(b, ledger, month, categories))
    return { total: list.length, kept: list.filter(b => b.status !== 'exceeded').length }
  }, [budgets, transactions, month, categories])

  const cur = s.current, prev = s.previous
  const prevName = formatMonthYear(prevMonth(month)).split(' ')[0]
  const expenseChange = prev.expense > 0 ? ((cur.expense - prev.expense) / prev.expense) * 100 : null
  const top = s.categories.slice(0, 3)

  return (
    <div className="flex flex-col gap-5 px-6 py-5 overflow-y-auto overflow-x-hidden">
      {/* Alt alta satırlar: eksi işaretli büyük tutar yan yana üç kutuya sığmıyordu */}
      <div className="flex flex-col divide-y divide-border rounded-xl border border-border">
        <Stat label="Gelir" value={cur.income} cls="text-green-600" />
        <Stat label="Gider" value={cur.expense} cls="text-destructive" />
        <Stat label="Net" value={cur.net} cls={cur.net >= 0 ? 'text-green-600' : 'text-destructive'} signed />
      </div>

      <ul className="flex flex-col gap-1.5 text-sm">
        {cur.savingsRate !== null && (
          <li>
            {cur.savingsRate >= 0
              ? <>Gelirinin <b className="tabular-nums text-green-600">%{Math.round(cur.savingsRate)}</b> kadarını biriktirdin.</>
              : <>Gelirinden <b className="tabular-nums text-destructive">%{Math.abs(Math.round(cur.savingsRate))}</b> daha fazla harcadın.</>}
          </li>
        )}
        {expenseChange !== null && Math.abs(expenseChange) >= 1 && (
          <li>
            {prevName} ayına göre <b className={cn('tabular-nums', expenseChange > 0 ? 'text-destructive' : 'text-green-600')}>%{Math.abs(Math.round(expenseChange))} {expenseChange > 0 ? 'daha fazla' : 'daha az'}</b> harcadın.
          </li>
        )}
        {budgetResult.total > 0 && (
          <li>{budgetResult.total} bütçenin <b className="tabular-nums">{budgetResult.kept}</b> tanesi tuttu.</li>
        )}
      </ul>

      {top.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-xs font-medium text-muted-foreground">En çok harcadığın yerler</div>
          {top.map(c => (
            <div key={c.categoryId ?? 'none'} className="flex items-center gap-2 text-sm">
              <span className="size-2.5 rounded-full shrink-0" style={{ background: c.color }} />
              <span className="flex-1 truncate">{c.name}</span>
              <span className="tabular-nums font-medium">{formatCurrency(c.amount)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} className={buttonVariants({ variant: 'outline', className: 'rounded-xl' })}>Kapat</button>
        <Link href="/reports/monthly" onClick={onClose} className={buttonVariants({ className: 'rounded-xl' })}>Ayrıntılı rapor</Link>
      </div>
    </div>
  )
}

function Stat({ label, value, cls, signed }: { label: string; value: number; cls: string; signed?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={cn('text-base font-semibold tabular-nums', cls)}>
        {signed && value > 0 ? '+' : ''}{formatCurrency(value)}
      </span>
    </div>
  )
}
