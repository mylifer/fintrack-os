'use client'

import { useMemo, useState } from 'react'
import { Card } from '@/components/ui/card'
import { useAccountStore } from '@/store'
import { installmentsInRange } from '@/lib/utils/forecast-installments'
import { formatCurrency, formatCompact } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import type { ForecastMode } from '@/lib/utils/forecast'
import type { Transaction } from '@/types'

const INITIAL = 8

/** Tahmin aralığına düşen taksitler, alım alım (bkz. forecast-installments.ts).
 *  Tutarlar tahmindeki olaylarla aynı satırlardan gelir; ayrıca gösterilir ki
 *  "önümüzdeki aylarda hangi alımların taksidi var" tek bakışta görülsün. */
export function InstallmentsCard({ transactions, todayStr, horizonEnd, mode }: {
  transactions: Transaction[]
  todayStr: string
  horizonEnd: string
  mode: ForecastMode
}) {
  const accounts = useAccountStore(s => s.accounts)
  const { plans, total, byMonth } = useMemo(
    () => installmentsInRange(transactions, todayStr, horizonEnd),
    [transactions, todayStr, horizonEnd],
  )
  const [showAll, setShowAll] = useState(false)
  if (plans.length === 0) return null

  const nameOf = (id: string) => accounts.find(a => a.id === id)?.name ?? ''
  const shown = showAll ? plans : plans.slice(0, INITIAL)
  const maxMonth = Math.max(...byMonth.map(m => m.total))

  return (
    <Card className="overflow-hidden gap-0 py-0" data-testid="forecast-installments">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-4 border-b border-border/50">
        <span className="text-sm font-semibold text-foreground/90">Aralıktaki taksitler</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {plans.length} alım · {formatDate(horizonEnd)} tarihine kadar{' '}
          <span className="font-semibold text-destructive">{formatCurrency(total)}</span>
        </span>
      </div>

      {/* Ay ay taksit yükü: dikey satırlar (Aylık Etki kartıyla aynı). Önce
          yatay şeritti; dar sütunda 12 ay sığmayıp yana kaydırma istiyordu
          (kullanıcı, Ara 2026: yatay kaydırma olmasın). */}
      <div className="px-3 py-2 border-b border-border/50 gap-x-4 sm:columns-2" data-testid="forecast-installment-months">
        {byMonth.map(m => (
          <div key={m.month} className="flex h-8 min-w-0 break-inside-avoid items-center gap-3 px-2 text-sm">
            <span className="w-16 flex-shrink-0 text-xs font-medium text-muted-foreground capitalize whitespace-nowrap">{formatDate(`${m.month}-01`, 'MMM yy')}</span>
            <span className="flex-1 min-w-6 h-1.5 rounded-full bg-secondary overflow-hidden">
              <span className="block h-full rounded-full bg-destructive/70" style={{ width: `${maxMonth > 0 ? (m.total / maxMonth) * 100 : 0}%` }} />
            </span>
            <span className="flex-shrink-0 text-right font-medium tabular-nums whitespace-nowrap">{formatCompact(m.total)}</span>
          </div>
        ))}
      </div>

      <ul className="divide-y divide-border/50">
        {shown.map(p => {
          const perInstallment = p.countInRange > 0 ? p.totalInRange / p.countInRange : 0
          const range = p.fromIndex && p.toIndex
            ? `taksit ${p.fromIndex === p.toIndex ? p.fromIndex : `${p.fromIndex}–${p.toIndex}`}${p.installTotal ? ` / ${p.installTotal}` : ''}`
            : `${p.countInRange} taksit`
          return (
            <li key={p.groupId} className="flex items-start justify-between gap-4 px-5 py-3" data-testid="forecast-installment">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{p.name}</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {[nameOf(p.accountId), range, `sıradaki ${formatDate(p.nextDate, 'd MMM')}`].filter(Boolean).join(' · ')}
                </div>
                {p.countAfter > 0 && (
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Aralıktan sonra {p.countAfter} taksit daha: {formatCurrency(p.totalAfter)}
                  </div>
                )}
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-semibold tabular-nums">{formatCurrency(p.totalInRange)}</div>
                <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                  {p.countInRange} × {formatCurrency(perInstallment)}
                </div>
              </div>
            </li>
          )
        })}
      </ul>

      {(plans.length > INITIAL || mode === 'cash') && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-border/50">
          {mode === 'cash'
            ? <span className="text-xs text-muted-foreground">Kart taksitleri nakitten kart ödemesiyle çıkar; bu kapsamda bakiyeye ayrıca eklenmez.</span>
            : <span />}
          {plans.length > INITIAL && (
            <button type="button" onClick={() => setShowAll(v => !v)} className="text-xs font-medium text-primary hover:underline">
              {showAll ? 'Daha az göster' : `Tümünü göster (${plans.length})`}
            </button>
          )}
        </div>
      )}
    </Card>
  )
}
