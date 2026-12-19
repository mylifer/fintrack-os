'use client'

import Link from 'next/link'
import { ShieldAlert } from 'lucide-react'
import { useDataHealth, requestHealthScan } from '@/lib/data-health/useDataHealth'
import { HEALTH_CHECKS, findingId } from '@/lib/data-health/scan'
import { useHealthDismissed } from '@/lib/data-health/dismiss'

/* Veri sağlığı işareti (kullanıcı seçimi C, 19 Ara 2026): arka plan taraması
   bir sorun bulunca başlıkta küçük "N sorun" düğmesi. Sorun yokken hiç
   görünmez. Basınca Ayarlar → Veri sağlığı açılır ve "Tümünü tara" kendiliğinden
   çalışır; onarım yine orada, önizleyip onaylayarak yapılır.

   `compact`: telefonun üst çubuğu (kalkan ikonu + sayı rozeti, 40 px). */
export function DataHealthPill({ compact = false }: { compact?: boolean }) {
  const { count, findings } = useDataHealth()
  const dismissed = useHealthDismissed()
  if (count === 0) return null

  // Hangi kontrollerden geldiği: fareyle üstüne gelince görünür
  const hidden = new Set(dismissed)
  const byCheck = new Map<string, number>()
  for (const f of findings) {
    if (hidden.has(findingId(f))) continue
    const t = HEALTH_CHECKS[f.check].title
    byCheck.set(t, (byCheck.get(t) ?? 0) + 1)
  }
  const title = `Veri sağlığı: ${[...byCheck].map(([t, n]) => `${t} (${n})`).join(', ')}`
  const label = `Veri sağlığı: ${count} olası sorun. İncelemek için aç.`

  // Telefon: üst çubuktaki diğer düğmelerle aynı boyda kalkan ikonu + sayı
  // rozeti (zil gibi). Geniş bir hap çalışma alanı adını sıkıştırıyordu.
  if (compact) {
    return (
      <Link
        href="/settings#veri-sagligi"
        onClick={requestHealthScan}
        title={title}
        aria-label={label}
        data-testid="data-health-pill"
        className="relative w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-amber-600 dark:text-amber-400 active:bg-secondary/60 transition-colors"
      >
        <ShieldAlert className="w-5 h-5" aria-hidden />
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-700 text-white text-xs font-bold tabular-nums flex items-center justify-center leading-none border-2 border-background">
          {count > 99 ? '99+' : count}
        </span>
      </Link>
    )
  }

  return (
    <Link
      href="/settings#veri-sagligi"
      onClick={requestHealthScan}
      title={title}
      aria-label={label}
      data-testid="data-health-pill"
      className={[
        'h-9 px-3 flex items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold tabular-nums transition-colors flex-shrink-0',
        'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100',
        'dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20',
      ].join(' ')}
    >
      <ShieldAlert className="w-4 h-4 flex-shrink-0" aria-hidden />
      {count} sorun
    </Link>
  )
}
