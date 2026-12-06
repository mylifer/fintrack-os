'use client'

import { useMemo, type ReactNode } from 'react'
import { format, parseISO, subMonths } from 'date-fns'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { baseAmount } from '@/lib/utils/fx'
import { sumByType } from '@/lib/utils/calculations'
import { toMajor, toMinor, subMoney } from '@/lib/utils/money'
import { cn } from '@/lib/utils'
import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import type { Transaction } from '@/types'
import type { FlowMonthPoint } from './_FlowAreaChart'

const FlowAreaChart = dynamic(() => import('./_FlowAreaChart'), {
  ssr: false,
  loading: () => <ChartSkeleton variant="area" height={140} />,
})

/* ── Detay sayfası özeti (etiket, kategori) ─────────────────────────────────
   Kullanıcı seçimi A3 + döküm (Ara 2026): solda başlık, tarih aralığı ve tek
   büyük rakam (toplam harcama; yalnız gelir varsa toplam gelir), altında 3×2
   döküm — Gelir, Gider, Net / İşlem, Ortalama harcama, En büyük harcama.
   Sağda son 12 ayın dolgulu çizgi grafiği (Ana Sayfa'daki net varlık
   grafiğiyle aynı tarz; kullanıcı talebi Ara 2026).

   `txs`: akış kuralından (isFlowTx) geçmiş, gerekirse kategori paylarına
   bölünmüş (expandByCategory) satırlar. Bölünmüş bir işlemin iki payı aynı
   kümeye düşebilir; sayılar bu yüzden işlem kimliğine göre tekilleştirilir,
   tutarlar ise paylardan toplanır. */
export function FlowOverview({ heading, txs, testId }: {
  /** Sol üst: ad, ikon, düzenle düğmesi ya da düzenleme kutusu */
  heading: ReactNode
  txs: Transaction[]
  testId?: string
}) {
  const { income: totalIncome, expense: totalExpense } = sumByType(txs)
  const net = subMoney(totalIncome, totalExpense)

  const counts = useMemo(() => {
    const ids = (type: Transaction['type']) => new Set(txs.filter(t => t.type === type).map(t => t.id)).size
    return { income: ids('income'), expense: ids('expense'), all: new Set(txs.map(t => t.id)).size }
  }, [txs])

  const span = useMemo(() => {
    if (txs.length === 0) return null
    const ds = txs.map(t => t.date.slice(0, 10)).sort()
    return { first: ds[0], last: ds.at(-1)! }
  }, [txs])

  const biggest = useMemo(() => {
    let best: { desc: string; minor: number } | null = null
    for (const t of txs) {
      if (t.type !== 'expense') continue
      const m = Math.abs(toMinor(baseAmount(t)))
      if (!best || m > best.minor) best = { desc: t.description, minor: m }
    }
    return best
  }, [txs])
  const avgExpense = counts.expense > 0 ? toMajor(Math.round(toMinor(totalExpense) / counts.expense)) : 0

  // Büyük rakam: asıl soru "buna ne kadar harcadım?". Yalnız gelir taşıyan
  // etiket/kategoride (ör. "Maaş") büyük rakam ve çubuklar gelir olur.
  const incomeOnly = totalExpense === 0 && totalIncome > 0
  const barType: Transaction['type'] = incomeOnly ? 'income' : 'expense'

  // Son 12 ay (bu ay dahil), ₺ — kuruş üzerinden
  const months = useMemo(() => monthlySeries(txs, t => t.type === barType), [txs, barType])

  return (
    <OverviewFrame
      testId={testId}
      heading={heading}
      span={span}
      chartLabel={incomeOnly ? 'Aylık gelir' : 'Aylık gider'}
      chartAria={incomeOnly ? 'Son 12 ay gelir grafiği' : 'Son 12 ay gider grafiği'}
      chart={<FlowAreaChart data={months} />}
    >
      <OverviewBig label={incomeOnly ? 'Toplam gelir' : 'Toplam harcama'} value={formatCurrency(incomeOnly ? totalIncome : totalExpense)} />

      {/* Döküm: gelir, gider, net yan yana; altında sayı ve ortalamalar */}
      <OverviewFacts>
        <Fact label="Gelir" value={`+${formatCurrency(totalIncome)}`} sub={`${counts.income} işlem`}
          cls={totalIncome > 0 ? 'text-green-600' : undefined} />
        <Fact label="Gider" value={`−${formatCurrency(totalExpense)}`} sub={`${counts.expense} işlem`} />
        <Fact label="Net" value={`${net >= 0 ? '+' : '−'}${formatCurrency(Math.abs(net))}`} sub="gelir − gider"
          cls={net > 0 ? 'text-green-600' : undefined} />
        <Fact label="İşlem" value={String(counts.all)} sub={`${counts.income} gelir · ${counts.expense} gider`} />
        <Fact label="Ortalama harcama" value={counts.expense > 0 ? formatCurrency(avgExpense) : '—'} sub="işlem başına" />
        <Fact label="En büyük harcama" value={biggest ? formatCurrency(toMajor(biggest.minor)) : '—'} sub={biggest?.desc ?? ''} />
      </OverviewFacts>
    </OverviewFrame>
  )
}

/* ── Ortak çerçeve ──────────────────────────────────────────────────────────
   Bütçe ve abonelik detayları kendi rakamlarını gösterir ama düzen aynıdır:
   solda başlık + tarih aralığı + büyük rakam + döküm, sağda 12 aylık grafik.
   (Kullanıcı talebi Ara 2026: tüm detay sayfaları tutarlı görünsün.) */
export function OverviewFrame({ heading, span, chartLabel, chartAria, chart, children, testId }: {
  heading: ReactNode
  span?: { first: string; last: string } | null
  chartLabel: string
  chartAria: string
  chart: ReactNode
  children: ReactNode
  testId?: string
}) {
  return (
    <div className="grid gap-6 px-6 pt-5 pb-6 border-b border-border flex-shrink-0 lg:grid-cols-2 lg:gap-10 lg:items-end">
      <div className="min-w-0" data-testid={testId}>
        {heading}

        {span && (
          <div className="mt-1 text-xs text-muted-foreground tabular-nums">
            {formatDate(span.first, 'd MMM yyyy')} – {formatDate(span.last, 'd MMM yyyy')}
          </div>
        )}

        {children}
      </div>

      <div className="min-w-0">
        <div className="mb-2 text-xs font-medium text-muted-foreground">{chartLabel}</div>
        <div className="-mx-1" role="img" aria-label={chartAria}>
          {chart}
        </div>
      </div>
    </div>
  )
}

/** Büyük rakam: etiket + değer (+ isteğe bağlı yanında küçük ek). */
export function OverviewBig({ label, value, suffix, cls }: { label: string; value: string; suffix?: ReactNode; cls?: string }) {
  return (
    <>
      <div className="mt-4 text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-baseline gap-2 flex-wrap">
        <span className={cn('text-4xl lg:text-5xl font-bold tabular-nums leading-none', cls ?? 'text-foreground')}>{value}</span>
        {suffix}
      </div>
    </>
  )
}

export function OverviewFacts({ children }: { children: ReactNode }) {
  return (
    <dl className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 border-t border-border pt-4">
      {children}
    </dl>
  )
}

/** Son 12 ay (bu ay dahil) anahtarları: 'yyyy-MM'. */
export function lastTwelveMonthKeys(): string[] {
  const now = today()
  return Array.from({ length: 12 }, (_, i) => format(subMonths(parseISO(`${now.slice(0, 7)}-01`), 11 - i), 'yyyy-MM'))
}

/** Satırları son 12 aya topla (₺, kuruş üzerinden; eksi aylar 0). */
export function monthlySeries(txs: readonly Transaction[], keep: (t: Transaction) => boolean = () => true): FlowMonthPoint[] {
  const keys = lastTwelveMonthKeys()
  const minor = new Map(keys.map(k => [k, 0]))
  for (const t of txs) {
    if (!keep(t)) continue
    const k = t.date.slice(0, 7)
    if (minor.has(k)) minor.set(k, minor.get(k)! + toMinor(baseAmount(t)))
  }
  return keys.map(k => ({ month: k, value: Math.max(0, toMajor(minor.get(k)!)) }))
}

export { FlowAreaChart as OverviewChart }

export function Fact({ label, value, sub, cls }: { label: string; value: string; sub: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 text-base font-semibold tabular-nums truncate', cls ?? 'text-foreground')}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground truncate">{sub}</dd>}
    </div>
  )
}
