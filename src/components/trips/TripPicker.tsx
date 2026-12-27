'use client'

import { useMemo, useState } from 'react'
import { IconSearch } from '@tabler/icons-react'
import { Modal } from '@/components/ui/Modal'
import { Checkbox } from '@/components/ui/Checkbox'
import { foldText } from '@/lib/auto-category'
import { useAccountStore, useTripsStore } from '@/store'
import { isFlowTx } from '@/lib/utils/calculations'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { tripKey, type TripInput, type TripSummary } from '@/lib/trips'
import type { Transaction, Trip } from '@/types'
import { SKIP_LABEL } from './trip-text'

const OTHERS_SHOWN = 40

/** Seyahate harcama ekleme / çıkarma. İşaret anında kaydedilir. */
export function TripPicker({ open, onClose, trip, input, summary }: {
  open: boolean; onClose: () => void; trip: Trip; input: TripInput; summary: TripSummary
}) {
  return (
    <Modal open={open} onClose={onClose} title="Harcamaları Seç" size="md">
      <PickerBody trip={trip} input={input} summary={summary} />
    </Modal>
  )
}

function PickerBody({ trip, input, summary }: { trip: Trip; input: TripInput; summary: TripSummary }) {
  const setMember = useTripsStore(s => s.setMember)
  const accounts = useAccountStore(s => s.accounts)
  const [query, setQuery] = useState('')
  const accName = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts])
  const members = new Set(summary.items.map(tripKey))
  const reasons = new Map(summary.skipped.map(s => [tripKey(s.tx), SKIP_LABEL[s.reason]]))

  // Bölümler pencere açılırken belirlenir: işaretlenen satır yer değiştirmesin
  const [firstKeys] = useState(() => new Set([...summary.items, ...summary.skipped.map(s => s.tx)].map(tripKey)))
  const { first, others } = useMemo(() => {
    const start = Date.parse(trip.startDate), end = Date.parse(trip.endDate)
    const gap = (t: Transaction) => { const d = Date.parse(t.date.slice(0, 10)); return d < start ? start - d : Math.max(0, d - end) }
    const all = input.transactions.filter(t => t.type === 'expense' && !t.icon && isFlowTx(t, input.asOf))
    return {
      first: all.filter(t => firstKeys.has(tripKey(t))).sort((a, b) => b.date.localeCompare(a.date)),
      // Seyahate en yakın gün önce: bilet ve otel çoğu zaman hemen öncesinde alınır
      others: all.filter(t => !firstKeys.has(tripKey(t))).sort((a, b) => gap(a) - gap(b)),
    }
  }, [input, firstKeys, trip.startDate, trip.endDate])

  const q = foldText(query.trim())
  const match = (t: Transaction) => !q
    || foldText(`${t.description} ${t.merchant ?? ''} ${accName.get(t.accountId) ?? ''} ${t.amount.toFixed(2).replace('.', ',')} ${formatDate(t.date)}`).includes(q)
  const firstShown = first.filter(match), othersFound = others.filter(match)

  const row = (t: Transaction) => {
    const checked = members.has(tripKey(t)), reason = reasons.get(tripKey(t))
    return (
      <li key={t.id}>
        <label className="flex items-center gap-3 px-1 py-2.5 cursor-pointer rounded-lg hover:bg-secondary/50" data-testid="trip-pick">
          <Checkbox checked={checked} aria-label={t.description} onChange={() => void setMember(trip.id, t, !checked, input)} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm truncate">{t.description}</span>
            <span className="block text-xs text-muted-foreground truncate">
              {[formatDate(t.date), !checked && reason, accName.get(t.accountId)].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="text-sm font-medium tabular-nums whitespace-nowrap">{formatCurrency(t.amount, t.currency)}</span>
        </label>
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 h-10">
        <IconSearch className="size-4 flex-shrink-0 text-muted-foreground" aria-hidden />
        <input
          value={query} onChange={e => setQuery(e.target.value)} aria-label="Harcama ara"
          placeholder="Ad, tutar ya da tarih ara" className="flex-1 min-w-0 bg-transparent text-sm outline-none"
        />
      </label>
      <p className="text-xs text-muted-foreground tabular-nums">
        {summary.items.length} harcama seçili · {formatCurrency(summary.total)}
      </p>
      {firstShown.length > 0 && (
        <section>
          <h3 className="text-xs font-medium text-muted-foreground mb-1">Bu seyahatin günleri</h3>
          <ul className="divide-y divide-border/60">{firstShown.map(row)}</ul>
        </section>
      )}
      {othersFound.length > 0 && (
        <section>
          <h3 className="text-xs font-medium text-muted-foreground mb-1">Diğer günler</h3>
          <ul className="divide-y divide-border/60">{othersFound.slice(0, OTHERS_SHOWN).map(row)}</ul>
          {othersFound.length > OTHERS_SHOWN && (
            <p className="pt-3 text-xs text-muted-foreground">Seyahate en yakın {OTHERS_SHOWN} harcama gösteriliyor. Kalanlar için ara.</p>
          )}
        </section>
      )}
      {firstShown.length + othersFound.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">{q ? 'Eşleşen harcama yok.' : 'Henüz harcama yok.'}</p>
      )}
    </div>
  )
}
