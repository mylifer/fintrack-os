'use client'

import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'

/* Yatırım grafikleri (Recharts) sayfanın ilk paketine girmesin: tahta önce
   özet ve tabloyla açılır, grafik kodu arkadan gelir. Görünümler grafikleri
   buradan alır; tipler (BuyPoint vb.) `import type` ile özgün dosyadan. */

function Loading() {
  return <div className="relative rounded-xl border border-border/60 bg-card"><ChartSkeleton variant="area" height={260} /></div>
}

const PriceHistoryChartLazy = dynamic(
  () => import('./PriceHistoryChart').then(m => m.PriceHistoryChart),
  { ssr: false, loading: Loading },
)

const PortfolioValueChartLazy = dynamic(
  () => import('./board/PortfolioValueChart').then(m => m.PortfolioValueChart),
  { ssr: false, loading: Loading },
)

// Fiyatlar ve işlemler ilk kez hazır olana kadar iskelet (bkz. useChartsReady).
function gated<P extends object>(Chart: ComponentType<P>) {
  return function GatedChart(props: P) {
    return useChartsReady() ? <Chart {...props} /> : <Loading />
  }
}

export const PriceHistoryChart = gated(PriceHistoryChartLazy)
export const PortfolioValueChart = gated(PortfolioValueChartLazy)
