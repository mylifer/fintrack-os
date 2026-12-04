'use client'

/* ── Grafik iskeleti — "Kenar ışını" ─────────────────────────────────────────
   Veri hazır olana kadar (useChartsReady) grafiğin yerini tutar. Grafiğin
   kendi biçimini taklit eder — alan, çubuk ya da halka — böylece yerine gerçek
   grafik gelince sayfa zıplamaz. Hayalet grafik sakince nefes alır; iskeleti
   taşıyan kartın kenarında ince bir ışık dolaşır (globals.css: .skel-beam).
   Kök bilerek konumsuz (position: static): ışın en yakın konumlu ataya, yani
   karta oturur. Hareket azaltma tercihinde ışın gizlenir, nefes durur. */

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
    <div role="status" aria-label={label} className={`w-full ${className}`}>
      <span className="skel-beam" aria-hidden><span /></span>
      <div className="relative w-full overflow-hidden" style={{ height }}>
        {variant !== 'donut' && (
          <div className="absolute inset-x-4 top-4 bottom-8 flex flex-col justify-between" aria-hidden>
            {[0, 1, 2, 3].map(i => <div key={i} className="h-px bg-border/70" />)}
          </div>
        )}
        {variant === 'bars' && (
          <div className="skel-breathe absolute inset-x-5 top-6 bottom-8 flex items-end gap-2" aria-hidden>
            {BARS.map((h, i) => (
              <div key={i} className="flex-1 rounded-t-md rounded-b-sm bg-muted-foreground/15" style={{ height: `${h}%` }} />
            ))}
          </div>
        )}
        {variant === 'area' && (
          <svg className="skel-breathe absolute inset-x-4 top-4 bottom-8 h-[calc(100%-3rem)] w-[calc(100%-2rem)]" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden>
            <path d={FILL} fill="color-mix(in oklab, var(--foreground) 8%, transparent)" />
            <path d={LINE} fill="none" stroke="color-mix(in oklab, var(--foreground) 35%, transparent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          </svg>
        )}
        {variant === 'donut' && (
          <div className="skel-breathe absolute inset-0 flex items-center justify-center" aria-hidden>
            <svg className="size-44" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="40" fill="none" stroke="var(--muted)" strokeWidth="12" />
            </svg>
          </div>
        )}
        {variant !== 'donut' && (
          <div className="absolute inset-x-4 bottom-2 flex justify-between" aria-hidden>
            {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-2 w-8 rounded bg-muted" />)}
          </div>
        )}
      </div>
    </div>
  )
}
