'use client'

import type { ReactNode } from 'react'
import { AnimatedNumber } from '@/components/ui/AnimatedNumber'
import { Card, CardContent } from '@/components/ui/card'
import { formatCurrency, formatCompact, formatPercentNumber } from '@/lib/utils/currency'
import { isPrincipalMoveTx } from '@/lib/utils/calculations'
import type { Transaction } from '@/types'
import type { PeriodChange } from '@/lib/inflation'

export interface KpiCompare {
  label: string
  /** Telefonda kullanılan kısa hali ("önceki" / "geçen yıl") */
  shortLabel: string
  income: PeriodChange
  expense: PeriodChange
  net: PeriodChange
  prevRate: number | null
}

/* ── KPI Cards ─────────────────────────────────────────────────────── */
export function KpiCards({
  isLoading, filteredTxs, kpi, incomeTotal, netTotal, rateTotal, includeInvestmentIncome, fundPeriodNet, fundGain, compare,
}: {
  isLoading: boolean
  filteredTxs: Transaction[]
  kpi: { income: number; expense: number; net: number; rate: number }
  incomeTotal: number
  netTotal: number
  rateTotal: number
  includeInvestmentIncome: boolean
  fundPeriodNet: number
  /** Gelire gerçekten eklenen fon getirisi (satış kârına karşılık negatif olabilir) */
  fundGain: number
  /** Karşılaştırma dönemine göre nominal ve enflasyondan arındırılmış değişim */
  compare?: KpiCompare | null
}) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
      {isLoading ? (
        [...Array(4)].map((_, i) => (
          <Card key={i}>
            <CardContent className="px-4 py-3 sm:px-5 sm:py-4">
              <div className="h-2.5 w-20 bg-muted rounded animate-pulse mb-3" />
              <div className="h-7 w-32 bg-muted rounded animate-pulse" />
              <div className="h-2 w-16 bg-muted rounded animate-pulse mt-2" />
            </CardContent>
          </Card>
        ))
      ) : (
        <>
          <KPICard
            label="Toplam Gelir"
            value={<AnimatedNumber value={incomeTotal} format={formatCurrency} />}
            sub={(() => {
              // Sayı tutarla aynı kümeden: anapara hareketleri (alacak tahsilatı,
              // borç/yatırım anaparası, alanlar arası transfer) gelir değildir.
              const n = filteredTxs.filter(t => t.type === 'income' && !isPrincipalMoveTx(t)).length
              // Anahtar açık + pozitif getiri → gelire DAHİL (dashboard ile aynı).
              // Negatif dönem getirisi eklenmez; yalnız bilgi olarak gösterilir.
              if (includeInvestmentIncome && fundGain > 0.005)
                return `${n} işlem · +${formatCompact(fundGain)} fon getirisi dahil`
              if (includeInvestmentIncome && fundGain < -0.005)
                return `${n} işlem · −${formatCompact(Math.abs(fundGain))} fon değişimi dahil (satış kârına karşılık)`
              if (includeInvestmentIncome && fundPeriodNet < -0.005)
                return `${n} işlem · −${formatCompact(Math.abs(fundPeriodNet))} fon değişimi (eklenmedi)`
              return `${n} işlem`
            })()}
            color="ok"
            change={compare ? <ChangeLine label={compare.label} shortLabel={compare.shortLabel} change={compare.income} /> : undefined}
          />
          <KPICard
            label="Toplam Gider"
            value={<AnimatedNumber value={kpi.expense} format={formatCurrency} />}
            sub={`${filteredTxs.filter(t => t.type === 'expense' && !isPrincipalMoveTx(t)).length} işlem`}
            color="danger"
            change={compare ? <ChangeLine label={compare.label} shortLabel={compare.shortLabel} change={compare.expense} upIsBad /> : undefined}
          />
          <KPICard
            label="Net Tasarruf"
            value={<AnimatedNumber value={Math.abs(netTotal)} format={formatCurrency} />}
            sub={netTotal >= 0 ? 'Pozitif birikim' : 'Açık var'}
            prefix={netTotal >= 0 ? '+' : '−'}
            color={netTotal >= 0 ? 'ok' : 'danger'}
            change={compare ? <ChangeLine label={compare.label} shortLabel={compare.shortLabel} change={compare.net} /> : undefined}
          />
          <KPICard
            label="Tasarruf Oranı"
            value={`%${formatPercentNumber(Math.abs(rateTotal), 1)}`}
            sub={rateTotal >= 20 ? 'Hedefin üstünde' : rateTotal > 0 ? 'Geliştirilebilir' : 'Gelir eksik'}
            prefix={rateTotal < 0 ? '−' : ''}
            color={rateTotal >= 20 ? 'ok' : rateTotal >= 0 ? 'neutral' : 'danger'}
            change={compare && compare.prevRate !== null
              ? <span>önceki %{formatPercentNumber(compare.prevRate, 1)}<span className="hidden sm:inline"> · oran, enflasyondan etkilenmez</span></span>
              : undefined}
          />
        </>
      )}
    </div>
  )
}

const fmtPct = (v: number) => `${v >= 0 ? '+' : '−'}%${formatPercentNumber(Math.abs(v), Math.abs(v) < 10 ? 1 : 0)}`

/** "önceki döneme göre +%35 · gerçekte +%2" — gerçek: önceki dönemin tutarı
 *  bu dönemin parasına çevrilmiş haliyle kıyas (bkz. lib/inflation). */
function ChangeLine({ label, shortLabel, change, upIsBad = false }: { label: string; shortLabel: string; change: PeriodChange; upIsBad?: boolean }) {
  if (change.nominal === null) return null
  const tone = (v: number) => ((v > 0) !== upIsBad ? 'text-green-600' : 'text-destructive')
  return (
    <span data-testid="kpi-change">
      {/* Telefonda kısa etiket: "önceki döneme göre" iki satıra sarıp kartı
          yükseltiyordu; bilgi aynı, yer kaplamıyor. */}
      <span className="sm:hidden">{shortLabel}</span><span className="hidden sm:inline">{label}</span>
      {' '}<span className={`tabular-nums ${tone(change.nominal)}`}>{fmtPct(change.nominal)}</span>
      {change.real !== null && (
        <> · gerçekte <span className={`tabular-nums ${tone(change.real)}`}>{fmtPct(change.real)}</span></>
      )}
    </span>
  )
}

function KPICard({
  label, value, sub, prefix = '', color = 'neutral', change,
}: {
  label: string
  value: ReactNode
  sub?: string
  change?: ReactNode
  prefix?: string
  color?: 'ok' | 'danger' | 'neutral'
}) {
  const cls = color === 'ok' ? 'text-green-600' : color === 'danger' ? 'text-destructive' : 'text-foreground'
  return (
    <Card>
      <CardContent className="@container px-4 sm:px-5 py-3 sm:py-4">
        <div className="text-xs font-medium text-muted-foreground mb-2">{label}</div>
        <div className={`kpi-value font-normal tabular-nums ${cls}`}>
          {prefix}{value}
        </div>
        {sub && <div className="text-xs text-muted-foreground mt-1.5 font-medium">{sub}</div>}
        {change && <div className="text-xs text-muted-foreground mt-1">{change}</div>}
      </CardContent>
    </Card>
  )
}
