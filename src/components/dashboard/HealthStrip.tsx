'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { formatCompact } from '@/lib/utils/currency'
import { useFinancialHealth } from '@/lib/hooks/useFinancialHealth'
import { HEALTH_MONTHS_BACK, MAX_SINGLE_ASSET_PCT, type HealthStatus } from '@/lib/utils/financial-health'

/* Telefon ana sayfası → sağlık şeridi (masaüstündeki HealthCard'ın karşılığı).

   Düzen hesap kart şeridiyle aynı dilde: yatay kaydırma, snap, altında nokta
   göstergesi — ama daha kısa kartlar, çünkü net varlık kartı yukarıda kalsın
   (kullanıcı seçimi E, 12 Ara 2026). Sayılar HealthCard ile aynı hook'tan
   geldiği için ikisi asla ayrışamaz. */

const BG: Record<HealthStatus, string> = {
  ok:   'from-emerald-700 to-emerald-500',
  warn: 'from-amber-700 to-amber-500',
  bad:  'from-red-800 to-red-600',
}

const pct1 = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 })

interface Tile {
  key: string
  href: string
  title: string
  status: HealthStatus
  note: string
  value: string
  sub: string
}

function Card({ tile }: { tile: Tile }) {
  return (
    <Link
      href={tile.href}
      aria-label={`${tile.title}: ${tile.value}, ${tile.sub}`}
      className={`snap-start flex-none w-[72%] max-w-xs h-[120px] rounded-3xl p-4 flex flex-col justify-between text-white bg-gradient-to-br ${BG[tile.status]}`}
    >
      <span className="flex items-start justify-between gap-2">
        <b className="text-base font-semibold">{tile.title}</b>
        <span className="text-xs font-medium opacity-85 shrink-0">{tile.note}</span>
      </span>
      <span className="min-w-0">
        <span className="block text-xs opacity-85 truncate">{tile.sub}</span>
        <span className="block text-[26px] leading-tight font-bold tabular-nums truncate">{tile.value}</span>
      </span>
    </Link>
  )
}

export function HealthStrip() {
  const { health, ready } = useFinancialHealth()
  const scroller = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)

  const { runway, savings, concentration } = health

  const tiles: Tile[] = [
    {
      key: 'runway',
      href: '/accounts',
      title: 'Özgürlük',
      status: runway.status,
      note: `hedef ${runway.target} ay`,
      value: runway.months === null ? '—' : `${pct1(runway.months)} ay`,
      sub: runway.shortfall > 0
        ? `hedefe ${formatCompact(runway.shortfall)} eksik`
        : `${formatCompact(runway.cash)} nakit`,
    },
    {
      key: 'savings',
      href: '/reports/monthly',
      title: savings.net < 0 ? 'Aylık açık' : 'Aylık fazla',
      status: savings.status,
      // Eksi işareti yüzde imininin ÖNÜNE gelir: toLocaleString'in ürettiği
      // "%-120,5" okunmuyordu.
      note: savings.rate === null
        ? `son ${HEALTH_MONTHS_BACK} ay`
        : `${savings.rate < 0 ? '−' : ''}%${pct1(Math.abs(savings.rate))}`,
      value: `${savings.net < 0 ? '−' : ''}${formatCompact(Math.abs(savings.net))}`,
      sub: savings.monthsToZero !== null
        ? `nakit ${pct1(savings.monthsToZero)} ay sonra biter`
        : `${formatCompact(savings.income)} gelir · ${formatCompact(savings.expense)} gider`,
    },
    {
      key: 'concentration',
      href: '/investments',
      title: concentration.label ?? 'En büyük varlık',
      status: concentration.status,
      note: `sınır %${MAX_SINGLE_ASSET_PCT}`,
      value: concentration.pct === null ? '—' : `%${pct1(concentration.pct)}`,
      sub: concentration.label === null
        ? 'yatırım yok'
        : `${formatCompact(concentration.value)} tek varlıkta`,
    },
  ]

  function onScroll() {
    const el = scroller.current
    if (!el) return
    const first = el.firstElementChild as HTMLElement | null
    if (!first) return
    const step = first.offsetWidth + 12 // kart + gap-3
    setActive(Math.min(tiles.length - 1, Math.max(0, Math.round(el.scrollLeft / step))))
  }

  if (!ready) {
    return (
      <div className="mt-4 flex gap-3 px-4 overflow-hidden" aria-hidden>
        {[0, 1].map(i => (
          <div key={i} className="flex-none w-[72%] max-w-xs h-[120px] rounded-3xl skel-breathe bg-foreground/[0.08]" />
        ))}
      </div>
    )
  }

  return (
    <div className="mt-4">
      <div
        ref={scroller}
        onScroll={onScroll}
        data-testid="mobile-health-strip"
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-px-4 px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tiles.map(t => <Card key={t.key} tile={t} />)}
      </div>
      <div className="flex justify-center gap-1.5 pt-3" aria-hidden>
        {tiles.map((t, i) => (
          <i key={t.key} className={`h-1.5 rounded-full transition-all ${i === active ? 'w-4 bg-foreground' : 'w-1.5 bg-border'}`} />
        ))}
      </div>
    </div>
  )
}
