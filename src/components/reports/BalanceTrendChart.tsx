'use client'

import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import type { TrendPoint } from './_BalanceTrendChart'

const Inner = dynamic(
  () => import('./_BalanceTrendChart').then(m => ({ default: m.BalanceTrendChartInner })),
  { ssr: false, loading: () => <ChartSkeleton variant="area" height={244} /> },
)

export function BalanceTrendChart({ data }: { data: TrendPoint[] }) {
  const ready = useChartsReady()
  if (!ready) return <ChartSkeleton variant="area" height={244} />
  return <Inner data={data} />
}
