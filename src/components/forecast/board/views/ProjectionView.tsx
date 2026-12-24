'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import { Card, CardContent } from '@/components/ui/card'
import { formatCompact } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { EXPENSE_COLOR, INCOME_COLOR, type ForecastViewProps } from '../shared'

const Chart = dynamic(() => import('@/components/forecast/_ForecastChart'), {
  ssr: false,
  loading: () => <ChartSkeleton variant="area" height={260} />,
})

const INITIAL_EVENT_COUNT = 12

/**
 * Görünüm — Projeksiyon
 * Grafikler önce gelir: bakiye eğrisi tüm ufku, yanındaki kart bu ayı verir. Altında iki
 * sütun: yaklaşan işlemler | aylık etki + taksitler. Sayfanın klasik düzeni.
 */
export function ProjectionView({
  chartPoints, chartEvents, events, drivers, shortfallDate, horizonEnd, todayStr, mode, aside, pace,
}: ForecastViewProps) {
  const chartsReady = useChartsReady()
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? events : events.slice(0, INITIAL_EVENT_COUNT)
  const maxDriver = drivers[0]?.monthlyEquivTry ?? 0

  return (
    <>
      {/* ── Bakiye eğrisi | bu ayın gelir-harcama hızı ──────────────────────
          Yarı yarıya (kullanıcı seçimi, 24 Ara 2026); dar ekranda alt alta.
          Bu ay kaydı yoksa kart çizilmez, eğri tam genişliğe yayılır. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 [&>*:only-child]:col-span-full">
        <Card className="overflow-hidden gap-0 py-0" data-testid="forecast-projection">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
            <span className="text-sm font-semibold text-foreground/90">Bakiye Projeksiyonu</span>
            <span className="text-xs text-muted-foreground">
              {mode === 'cash' ? 'Nakit hesaplar + TEFAS fonları (₺)' : 'Tahmini bakiye, yatırımlar dahil (₺)'}
            </span>
          </div>
          <CardContent className="p-0 py-4">
            {chartsReady
              ? <Chart points={chartPoints} shortfallDate={shortfallDate} events={chartEvents} horizonEnd={horizonEnd} todayStr={todayStr} />
              : <ChartSkeleton variant="area" height={260} />}
          </CardContent>
        </Card>
        {pace}
      </div>

      {/* ── Grafiğin altı iki sütun (kullanıcı, Ara 2026: sayfa çok uzundu) ──
          Solda yaklaşan işlemler (zaman sırası), sağda "neden": kalemlerin
          aylık etkisi ve aralıktaki taksitler. Satırlar tek satır (36 px).
          Dar ekranda alt alta. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start">
        {events.length > 0 && (
          <Card className="overflow-hidden gap-0 py-0" data-testid="forecast-upcoming">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
              <span className="text-sm font-semibold text-foreground/90">Yaklaşan İşlemler</span>
              <span className="text-xs text-muted-foreground">{events.length} işlem</span>
            </div>
            <CardContent className="px-3 py-3 flex flex-col">
              <div className="flex items-center gap-3 px-2 pb-1 text-xs font-medium text-muted-foreground">
                <span className="w-14 flex-shrink-0">Tarih</span>
                <span className="flex-1">İşlem</span>
                <span className="w-24 text-right">Tutar</span>
                <span className="w-24 text-right hidden sm:block">Sonra bakiye</span>
              </div>
              {visible.map((e, i) => {
                const income = e.type === 'income'
                const monthKey = e.date.slice(0, 7)
                const newMonth = i === 0 || visible[i - 1].date.slice(0, 7) !== monthKey
                return (
                  <div key={i}>
                    {newMonth && (
                      <div className="text-xs font-medium text-muted-foreground px-2 mt-2 mb-0.5">
                        {formatDate(e.date, 'MMMM yyyy')}
                      </div>
                    )}
                    <div className="flex h-9 items-center gap-3 px-2 rounded-lg hover:bg-accent transition-colors text-sm">
                      <span className="w-14 flex-shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">{formatDate(e.date, 'd MMM')}</span>
                      <span className="flex flex-1 min-w-0 items-center gap-2">
                        <span className="size-2 rounded-full flex-shrink-0" style={{ background: income ? INCOME_COLOR : EXPENSE_COLOR }} />
                        <span className="truncate text-foreground/90">{e.name}</span>
                      </span>
                      <span className={`w-24 text-right tabular-nums font-medium ${income ? 'text-green-600' : 'text-destructive'}`}>
                        {income ? '+' : '−'}{formatCompact(e.amountTry)}
                      </span>
                      <span className={`w-24 text-right tabular-nums hidden sm:block ${e.balanceAfter < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                        {formatCompact(e.balanceAfter)}
                      </span>
                    </div>
                  </div>
                )
              })}
              {events.length > INITIAL_EVENT_COUNT && (
                <button
                  onClick={() => setShowAll(v => !v)}
                  className="mt-2 self-center px-4 py-1.5 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors"
                >
                  {showAll ? 'Daha az göster' : `Tümünü göster (${events.length})`}
                </button>
              )}
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col gap-6 min-w-0">
          {drivers.length > 0 && (
            <Card className="overflow-hidden gap-0 py-0" data-testid="forecast-drivers">
              <div className="flex items-center justify-between px-5 py-4 border-b border-border/50">
                <span className="text-sm font-semibold text-foreground/90">Aylık Etki</span>
                <span className="text-xs text-muted-foreground">{drivers.length} kalem · aylık ortalama</span>
              </div>
              <CardContent className="px-3 py-3 flex flex-col">
                {drivers.map(d => {
                  const width  = maxDriver > 0 ? (d.monthlyEquivTry / maxDriver) * 100 : 0
                  const income = d.type === 'income'
                  const barColor = income ? INCOME_COLOR : EXPENSE_COLOR
                  return (
                    <div key={d.id} className="flex h-9 items-center gap-3 px-2 rounded-lg hover:bg-accent transition-colors text-sm">
                      <span className="w-28 flex-shrink-0 truncate text-foreground/90">{d.name}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <span className="block h-full rounded-full" style={{ width: `${Math.max(2, width)}%`, background: barColor }} />
                      </span>
                      <span className={`w-24 text-right tabular-nums font-medium flex-shrink-0 ${income ? 'text-green-600' : 'text-destructive'}`}>
                        {income ? '+' : '−'}{formatCompact(d.monthlyEquivTry)}
                      </span>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          )}
          {aside}
        </div>
      </div>
    </>
  )
}
