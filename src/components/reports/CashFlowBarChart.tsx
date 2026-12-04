'use client'

import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import type { CashFlowPoint, CashFlowChartType } from './_CashFlowBarChart'

const Inner = dynamic(
  () => import('./_CashFlowBarChart').then(m => ({ default: m.CashFlowBarChartInner })),
  { ssr: false, loading: () => <ChartSkeleton variant="bars" height={244} /> },
)

export function CashFlowBarChart({
  data,
  onBarClick,
  chartType,
  incomeColor,
  expenseColor,
  barGap,
  barCategoryGap,
  maxBarSize,
}: {
  data: CashFlowPoint[]
  onBarClick?: (point: CashFlowPoint) => void
  chartType?: CashFlowChartType
  incomeColor?: string
  expenseColor?: string
  barGap?: number
  barCategoryGap?: string | number
  maxBarSize?: number
}) {
  // Tüm veri gelmeden çizme: kısmi veriyle çizilen grafik her parçada zıplıyordu.
  const ready = useChartsReady()
  if (!ready) return <ChartSkeleton variant="bars" height={244} />
  return (
    <Inner
      data={data}
      onBarClick={onBarClick}
      chartType={chartType}
      incomeColor={incomeColor}
      expenseColor={expenseColor}
      barGap={barGap}
      barCategoryGap={barCategoryGap}
      maxBarSize={maxBarSize}
    />
  )
}
