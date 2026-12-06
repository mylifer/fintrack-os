'use client'

import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, ReferenceDot,
} from 'recharts'
import { formatCurrency, formatAxisCompact } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { useKeepInViewport } from '@/components/charts/useKeepInViewport'

/* ── Özet grafiği (FlowOverview: etiket, kategori, kişi, alıcı) ─────────────
   Kullanıcı talebi (Ara 2026): gri aylık çubuklar yerine Ana Sayfa'daki net
   varlık grafiği gibi dolgulu çizgi — aynı renk (--primary), aynı gradyan,
   yatay ızgara, sağda kısa eksen. Son 12 ay, ay başına bir nokta. */

export interface FlowMonthPoint { month: string; value: number }

const GAP = 12

function FlowTooltip({ active, payload, coordinate }: {
  active?: boolean
  payload?: { payload: FlowMonthPoint }[]
  coordinate?: { x: number; y: number }
}) {
  const boxRef = useKeepInViewport()
  if (!active || !payload?.length || !coordinate) return null
  const { month, value } = payload[0].payload
  // Net varlık grafiğiyle aynı: kutu her zaman imlecin sol üstünde
  return (
    <div style={{ transform: `translate(calc(${coordinate.x - GAP}px - 100%), calc(${coordinate.y - GAP}px - 100%))` }}>
      <div ref={boxRef} className="rounded-xl border border-border bg-background/95 backdrop-blur px-3.5 py-2.5 shadow-xl text-xs w-max">
        <p className="text-muted-foreground mb-1 font-medium capitalize">{formatDate(`${month}-01`, 'MMMM yyyy')}</p>
        <p className="text-sm font-semibold tabular-nums">{formatCurrency(value)}</p>
      </div>
    </div>
  )
}

export default function FlowAreaChart({ data, height = 140, limit, selected, onPick }: {
  data: FlowMonthPoint[]
  height?: number
  /** Bütçe: aylık limit kesik çizgiyle gösterilir */
  limit?: number
  /** Seçili ay ('yyyy-MM'): noktayla işaretlenir */
  selected?: string
  /** Bir aya tıklanınca (bütçe: o ayı seç) */
  onPick?: (month: string) => void
}) {
  const max = Math.max(0, limit ?? 0, ...data.map(d => d.value))
  const sel = selected ? data.find(d => d.month === selected) : undefined
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart
        data={data}
        margin={{ top: 8, right: 4, left: 0, bottom: 0 }}
        className={onPick ? 'cursor-pointer' : undefined}
        onClick={onPick ? (st => {
          // activeLabel = ay anahtarı. activeIndex boş (null) olabilir;
          // Number(null) 0 verip yanlışlıkla ilk ayı seçmesin.
          const label = st?.activeLabel
          const idx = st?.activeIndex
          const m = typeof label === 'string' && data.some(d => d.month === label) ? label
            : idx != null && idx !== '' ? data[Number(idx)]?.month : undefined
          if (m) onPick(m)
        }) : undefined}
      >
        <defs>
          <linearGradient id="flowFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="var(--primary)" stopOpacity={0.28} />
            <stop offset="70%"  stopColor="var(--primary)" stopOpacity={0.04} />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.07} />
        <XAxis
          dataKey="month"
          tickFormatter={m => formatDate(`${m}-01`, 'MMM')}
          tickLine={false}
          axisLine={false}
          dy={4}
          interval="preserveStartEnd"
          minTickGap={6}
          padding={{ left: 8, right: 8 }}
          tick={{ fontSize: 12, fill: 'currentColor', opacity: 0.5 }}
        />
        <YAxis
          orientation="right"
          tickLine={false}
          axisLine={false}
          width={48}
          tickCount={3}
          domain={[0, max > 0 ? 'auto' : 1]}
          tickFormatter={v => formatAxisCompact(v as number)}
          tick={{ fontSize: 12, fill: 'currentColor', opacity: 0.5 }}
        />
        {limit !== undefined && limit > 0 && (
          <ReferenceLine y={limit} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="4 4" ifOverflow="extendDomain" />
        )}
        <Tooltip
          content={<FlowTooltip />}
          cursor={{ stroke: 'currentColor', strokeOpacity: 0.12, strokeWidth: 1 }}
          allowEscapeViewBox={{ x: true, y: true }}
          position={{ x: 0, y: 0 }}
          isAnimationActive={false}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
        />
        <Area
          type="monotone"
          dataKey="value"
          stroke="var(--primary)"
          strokeWidth={2}
          fill="url(#flowFill)"
          fillOpacity={1}
          baseValue={0}
          dot={false}
          activeDot={{ r: 4, fill: 'var(--primary)', stroke: 'var(--background)', strokeWidth: 2.5 }}
          animationDuration={700}
        />
        {sel && (
          <ReferenceDot x={sel.month} y={sel.value} r={4.5} fill="var(--primary)" stroke="var(--background)" strokeWidth={2.5} />
        )}
      </AreaChart>
    </ResponsiveContainer>
  )
}
