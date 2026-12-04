'use client'

import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import type { CategoryTrendPoint } from './_CategoryTrendChart'

export type { CategoryTrendPoint }

const Inner = dynamic(
  () => import('./_CategoryTrendChart').then(m => ({ default: m.CategoryTrendChartInner })),
  { ssr: false, loading: () => <div className="pt-1 pb-2"><ChartSkeleton variant="area" height={160} /></div> },
)

export function CategoryTrendChart({ data, color }: { data: CategoryTrendPoint[]; color: string }) {
  const ready = useChartsReady()
  if (!ready) return <div className="pt-1 pb-2"><ChartSkeleton variant="area" height={160} /></div>
  return <Inner data={data} color={color} />
}
