'use client'

import { useState } from 'react'
import { Popover } from 'radix-ui'
import { cn } from '@/lib/utils'

/* ── Ay seçici ────────────────────────────────────────────────────────────────
   `<input type="month">` Firefox ve masaüstü Safari'de desteklenmiyor: alan düz
   yazı kutusuna dönüyor ve kullanıcı "2026-09" yazmak zorunda kalıyordu
   (kullanıcı geri bildirimi, Ara 2026). Bu bileşen her tarayıcıda aynı:
   düğmeye basınca yıl okları + 12 aylık ızgara açılır. Değer 'YYYY-MM'. Esc ve
   dışarı tıklama açılır kutuyu kapatır (Radix Popover). */

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const LONG = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']

const valid = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v)

export function monthLabel(v: string): string {
  return valid(v) ? `${LONG[Number(v.slice(5, 7)) - 1]} ${v.slice(0, 4)}` : ''
}

export function MonthPicker({
  value, onChange, label, hint, placeholder = 'Ay seç', className, id,
}: {
  value: string
  onChange: (v: string) => void
  label?: string
  hint?: string
  placeholder?: string
  className?: string
  id?: string
}) {
  const now = new Date()
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(() => (valid(value) ? Number(value.slice(0, 4)) : now.getFullYear()))
  const selY = valid(value) ? Number(value.slice(0, 4)) : null
  const selM = valid(value) ? Number(value.slice(5, 7)) : null
  const thisY = now.getFullYear()
  const thisM = now.getMonth() + 1
  const triggerId = id ?? (label ? `month-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined)

  const trigger = (
    <Popover.Root
      open={open}
      onOpenChange={v => { setOpen(v); if (v) setYear(selY ?? thisY) }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          id={triggerId}
          aria-label={label ?? 'Ay'}
          className={cn(
            'h-9 w-full flex items-center justify-between gap-2 rounded-xl border border-input bg-background dark:bg-muted px-3 text-sm text-left outline-none',
            'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
            className,
          )}
        >
          <span className={valid(value) ? 'text-foreground' : 'text-muted-foreground'}>
            {valid(value) ? monthLabel(value) : placeholder}
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-muted-foreground flex-shrink-0" aria-hidden>
            <rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" strokeLinecap="round" />
          </svg>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          data-testid="month-picker"
          className="z-[200] w-64 rounded-xl border border-border bg-popover p-3 shadow-lg"
        >
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => setYear(y => y - 1)} aria-label="Önceki yıl" className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">‹</button>
            <span className="text-sm font-semibold tabular-nums">{year}</span>
            <button type="button" onClick={() => setYear(y => y + 1)} aria-label="Sonraki yıl" className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">›</button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((m, i) => {
              const selected = selY === year && selM === i + 1
              const current = year === thisY && i + 1 === thisM
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${LONG[i]} ${year}`}
                  onClick={() => { onChange(`${year}-${String(i + 1).padStart(2, '0')}`); setOpen(false) }}
                  className={cn(
                    'h-9 rounded-lg text-sm font-medium transition-colors',
                    selected ? 'bg-primary text-primary-foreground'
                      : current ? 'border border-primary/40 text-foreground hover:bg-accent'
                        : 'text-foreground hover:bg-accent',
                  )}
                >
                  {m}
                </button>
              )
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )

  if (!label && !hint) return trigger
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label htmlFor={triggerId} className="text-xs font-medium text-muted-foreground">{label}</label>}
      {trigger}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
