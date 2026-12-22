'use client'

import { useMemo, useState } from 'react'
import { Card } from '@/components/ui/card'
import { useAccountStore } from '@/store'
import { installmentEnds } from '@/lib/utils/installment-ends'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import type { Transaction } from '@/types'

const INITIAL = 6
const monthName = (m: string) => formatDate(`${m}-01`, 'MMMM yyyy')

/** "Taksitlerin ne zaman bitiyor?" — ay ay biten alımlar ve sonraki aydan
 *  itibaren düşen yük (bkz. installment-ends.ts). Süre seçiminden bağımsız. */
export function InstallmentEndsCard({ transactions, todayStr }: { transactions: Transaction[]; todayStr: string }) {
  const accounts = useAccountStore(s => s.accounts)
  const { months, count, leftTotal, firstLoad } = useMemo(() => installmentEnds(transactions, todayStr), [transactions, todayStr])
  const [showAll, setShowAll] = useState(false)
  if (!months.length) return null
  const shown = showAll ? months : months.slice(0, INITIAL)
  const nameOf = (id: string) => accounts.find(a => a.id === id)?.name

  return (
    <Card className="overflow-hidden gap-0 py-0" data-testid="installment-ends">
      <div className="px-5 py-4 border-b border-border/50">
        <div className="text-sm font-semibold text-foreground/90">Taksitlerin ne zaman bitiyor?</div>
        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          {count} alım, kalan {formatCurrency(leftTotal)}. Sıradaki ay yükün {formatCurrency(firstLoad)}; son taksit {monthName(months.at(-1)!.month)}.
        </div>
      </div>
      <ul className="divide-y divide-border/50">
        {shown.map(m => (
          <li key={m.month} className="px-5 py-3 grid gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]" data-testid="installment-end-month">
            <div className="min-w-0">
              <div className="text-sm font-medium">
                <span className="capitalize">{monthName(m.month)}</span>: {m.ends.length} taksit bitiyor
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                Sonra ayda <span className="font-semibold text-green-600">{formatCurrency(m.relief)}</span> rahatlıyorsun
                {m.loadAfter > 0 ? ` · ${formatDate(`${m.reliefMonth}-01`, 'MMMM')} yükü ${formatCurrency(m.loadAfter)}` : ' · taksidin kalmıyor'}
              </div>
            </div>
            <ul className="flex flex-col gap-1 min-w-0">
              {m.ends.map(e => (
                <li key={e.groupId} className="flex items-baseline gap-2 text-sm min-w-0">
                  <span className="truncate">{e.name}</span>
                  <span className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap">
                    {[nameOf(e.accountId), `${e.left} taksit kaldı`].filter(Boolean).join(' · ')}
                  </span>
                  <span className="ml-auto pl-2 tabular-nums whitespace-nowrap">{formatCurrency(e.monthly)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {months.length > INITIAL && (
        <div className="px-5 py-3 border-t border-border/50">
          <button type="button" onClick={() => setShowAll(v => !v)} className="text-xs font-medium text-primary hover:underline">
            {showAll ? 'Daha az göster' : `Tüm ayları göster (${months.length})`}
          </button>
        </div>
      )}
    </Card>
  )
}
