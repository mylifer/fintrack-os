'use client'

/* ── Grafik iskeleti ─────────────────────────────────────────────────────────
   Veri hazır olana kadar (useChartsReady) grafiğin yerini tutar. Grafiğin
   kendi biçimini taklit eder — alan/çizgi, çubuk ya da halka — böylece yerine
   gerçek grafik gelince sayfa zıplamaz. Üzerinden yumuşak bir ışık geçer;
   çubuklar sırayla nefes alır. */

type Variant = 'area' | 'bars' | 'donut'

const BARS = [58, 36, 72, 48, 84, 40, 66, 52, 76, 44, 62, 50]

export function ChartSkeleton({ variant = 'area', height = 240, className = '', label = 'Grafik yükleniyor' }: {
  variant?: Variant
  height?: number
  className?: string
  label?: string
}) {
  return (
    <div role="status" aria-label={label} className={`skeleton-sweep relative w-full ${className}`} style={{ height }}>
      {variant === 'bars' && (
        <div className="absolute inset-x-4 top-4 bottom-8 flex items-end gap-2">
          {BARS.map((h, i) => (
            <div key={i} className="flex flex-1 items-end gap-0.5" style={{ height: '100%' }}>
              <div className="skeleton-breathe flex-1 rounded-t bg-muted" style={{ height: `${h}%`, animationDelay: `${i * 90}ms` }} />
              <div className="skeleton-breathe flex-1 rounded-t bg-muted/60" style={{ height: `${h * 0.6}%`, animationDelay: `${i * 90 + 45}ms` }} />
            </div>
          ))}
        </div>
      )}
      {variant === 'area' && (
        <svg className="absolute inset-x-4 top-4 bottom-8 h-[calc(100%-3rem)] w-[calc(100%-2rem)]" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden>
          {[20, 45, 70, 95].map(y => (
            <line key={y} x1="0" x2="400" y1={y} y2={y} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          <path
            d="M0,62 C40,58 70,40 110,44 C150,48 170,30 210,28 C250,26 270,46 310,40 C345,35 370,22 400,20 L400,100 L0,100 Z"
            fill="var(--muted)" opacity="0.7"
          />
          <path
            d="M0,62 C40,58 70,40 110,44 C150,48 170,30 210,28 C250,26 270,46 310,40 C345,35 370,22 400,20"
            fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.25" strokeWidth="2" vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {variant === 'donut' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="size-44 rounded-full border-[20px] border-muted" />
        </div>
      )}
      {variant !== 'donut' && (
        <div className="absolute inset-x-4 bottom-2 flex justify-between">
          {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-2.5 w-8 rounded bg-muted/70" />)}
        </div>
      )}
    </div>
  )
}
