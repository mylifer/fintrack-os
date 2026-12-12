'use client'

import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import { formatCompact, formatCurrency, formatPercentNumber } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'
import { tufeLastLabel } from '@/lib/inflation'
import { accountDailyBalance } from '@/lib/reports/account-balance'
import { buildChartPoints } from '@/components/dashboard/nw-series'
import type { Account, Transaction } from '@/types'

const Chart = dynamic(() => import('@/components/dashboard/_NetWorthChart'), {
  ssr: false,
  loading: () => <ChartSkeleton variant="area" height={240} />,
})

/* ── Hesap bakiyesi grafiği ─────────────────────────────────────────────────
   Ana sayfadaki net varlık grafiğinin hesap özelindeki karşılığı (kullanıcı
   talebi, Ara 2026): aynı grafik, aynı tooltip (günün işlemleri), aynı aralık
   seçimi. Dar içgörü sütununa sığsın diye aralık adları kısa. TL hesaplarda
   "bugünün parasıyla" çizgisi de çizilir; döviz hesabında TÜFE anlamsız. */

type Range = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'all'
const RANGES: { key: Range; label: string; title: string; days: number | null; trend: string }[] = [
  { key: 'weekly',    label: '1H',   title: 'Haftalık',     days: 7,    trend: 'son 7 günde' },
  { key: 'monthly',   label: '1A',   title: 'Aylık',        days: 30,   trend: 'son 30 günde' },
  { key: 'quarterly', label: '3A',   title: '3 Aylık',      days: 91,   trend: 'son 3 ayda' },
  { key: 'yearly',    label: '1Y',   title: 'Yıllık',       days: 365,  trend: 'son 1 yılda' },
  { key: 'all',       label: 'Tümü', title: 'Tüm Zamanlar', days: null, trend: 'tüm zamanlarda' },
]

export function AccountBalanceChart({ account, accountTxs }: { account: Account; accountTxs: Transaction[] }) {
  const [range, setRange] = useState<Range>('all')
  const chartsReady = useChartsReady()
  const todayStr = today()
  const isTry = account.currency === 'TRY'

  const daily = useMemo(() => accountDailyBalance(account, accountTxs, todayStr), [account, accountTxs, todayStr])
  const r = RANGES.find(x => x.key === range)!
  const data = useMemo(() => {
    const window = r.days ? daily.slice(-r.days) : daily
    return buildChartPoints(window.map(d => ({ date: d.date, value: d.balance, delta: d.delta, items: d.items.map(it => ({ ...it, group: 'tx' as const })) })), isTry)
  }, [daily, r.days, isTry])

  if (daily.length < 2) return null

  const current = account.balance
  const first   = data[0]?.netWorth ?? current
  const trend   = current - first
  const pct     = first !== 0 ? (trend / Math.abs(first)) * 100 : null
  const firstReal = data[0]?.real
  const realPct = isTry && firstReal !== undefined && firstReal !== 0 ? ((current - firstReal) / Math.abs(firstReal)) * 100 : null
  const tone = (v: number) => (v >= 0 ? 'text-green-500' : 'text-destructive')

  return (
    <section className="rounded-3xl border border-border/70 bg-card pt-5 pb-3 overflow-visible" aria-labelledby="ins-bal" data-testid="account-balance-chart">
      <div className="flex items-center justify-between gap-2 px-5">
        <h2 id="ins-bal" className="text-base font-bold">Bakiye</h2>
        <div className="flex gap-0.5">
          {RANGES.map(x => (
            <button
              key={x.key}
              type="button"
              title={x.title}
              aria-label={x.title}
              onClick={() => setRange(x.key)}
              className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
                range === x.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-end justify-between gap-2 px-5 mt-2">
        <p className="text-xl font-semibold tabular-nums leading-none">{formatCurrency(current, account.currency)}</p>
        {trend !== 0 && (
          <div className="text-right shrink-0">
            <p className={`text-sm font-semibold tabular-nums ${tone(trend)}`}>
              {trend >= 0 ? '+' : ''}{formatCompact(trend, account.currency)}
              {pct !== null && <span className="ml-1 text-xs opacity-75">{pct >= 0 ? '+' : '−'}%{formatPercentNumber(Math.abs(pct), 1)}</span>}
            </p>
            <p className="text-xs text-muted-foreground">{r.trend}</p>
          </div>
        )}
      </div>
      {realPct !== null && trend !== 0 && (
        <p className="px-5 mt-1 text-right text-xs text-muted-foreground" data-testid="account-real-change">
          enflasyondan arındırılmış <span className={`font-medium tabular-nums ${tone(realPct)}`}>{realPct >= 0 ? '+' : '−'}%{formatPercentNumber(Math.abs(realPct), 1)}</span>
        </p>
      )}
      <div className="mt-2 -mx-2">
        {chartsReady ? <Chart data={data} /> : <ChartSkeleton variant="area" height={240} />}
      </div>
      {isTry && data.some(d => d.real !== undefined) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pt-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-primary" />Bakiye</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted-foreground/60" />Bugünün parasıyla</span>
          <span>TÜFE {tufeLastLabel()}&apos;a kadar</span>
        </div>
      )}
    </section>
  )
}
