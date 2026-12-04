'use client'

/* ── Grafik iskeleti — "Kalem" ───────────────────────────────────────────────
   Veri hazır olana kadar (useChartsReady) grafiğin yerini tutar. Grafiğin
   kendi biçimini taklit eder — alan/çizgi, çubuk ya da halka — böylece yerine
   gerçek grafik gelince sayfa zıplamaz. Çizgi kendini çizer, altı dolar, sonra
   yavaşça söner ve baştan başlar; çubuklar soldan sağa sırayla büyür. Hareket
   azaltma tercihinde globals.css animasyonları durdurur, sakin iskelet kalır. */

type Variant = 'area' | 'bars' | 'donut'

const BARS = [52, 34, 70, 46, 82, 38, 64, 50, 76, 42, 60, 88]
const LINE = 'M0,70 C30,66 55,48 90,52 C125,56 150,36 185,34 C220,32 245,52 280,46 C315,40 345,24 400,20'
const FILL = `${LINE} L400,120 L0,120 Z`

export function ChartSkeleton({ variant = 'area', height = 240, className = '', label = 'Grafik yükleniyor' }: {
  variant?: Variant
  height?: number
  className?: string
  label?: string
}) {
  return (
    <div role="status" aria-label={label} className={`relative w-full overflow-hidden ${className}`} style={{ height }}>
      {variant !== 'donut' && (
        <div className="absolute inset-x-4 top-4 bottom-8 flex flex-col justify-between" aria-hidden>
          {[0, 1, 2, 3].map(i => <div key={i} className="h-px bg-border/70" />)}
        </div>
      )}
      {variant === 'bars' && (
        <div className="absolute inset-x-5 top-6 bottom-8 flex items-end gap-2" aria-hidden>
          {BARS.map((h, i) => (
            <div
              key={i}
              className="kalem-grow flex-1 rounded-t-md rounded-b-sm bg-muted-foreground/15"
              style={{ height: `${h}%`, animationDelay: `${i * 60}ms` }}
            />
          ))}
        </div>
      )}
      {variant === 'area' && (
        <svg className="absolute inset-x-4 top-4 bottom-8 h-[calc(100%-3rem)] w-[calc(100%-2rem)]" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden>
          <path className="kalem-fill" d={FILL} />
          <path className="kalem-line" d={LINE} pathLength={1} vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {variant === 'donut' && (
        <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
          <svg className="size-44 -rotate-90" viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="40" fill="none" stroke="var(--muted)" strokeWidth="12" />
            <circle className="kalem-line kalem-ring" cx="50" cy="50" r="40" pathLength={1} />
          </svg>
        </div>
      )}
      {variant !== 'donut' && (
        <div className="absolute inset-x-4 bottom-2 flex justify-between" aria-hidden>
          {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-2 w-8 rounded bg-muted" />)}
        </div>
      )}
    </div>
  )
}
