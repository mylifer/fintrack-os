import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { formatCurrency } from '@/lib/utils/currency'
import { pctChange } from '@/lib/utils/period-compare'
import { BrowserDate } from '@/components/ui/BrowserDate'

/* Aylık Özet, Yıl Özeti ve Banka Masrafları sayfalarının ortak parçaları. */

/** % değişim rozeti. `goodWhenUp`: gelir/net için artış iyi, gider için kötü. */
export function Delta({ current, prev, goodWhenUp, label }: { current: number; prev: number; goodWhenUp: boolean; label: string }) {
  const pct = pctChange(current, prev)
  if (pct === null) return <div className="text-xs text-muted-foreground">{label}: <span className="font-medium">yeni</span></div>
  const rounded = Math.round(pct)
  if (rounded === 0) return <div className="text-xs text-muted-foreground">{label}: <span className="font-medium">aynı</span> ({formatCurrency(prev)})</div>
  const tone = (rounded > 0) === goodWhenUp ? 'text-green-600' : 'text-destructive'
  return (
    <div className="text-xs text-muted-foreground">
      {label}: <span className={`font-semibold ${tone}`}>{rounded > 0 ? '▲' : '▼'} %{Math.abs(rounded)}</span>
      <span className="ml-1">({formatCurrency(prev)})</span>
    </div>
  )
}

export function KpiCard({ title, value, tone, children }: { title: string; value: string; tone?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-1.5 break-inside-avoid">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <div className={`text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value}</div>
      {children}
    </div>
  )
}

/** Kategori simgesi; silinmiş/kategorisiz satırda renkli nokta. */
export function CatMark({ icon, color }: { icon?: string; color?: string }) {
  if (icon) return <CategoryIcon icon={icon} color={color} size={14} />
  return <span className="inline-block w-6 h-6 flex-shrink-0 rounded-md" style={{ background: color ?? '#8C8C8C', opacity: 0.35 }} aria-hidden />
}

export function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 break-inside-avoid">
      <div className="flex items-baseline justify-between gap-3 mb-4">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Ad, pay çubuğu ve tutar: tek satırlık dağılım listesi. */
export function ShareRow({ name, mark, amount, max, color, note }: {
  name: React.ReactNode; mark?: React.ReactNode; amount: number; max: number; color?: string; note?: React.ReactNode
}) {
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-sm min-w-0">
        {mark}
        <span className="truncate min-w-0">{name}</span>
        {note && <span className="text-xs text-muted-foreground whitespace-nowrap">{note}</span>}
        <span className="ml-auto pl-2 text-right font-semibold tabular-nums whitespace-nowrap">{formatCurrency(amount)}</span>
      </div>
      <div className="h-1.5 rounded-full bg-foreground/[0.07] overflow-hidden" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${max > 0 ? Math.max(0, Math.min(100, (amount / max) * 100)) : 0}%`, background: color ?? 'var(--muted-foreground)' }} />
      </div>
    </li>
  )
}

/** ← 2026 → */
export function YearNav({ year, setYear, maxYear }: { year: number; setYear: (y: number) => void; maxYear: number }) {
  const btn = 'print:hidden flex size-11 lg:size-8 items-center justify-center rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-secondary/60 disabled:opacity-30'
  return (
    <div className="flex items-center gap-1 -ml-2">
      <button type="button" onClick={() => setYear(year - 1)} aria-label="Önceki yıl" className={btn}>←</button>
      <span className="text-sm font-semibold tabular-nums min-w-12 text-center"><BrowserDate>{year}</BrowserDate></span>
      <button type="button" onClick={() => setYear(year + 1)} disabled={year >= maxYear} aria-label="Sonraki yıl" className={btn}>→</button>
    </div>
  )
}
