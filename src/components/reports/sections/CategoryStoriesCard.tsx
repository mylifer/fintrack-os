'use client'

import { useState } from 'react'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import { formatWhole } from '@/lib/utils/currency'
import type { CategoryStory } from '@/lib/reports/category-stories'

/* ── "Harcaman neden değişti?" — kategori hikâyeleri (kullanıcı seçimi F) ──
   En çok değişen 3 kategori için birer kart: kaç kez harcadın (noktalar) ve
   bir seferde ortalama ne kadar (çubuklar). Telefonda ilk 2 kart görünür,
   üçüncüsü "Diğer değişimi göster" ile açılır. */

const MAX_DOTS = 40

function signedWhole(v: number) {
  return `${v < 0 ? '−' : '+'}${formatWhole(Math.abs(v))}`
}

function headline(s: CategoryStory): string {
  const { prevCount: n0, curCount: n1, prevAvg, curAvg } = s
  switch (s.reason) {
    case 'more-often': return `${n1 - n0} kez daha sık harcadın`
    case 'less-often': return `${n0 - n1} kez daha az harcadın`
    case 'bigger-basket': return `Bir seferde ortalama ${formatWhole((curAvg ?? 0) - (prevAvg ?? 0))} daha fazla`
    case 'smaller-basket': return `Bir seferde ortalama ${formatWhole((prevAvg ?? 0) - (curAvg ?? 0))} daha az`
    case 'new': return 'Önceki dönemde bu kategoride harcama yoktu'
    case 'gone': return 'Bu dönemde bu kategoride harcama yok'
  }
}

/** Her nokta bir harcama; çok sayıda harcamada bir nokta birkaç harcamayı
 *  temsil eder (kart taşmasın). */
function Dots({ n0, n1 }: { n0: number; n1: number }) {
  const unit = Math.max(1, Math.ceil(Math.max(n0, n1) / MAX_DOTS))
  const d0 = Math.ceil(n0 / unit)
  const d1 = Math.ceil(n1 / unit)
  const base = Math.min(d0, d1)
  const total = Math.max(d0, d1)
  return (
    <>
      <div className="flex flex-wrap gap-1 my-1.5" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={[
              'size-2.5 rounded-full',
              i < base ? 'bg-foreground'
                : d1 > d0 ? 'bg-destructive'
                : 'border-[1.5px] border-dashed border-muted-foreground/60',
            ].join(' ')}
          />
        ))}
      </div>
      {unit > 1 && <div className="text-xs text-muted-foreground">Her nokta {unit} harcama</div>}
    </>
  )
}

function AvgRow({ label, value, max, strong }: { label: string; value: number | null; max: number; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2 text-sm mt-1">
      <span className="text-muted-foreground truncate">{label}</span>
      <span className="h-2.5 rounded-full bg-muted overflow-hidden">
        {value !== null && max > 0 && (
          <span
            className={['block h-full rounded-full', strong ? 'bg-foreground' : 'bg-muted-foreground/45'].join(' ')}
            style={{ width: `${Math.max(2, (value / max) * 100)}%` }}
          />
        )}
      </span>
      <span className="text-right font-semibold tabular-nums">{value === null ? '—' : formatWhole(value)}</span>
    </div>
  )
}

function StoryCard({ s, prevLabel, curLabel, className }: {
  s: CategoryStory; prevLabel: string; curLabel: string; className?: string
}) {
  const max = Math.max(s.prevAvg ?? 0, s.curAvg ?? 0)
  return (
    <div className={['rounded-xl border border-border/70 bg-card px-4 py-3', className].filter(Boolean).join(' ')} data-testid="category-story">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 min-w-0 text-sm font-semibold">
          <span className="size-2.5 rounded-full shrink-0" style={{ background: s.color }} aria-hidden="true" />
          <span className="truncate">{s.name}</span>
        </span>
        <span className={['text-sm font-semibold tabular-nums shrink-0', s.delta > 0 ? 'text-destructive' : 'text-green-600'].join(' ')}>
          {signedWhole(s.delta)}
        </span>
      </div>
      <div className="text-[15px] font-semibold leading-snug mt-1.5">{headline(s)}</div>

      <div className="text-xs font-medium text-muted-foreground mt-3">Kaç kez</div>
      <Dots n0={s.prevCount} n1={s.curCount} />
      <div className="text-xs text-muted-foreground tabular-nums">{prevLabel} {s.prevCount} · {curLabel} {s.curCount}</div>

      <div className="text-xs font-medium text-muted-foreground mt-3">Bir seferde ortalama</div>
      <AvgRow label={prevLabel} value={s.prevAvg} max={max} />
      <AvgRow label={curLabel} value={s.curAvg} max={max} strong />
    </div>
  )
}

export function CategoryStoriesCard({
  isLoading, stories, curExpense, prevExpense, prevLabel, curLabel, when,
  prevPeriodLabel,
}: {
  isLoading: boolean
  stories: CategoryStory[]
  curExpense: number
  /** Karşılaştırma dönemindeki gider; dönem yoksa null → kart gizlenir. */
  prevExpense: number | null
  prevLabel: string
  curLabel: string
  /** Başlıktaki zaman: "Aralık'ta" ya da "Bu dönemde". */
  when: string
  /** Karşılaştırma dönemi (Gelişmiş Analiz'deki seçime göre). */
  prevPeriodLabel: string
}) {
  const [showAll, setShowAll] = useState(false)
  if (!isLoading && (prevExpense === null || stories.length === 0)) return null

  const diff = curExpense - (prevExpense ?? 0)

  return (
    <Card className="overflow-hidden gap-0 py-0" data-testid="category-stories">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4 border-b border-border/50">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-foreground/90">
            {isLoading || prevExpense === null ? 'Harcaman neden değişti?'
              : Math.abs(diff) < 1 ? 'Harcaman aynı kaldı'
              : <>{when}{' '}
                  <span className={diff > 0 ? 'text-destructive' : 'text-green-600'}>{formatWhole(Math.abs(diff))}</span>
                  {diff > 0 ? ' fazla harcadın' : ' daha az harcadın'}</>}
          </div>
          {!isLoading && prevExpense !== null && (
            <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
              {prevLabel} {formatWhole(prevExpense)} → {curLabel} {formatWhole(curExpense)}
            </div>
          )}
        </div>
        {!isLoading && (
          <span className="text-xs text-muted-foreground">{prevPeriodLabel} ile kıyas</span>
        )}
      </CardHeader>
      <CardContent className="p-4 sm:p-5">
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[0, 1, 2].map(i => <div key={i} className="h-52 rounded-xl bg-muted animate-pulse" />)}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {stories.map((s, i) => (
                <StoryCard
                  key={s.categoryId ?? '__none__'}
                  s={s}
                  prevLabel={prevLabel}
                  curLabel={curLabel}
                  className={i >= 2 && !showAll ? 'hidden md:block' : undefined}
                />
              ))}
            </div>
            {stories.length > 2 && !showAll && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="md:hidden mt-3 text-sm font-semibold underline underline-offset-4"
              >
                Diğer değişimi göster
              </button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
