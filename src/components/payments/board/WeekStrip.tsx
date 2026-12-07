'use client'

import { useMemo } from 'react'
import { buildSchedule, isActionable, shiftMonth, type MonthKey, type PaymentTarget } from '@/lib/payments/schedule'
import type { PaymentOccurrence, Transaction } from '@/types'

/* ── Hafta şeridi (telefon, Ara 2026 mobil yeniden tasarım, yön B) ───────────
   Bugünden başlayan yedi gün; bugün koyu, ödeme günü olan günlerde nokta
   (turuncu: ödenecek, yeşil: ödendi). "Bu hafta ne ödeyeceğim?" sorusunun
   tek bakışlık cevabı; ayrıntı hemen altındaki listede. */

const DAY = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cts']
const MONTH = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function WeekStrip({ targets, occurrences, transactions, cardPayments, todayStr, currentMonth }: {
  targets: readonly PaymentTarget[]
  occurrences: readonly PaymentOccurrence[]
  transactions: readonly Transaction[]
  cardPayments: ReadonlyMap<string, readonly Transaction[]>
  todayStr: string
  currentMonth: MonthKey
}) {
  // Yedi gün ay sonunu aşabilir: bu ay + gelecek ay
  const byDay = useMemo(() => {
    const rows = buildSchedule({
      targets, occurrences, transactions, from: currentMonth, to: shiftMonth(currentMonth, 1), todayStr, cardPayments,
    })
    const m = new Map<string, { open: number; paid: number }>()
    for (const r of rows) {
      const e = m.get(r.dueDate) ?? { open: 0, paid: 0 }
      if (isActionable(r)) e.open++
      else if (r.state === 'paid') e.paid++
      m.set(r.dueDate, e)
    }
    return m
  }, [targets, occurrences, transactions, cardPayments, todayStr, currentMonth])

  const [y, mo, d] = todayStr.split('-').map(Number)
  const days = Array.from({ length: 7 }, (_, i) => new Date(y, mo - 1, d + i))

  return (
    <ol className="grid grid-cols-7 gap-1.5" aria-label="Bu hafta" data-testid="payment-week">
      {days.map((day, i) => {
        const iso = isoOf(day)
        const e = byDay.get(iso)
        const today = i === 0
        const label = `${day.getDate()} ${MONTH[day.getMonth()]} ${DAY[day.getDay()]}`
          + (e?.open ? `: ${e.open} ödeme` : e?.paid ? ': ödendi' : '')
        return (
          <li
            key={iso}
            aria-label={label}
            aria-current={today ? 'date' : undefined}
            className={`flex flex-col items-center rounded-2xl py-2 ${today ? 'bg-foreground text-background' : 'bg-secondary/60 text-foreground'}`}
          >
            <span className={`text-xs ${today ? 'opacity-80' : 'text-muted-foreground'}`}>{DAY[day.getDay()]}</span>
            <span className="text-base font-bold tabular-nums leading-tight">{day.getDate()}</span>
            <span
              aria-hidden
              className={`mt-1 size-1.5 rounded-full ${e?.open ? 'bg-amber-500' : e?.paid ? 'bg-green-500' : 'bg-transparent'}`}
            />
          </li>
        )
      })}
    </ol>
  )
}
