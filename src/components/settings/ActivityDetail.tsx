'use client'

import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/utils/date'
import { formatCurrency, formatSigned } from '@/lib/utils/currency'
import {
  actionVerb, currencyOf, detailChanges, entryLabel, fieldOf, isEmpty, isStampOnly, plainNoun, undoEffect,
  type ActivityGroup, type ActivityNames, type ActivityView,
} from '@/lib/activity-view'
import type { ActivityLogEntry, CurrencyCode } from '@/types'

/* İşlem kaydının sağ yarısı: seçilen eylemde ne eklendi, ne değişti (eski →
   yeni) ve geri alınca ne olacağı. */

/** Bir bölümde baştan görünen kayıt */
const SHORT = 8

const ADJ: Record<string, string> = { create: 'Eklenen', update: 'Değişen', delete: 'Silinen', restore: 'Geri getirilen' }

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })

function Section({ title, items, render }: {
  title: string; items: ActivityLogEntry[]; render: (e: ActivityLogEntry) => ReactNode
}) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, SHORT)
  return (
    <section>
      <h4 className="mb-1 text-sm font-medium">{title}</h4>
      <ul className="divide-y divide-border border-t border-border">
        {shown.map(e => <li key={e.id} className="py-2">{render(e)}</li>)}
      </ul>
      {items.length > shown.length && (
        <Button variant="ghost" size="sm" className="w-full" onClick={() => setAll(true)}>
          {items.length - shown.length} tane daha göster
        </Button>
      )}
    </section>
  )
}

export function ActivityDetail({ group, view, names, avatar, undone, onUndo }: {
  group: ActivityGroup
  view: ActivityView
  names: ActivityNames
  avatar: ReactNode
  undone: boolean
  onUndo: () => void
}) {
  // Tür ve eyleme göre bölümler; işlemler başta
  const sections = new Map<string, ActivityLogEntry[]>()
  for (const e of group.entries) {
    const k = `${e.entity}|${e.action}`
    sections.set(k, [...(sections.get(k) ?? []), e])
  }
  const ordered = [...sections].sort(([a], [b]) => Number(b.startsWith('transactions|')) - Number(a.startsWith('transactions|')))

  function moneyOf(e: ActivityLogEntry): string | null {
    const amount = fieldOf(e, 'amount', names.row)
    if (e.entity !== 'transactions' || typeof amount !== 'number') return null
    const currency = (fieldOf(e, 'currency', names.row) ?? 'TRY') as CurrencyCode
    const type = fieldOf(e, 'type', names.row)
    if (type === 'transfer') return formatCurrency(Math.abs(amount), currency)
    return formatSigned(type === 'income' ? amount : -amount, currency)
  }

  function renderEntry(e: ActivityLogEntry) {
    const money = moneyOf(e)
    const category = fieldOf(e, 'categoryId', names.row)
    const categoryName = typeof category === 'string' ? names.name(category) : undefined
    const currency = currencyOf(e, names.row)
    const changes = detailChanges(e)
    return (
      <>
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="min-w-0 break-words">{entryLabel(e, names) ?? 'Adsız kayıt'}</span>
          {money && <span className="flex-none tabular-nums">{money}</span>}
        </div>
        {e.action !== 'update' && categoryName && <div className="text-xs text-muted-foreground">{categoryName}</div>}
        {isStampOnly(e)
          ? <div className="text-xs text-muted-foreground">Bakiye bankanın rakamıyla tuttu ve işaretlendi.</div>
          : changes.length > 0 && (
            <dl className="mt-1 grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              {changes.map(([field, [before, after]]) => (
                <div key={field} className="contents">
                  <dt className="text-muted-foreground">{names.fieldLabel(field)}</dt>
                  <dd className="min-w-0 break-words">
                    {!isEmpty(before) && (
                      <>
                        <span className="sr-only">Eski: </span>
                        <span className="text-muted-foreground line-through">{names.value(field, before, currency)}</span>
                        <span aria-hidden className="mx-1 text-muted-foreground">→</span>
                        <span className="sr-only">, yeni: </span>
                      </>
                    )}
                    <span>{names.value(field, after, currency)}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
      </>
    )
  }

  const { amount } = view
  return (
    <section aria-label={view.title} data-testid="activity-detail" className="flex flex-col gap-5 @2xl:rounded-xl @2xl:border @2xl:sticky @2xl:top-24 @2xl:max-h-[calc(100dvh-7.5rem)] @2xl:overflow-x-hidden @2xl:overflow-y-auto @2xl:bg-background @2xl:p-4">
      <div className="flex items-start gap-3">
        {avatar}
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold break-words">{view.title}</h3>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {formatDate(group.day, 'd MMMM yyyy')}, {timeOf(group.at)}
            {group.entries[0].device && ` · ${group.entries[0].device}`}
          </div>
          {amount && group.entries.length > 1 && (
            <div className="mt-1 text-sm font-medium tabular-nums">
              Toplam {amount.signed ? formatSigned(amount.value, amount.currency as CurrencyCode) : formatCurrency(amount.value, amount.currency as CurrencyCode)}
            </div>
          )}
        </div>
      </div>

      {ordered.map(([k, items]) => {
        const [entity, action] = k.split('|')
        return (
          <Section
            key={k}
            title={`${ADJ[action] ?? actionVerb(action)} ${items.length > 1 ? `${items.length} ` : ''}${plainNoun(entity)}`}
            items={items}
            render={renderEntry}
          />
        )
      })}

      <div className="flex flex-col gap-2">
        {undone ? (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm">Bu eylem geri alındı.</p>
        ) : (
          <>
            <Button className="h-11 w-full" onClick={onUndo}>
              {view.kind === 'undo' ? 'Yeniden uygula' : view.kind === 'import' ? 'Bu yüklemeyi geri al' : 'Geri al'}
            </Button>
            <p className="text-xs text-muted-foreground">
              {view.kind === 'undo' ? 'Geri alınan değişiklik yeniden uygulanır.' : undoEffect(group.entries)}
            </p>
          </>
        )}
      </div>
    </section>
  )
}
