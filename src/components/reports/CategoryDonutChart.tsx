'use client'

import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import type { CategorySlice } from './_CategoryDonutChart'

const Inner = dynamic(
  () => import('./_CategoryDonutChart').then(m => ({ default: m.CategoryDonutChartInner })),
  { ssr: false, loading: () => <ChartSkeleton variant="donut" height={340} /> },
)

interface Props {
  data: CategorySlice[]
  activeIndex: number | null
  onSliceClick: (slice: CategorySlice, index: number) => void
  onDrillChange?: () => void
  emptyMessage?: string
}

export function CategoryDonutChart({ data, activeIndex, onSliceClick, onDrillChange, emptyMessage }: Props) {
  const ready = useChartsReady()
  if (!ready) return <ChartSkeleton variant="donut" height={340} />
  return (
    <Inner
      data={data}
      activeIndex={activeIndex}
      onSliceClick={onSliceClick}
      onDrillChange={onDrillChange}
      emptyMessage={emptyMessage}
    />
  )
}
