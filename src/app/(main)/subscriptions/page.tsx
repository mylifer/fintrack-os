'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import { Header }            from '@/components/layout/Header'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState }        from '@/components/ui/EmptyState'
import { SubscriptionLogo }  from '@/components/subscriptions/SubscriptionLogo'
import { SubscriptionCalendar } from '@/components/subscriptions/SubscriptionCalendar'
import { SubscriptionHistory } from '@/components/subscriptions/SubscriptionHistory'
import { useTransactionStore, useInvestmentStore, useRecurringStore } from '@/store'
import { linkRecurringToSubscriptions, summarize } from '@/lib/utils/subscriptions'
import { nextRenewals, untilLabel } from '@/lib/utils/subscription-renewals'
import { amountAt } from '@/lib/utils/recurring-amount'
import { formatCurrency }    from '@/lib/utils/currency'
import { formatDate, daysUntil, today } from '@/lib/utils/date'
import { toBaseTry }         from '@/lib/utils/fx'

/* ── Sort control ──────────────────────────────────────────────────── */

type SortKey = 'cost' | 'next' | 'date'

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'cost', label: 'Tutar' },
  { value: 'next', label: 'Yenileme' },
  { value: 'date', label: 'Son ödeme' },
]

/* ── Page ──────────────────────────────────────────────────────────── */

export default function SubscriptionsPage() {
  const transactions = useTransactionStore(useShallow(s => s.transactions))
  // Subscribe to prices so TRY estimates recompute once live FX rates load
  // (toBaseTry reads module-level rates published by the investment store).
  // `prices` memo bağımlılığında olmalı — yoksa abonelik render'ı tetiklenir ama
  // memo eski kurla hesaplanmış sonucu döndürür.
  const prices = useInvestmentStore(s => s.prices)

  const [sort, setSort] = useState<SortKey>('cost')
  const recurring = useRecurringStore(s => s.recurring)

  const { groups, serviceCount, monthTotalTry, monthlyEstimateTry } = useMemo(
    () => summarize(transactions),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, prices],
  )

  // Tekrarlayan ile bağ (kayıtlar ayrı kalır): aboneliğe denk gelen şablon
  // satırda rozet olur; denk gelmeyen gider şablonları altta ayrıca listelenir.
  const { recByGroup, otherRecurring } = useMemo(() => {
    const links = linkRecurringToSubscriptions(recurring, groups)
    const recByGroup = new Map<string, (typeof recurring)[number]>()
    for (const r of recurring) {
      const g = links.get(r.id)
      if (g && (r.isActive || !recByGroup.has(g.key))) recByGroup.set(g.key, r)
    }
    const otherRecurring = recurring.filter(r => r.type === 'expense' && r.isActive && !r.deleted_at && !links.has(r.id))
    return { recByGroup, otherRecurring }
  }, [recurring, groups])
  const todayStr = today()
  const nextByGroup = useMemo(
    () => nextRenewals(groups, recurring, todayStr),
    [groups, recurring, todayStr],
  )

  // Son 90 günde gelen zamlar — satırlarda rozet, üstte toplu uyarı
  const recentRises = useMemo(
    () => groups.filter(g => g.priceChange && daysUntil(g.priceChange.date) >= -90),
    [groups],
  )
  const riseMonthlyTry = recentRises.reduce(
    (s, g) => s + toBaseTry(g.priceChange!.to - g.priceChange!.from, g.currency), 0,
  )

  const sorted = useMemo(() => {
    const arr = [...groups]
    if (sort === 'date') arr.sort((a, b) => b.lastDate.localeCompare(a.lastDate))
    // Yenilemesi beklenmeyen (bitmiş) abonelikler sona
    else if (sort === 'next') arr.sort((a, b) =>
      (nextByGroup.get(a.key)?.date ?? '9999').localeCompare(nextByGroup.get(b.key)?.date ?? '9999'))
    else arr.sort((a, b) => b.monthlyEstimateTry - a.monthlyEstimateTry)
    return arr
  }, [groups, sort, nextByGroup])

  return (
    <>
      <Header title="Abonelikler" />

      <div className="p-6 flex flex-col gap-6">

        {serviceCount === 0 ? (
          <EmptyState
            icon="↻"
            title="Henüz abonelik yok"
            description="İşlem eklerken gideri 'Abonelik' olarak işaretle; Netflix, Spotify gibi düzenli harcamaların logolarıyla burada toplansın."
            action={
              <Link
                href="/transactions"
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
              >
                İşlemlere git
              </Link>
            }
          />
        ) : (
          <>
            {/* ── Stat row ──────────────────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatCard label="Bu ay" value={formatCurrency(monthTotalTry)} accent />
              <StatCard label="Aylık tahmini" value={formatCurrency(monthlyEstimateTry)} />
              <StatCard label="Abonelik sayısı" value={String(serviceCount)} />
            </div>

            {recentRises.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
                <span className="font-semibold text-foreground">
                  Son 3 ayda {recentRises.length} aboneliğe zam geldi
                </span>
                <span className="text-muted-foreground">
                  {' '}— aylık +{formatCurrency(riseMonthlyTry)}:{' '}
                  {recentRises.map(g => `${g.name} +%${Math.round(g.priceChange!.pct)}`).join(', ')}
                </span>
              </div>
            )}

            {/* ── Yenileme takvimi ──────────────────────────────────── */}
            <SubscriptionCalendar groups={groups} recurring={recurring} todayStr={todayStr} />

            {/* ── Geçmiş aylar ──────────────────────────────────────── */}
            <SubscriptionHistory transactions={transactions} />

            {/* ── Sort control ──────────────────────────────────────── */}
            <div className="flex items-center justify-between">
              <div className="text-xs font-medium text-muted-foreground font-semibold">
                Abonelikler — {serviceCount}
              </div>
              <div className="flex border border-border rounded-xl overflow-hidden">
                {SORT_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSort(opt.value)}
                    className={[
                      'px-3 py-1.5 text-xs font-semibold transition-colors',
                      sort === opt.value
                        ? 'bg-primary/[0.15] text-primary'
                        : 'text-muted-foreground hover:text-foreground hover:bg-background',
                    ].join(' ')}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* ── Subscription list ─────────────────────────────────── */}
            <Card className="gap-0 py-0">
              <CardContent className="p-0 divide-y divide-border">
                {sorted.map(g => (
                  <Link
                    key={g.key}
                    href={`/subscriptions/${encodeURIComponent(g.key)}`}
                    className="flex items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4 hover:bg-accent/50 transition-colors"
                  >
                    <SubscriptionLogo brand={g.brand} name={g.name} txs={g.txs} size={40} />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground truncate">{g.name}</span>
                        {g.count > 1 && (
                          <span className={`text-xs font-medium text-muted-foreground px-1.5 py-0.5 rounded-md bg-accent tabular-nums whitespace-nowrap flex-shrink-0 ${g.priceChange ? 'hidden sm:inline' : ''}`}>
                            {g.count} ödeme
                          </span>
                        )}
                        {recByGroup.get(g.key) && (
                          <span
                            data-testid="subscription-recurring-badge"
                            className="text-xs font-medium text-primary px-1.5 py-0.5 rounded-md bg-primary/10 whitespace-nowrap flex-shrink-0"
                            title="Tekrarlayan İşlemler'de kayıtlı"
                          >
                            {recByGroup.get(g.key)!.isActive
                              ? 'Tekrarlayan'
                              : 'Tekrarlayan · duraklatıldı'}
                          </span>
                        )}
                        {g.priceChange && (
                          <span
                            className="text-xs font-semibold text-amber-700 dark:text-amber-400 px-1.5 py-0.5 rounded-md bg-amber-500/10 tabular-nums flex-shrink-0"
                            title={`${formatCurrency(g.priceChange.from, g.currency)} → ${formatCurrency(g.priceChange.to, g.currency)} (${formatDate(g.priceChange.date)})`}
                          >
                            Zam +%{Math.round(g.priceChange.pct)}
                          </span>
                        )}
                      </div>
                      {/* flex-wrap dar ekranda bu satırı 5-6 satıra bölüp kartı
                          bozuyordu (320px'te ad kolonu ~2px'e iniyordu); tek
                          satırda kalıp taşarsa kısaltılır. */}
                      <div className="text-xs font-medium text-muted-foreground mt-0.5 flex items-center gap-2 whitespace-nowrap overflow-hidden text-ellipsis">
                        {nextByGroup.get(g.key) ? (
                          <span data-testid="subscription-next" className="text-foreground/80">
                            Yenileme {formatDate(nextByGroup.get(g.key)!.date, 'd MMM')} · {untilLabel(nextByGroup.get(g.key)!.date, todayStr)}
                          </span>
                        ) : (
                          <span>Yenileme beklenmiyor</span>
                        )}
                        <span className="hidden sm:inline">·</span>
                        <span className="hidden sm:inline">Son ödeme {formatDate(g.lastDate, 'd MMM')}</span>
                        <span className="hidden sm:inline">·</span>
                        <span className="hidden sm:inline tabular-nums">Toplam {formatCurrency(g.totalTry)}</span>
                      </div>
                    </div>

                    <div className="flex-shrink-0 text-right">
                      <div className="font-medium tabular-nums text-base sm:text-lg text-foreground">
                        {formatCurrency(g.latestAmount, g.currency)}
                      </div>
                      <div className="text-xs font-medium text-muted-foreground">son ödeme</div>
                    </div>

                    {/* Dekoratif chevron — dar ekranda ad kolonuna yer açmak için gizli */}
                    <svg
                      className="hidden sm:block flex-shrink-0 text-muted-foreground/40"
                      fill="none" stroke="currentColor" strokeWidth={1.5}
                      viewBox="0 0 24 24" width={16} height={16} aria-hidden
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
                    </svg>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </>
        )}

        {/* ── Tekrarlayan giderler (abonelik olarak işaretlenmemiş) ──── */}
        {otherRecurring.length > 0 && (
          <section data-testid="subscriptions-recurring">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-muted-foreground">
                Tekrarlayan giderlerin — {otherRecurring.length}
              </div>
              <Link href="/recurring" className="text-xs font-medium text-primary hover:underline">Tekrarlayan&apos;da yönet</Link>
            </div>
            <Card className="gap-0 py-0">
              <CardContent className="p-0 divide-y divide-border">
                {otherRecurring.map(r => (
                  <Link key={r.id} href="/recurring" className="flex items-center gap-3 px-4 sm:px-5 py-3 hover:bg-accent/50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">{r.name}</div>
                      <div className="text-xs text-muted-foreground">sıradaki {formatDate(r.nextDueDate, 'd MMM')}</div>
                    </div>
                    <span className="text-sm font-medium tabular-nums">{formatCurrency(Math.abs(amountAt(r, todayStr)), r.currency)}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </section>
        )}
      </div>
    </>
  )
}

/* ── Stat card ─────────────────────────────────────────────────────── */

function StatCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <Card className="py-0">
      <CardContent className="px-5 py-4">
        <div className="text-xs font-medium text-muted-foreground font-semibold">
          {label}
        </div>
        <div className={`mt-1 text-2xl font-semibold tabular-nums ${accent ? 'text-primary' : 'text-foreground'}`}>
          {value}
        </div>
      </CardContent>
    </Card>
  )
}
