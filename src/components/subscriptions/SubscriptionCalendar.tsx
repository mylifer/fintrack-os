'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { RecurringTransaction } from '@/types'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { SubscriptionLogo } from './SubscriptionLogo'
import type { SubscriptionGroup } from '@/lib/utils/subscriptions'
import { addMonthsAnchored, subscriptionCalendarMonth, untilLabel, type SubscriptionCalendarItem } from '@/lib/utils/subscription-renewals'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { sumBy } from '@/lib/utils/money'

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']

const shift = (month: string, n: number) => addMonthsAnchored(`${month}-01`, n, 1).slice(0, 7)

/** Ay ızgarası: Pazartesi başlar, baş ve sondaki boşluklar null. */
function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7
  const total = new Date(y, m, 0).getDate()
  const cells: (string | null)[] = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= total; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  return cells
}

interface Props {
  groups: readonly SubscriptionGroup[]
  recurring: readonly RecurringTransaction[]
  todayStr: string
}

/** Yenileme takvimi: solda ay ızgarası, sağda (telefonda altta) o ayın listesi.
 *  Güne dokununca liste o güne iner. Bu ayda bekleyen yenileme kalmadıysa
 *  takvim gelecek ayla açılır. */
export function SubscriptionCalendar({ groups, recurring, todayStr }: Props) {
  const thisMonth = todayStr.slice(0, 7)
  const [picked, setPicked] = useState<string | null>(null)
  const [day, setDay] = useState<string | null>(null)

  const openMonth = useMemo(() => {
    const left = subscriptionCalendarMonth(groups, recurring, thisMonth, todayStr).some(i => i.kind !== 'paid')
    return left ? thisMonth : shift(thisMonth, 1)
  }, [groups, recurring, thisMonth, todayStr])
  const month = picked ?? openMonth

  const items = useMemo(
    () => subscriptionCalendarMonth(groups, recurring, month, todayStr),
    [groups, recurring, month, todayStr],
  )
  const byDay = useMemo(() => {
    const m = new Map<string, SubscriptionCalendarItem[]>()
    for (const i of items) m.set(i.date, [...(m.get(i.date) ?? []), i])
    return m
  }, [items])
  const groupByKey = useMemo(() => new Map(groups.map(g => [g.key, g])), [groups])

  const go = (n: number) => { setPicked(shift(month, n)); setDay(null) }
  const waiting = items.filter(i => i.kind !== 'paid')
  // Bekleyenler üstte: ay sonunda liste ödenmişlerle başlamasın
  const shown = day ? byDay.get(day) ?? [] : [...waiting, ...items.filter(i => i.kind === 'paid')]

  return (
    <Card className="gap-0 py-0 overflow-hidden" data-testid="subscription-calendar">
      <CardHeader className="flex flex-row items-center justify-between gap-3 pl-4 pr-2 sm:px-5 py-3 border-b border-border/50">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-foreground/90 whitespace-nowrap">Yenileme takvimi</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {waiting.length > 0
              ? `${waiting.length} yenileme · ${formatCurrency(sumBy(waiting, i => i.amountTry))}`
              : 'Beklenen yenileme yok'}
          </div>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <Step label="Önceki ay" onClick={() => go(-1)}><ChevronLeft size={16} /></Step>
          <span className="text-sm font-medium text-foreground w-24 text-center whitespace-nowrap" aria-live="polite" data-testid="subscription-calendar-month">
            {formatDate(`${month}-01`, 'MMMM yyyy')}
          </span>
          <Step label="Sonraki ay" onClick={() => go(1)}><ChevronRight size={16} /></Step>
        </div>
      </CardHeader>

      <CardContent className="p-0 grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="p-2 sm:p-4 lg:border-r border-border/50">
          <div className="grid grid-cols-7">
            {WEEKDAYS.map(w => (
              <div key={w} className="pb-1.5 text-center text-xs font-medium text-muted-foreground">{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthCells(month).map((date, i) => {
              if (!date) return <div key={i} />
              const list = byDay.get(date) ?? []
              const allPaid = list.length > 0 && list.every(x => x.kind === 'paid')
              return (
                <button
                  key={date}
                  type="button"
                  disabled={list.length === 0}
                  aria-pressed={day === date}
                  aria-label={`${formatDate(date, 'd MMMM')}${list.length ? `: ${list.map(x => x.name).join(', ')}` : ''}`}
                  onClick={() => setDay(d => (d === date ? null : date))}
                  className={[
                    'h-14 min-w-0 rounded-lg flex flex-col items-center gap-1 pt-1 transition-colors',
                    list.length ? 'bg-accent/60 hover:bg-accent' : '',
                    day === date ? 'ring-2 ring-inset ring-primary' : '',
                  ].join(' ')}
                >
                  <span className={[
                    'text-xs tabular-nums leading-5 min-w-5 text-center',
                    date === todayStr ? 'rounded-full bg-primary text-primary-foreground font-semibold'
                      : list.length ? 'font-semibold text-foreground' : 'text-muted-foreground',
                  ].join(' ')}>
                    {Number(date.slice(8))}
                  </span>
                  {list.length > 0 && (
                    <span className={`flex items-center gap-0.5 ${allPaid ? 'opacity-50' : ''}`}>
                      <SubscriptionLogo brand={list[0].brand} name={list[0].name} txs={groupByKey.get(list[0].groupKey)?.txs} size={20} />
                      {list.length === 2 && (
                        <span className="hidden sm:inline-flex">
                          <SubscriptionLogo brand={list[1].brand} name={list[1].name} txs={groupByKey.get(list[1].groupKey)?.txs} size={20} />
                        </span>
                      )}
                      {list.length > 1 && (
                        <span className={`text-xs font-medium text-muted-foreground ${list.length === 2 ? 'sm:hidden' : ''}`}>+{list.length - 1}</span>
                      )}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        <div className="border-t lg:border-t-0 border-border/50 flex flex-col min-w-0">
          {day && (
            <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-border/50 text-xs font-medium text-muted-foreground">
              {formatDate(day, 'd MMMM EEEE')}
              <button type="button" onClick={() => setDay(null)} className="text-primary hover:underline">Tüm ay</button>
            </div>
          )}
          {shown.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">Bu ayda abonelik ödemesi yok.</div>
          ) : (
            <ul className="divide-y divide-border/60 lg:max-h-[372px] overflow-y-auto overflow-x-hidden">
              {shown.map(i => (
                <li key={i.id} data-testid="subscription-calendar-item">
                  <Link
                    href={`/subscriptions/${encodeURIComponent(i.groupKey)}`}
                    className={`flex items-center gap-3 px-4 py-2.5 hover:bg-accent/50 transition-colors ${i.kind === 'paid' ? 'opacity-60' : ''}`}
                  >
                    <SubscriptionLogo brand={i.brand} name={i.name} txs={groupByKey.get(i.groupKey)?.txs} size={28} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-foreground truncate">{i.name}</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {formatDate(i.date, 'd MMMM EEEE')} · {i.kind === 'paid' ? 'ödendi' : untilLabel(i.date, todayStr)}
                      </span>
                    </span>
                    <span className="text-sm font-medium tabular-nums text-foreground flex-shrink-0">{formatCurrency(i.amount, i.currency)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {shown.some(i => i.kind === 'estimate') && (
            <p className="mt-auto px-4 py-2.5 border-t border-border/50 text-xs text-muted-foreground">
              Günler ve tutarlar son ödemelerine göre tahmin edilir.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function Step({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button" onClick={onClick} aria-label={label} title={label}
      className="flex items-center justify-center h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
    >
      {children}
    </button>
  )
}
