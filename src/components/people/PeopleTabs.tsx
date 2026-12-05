'use client'

import Link from 'next/link'
import { Header } from '@/components/layout/Header'
import { PeopleBoard } from '@/components/people/board/PeopleBoard'
import { cn } from '@/lib/utils'

export type PeopleTab = 'aile' | 'alici'

const TABS: { key: PeopleTab; label: string; note: string }[] = [
  {
    key: 'aile', label: 'Aile üyeleri',
    note: 'Parayı kimin harcadığı ya da kazandığı: sen, eşin, çocuğun. İşlemde "Aile Üyesi" alanına yazılır.',
  },
  {
    key: 'alici', label: 'Alıcılar',
    note: 'Paranın gittiği ya da geldiği yer: market, ev sahibi, işveren. İşlemde "Alıcı" alanına yazılır.',
  },
]

/** Kişiler sayfası: iki ayrı liste, tek sayfa. Sekme adreste durur
 *  (?tur=aile | alici) — geri tuşu ve paylaşılan bağlantı aynı sekmeyi açar. */
export function PeopleTabs({ tab }: { tab: PeopleTab }) {
  const current = TABS.find(t => t.key === tab) ?? TABS[0]
  return (
    <>
      <Header
        title="Kişiler"
        below={
          <div className="flex flex-col gap-2 px-6 pb-3">
            <div role="tablist" aria-label="Kişi türü" className="flex w-fit gap-1 rounded-xl bg-secondary/60 p-1">
              {TABS.map(t => (
                <Link
                  key={t.key}
                  href={`/kisiler?tur=${t.key}`}
                  replace
                  role="tab"
                  aria-selected={t.key === tab}
                  className={cn(
                    'h-8 px-4 inline-flex items-center rounded-lg text-sm font-medium transition-colors',
                    t.key === tab ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                </Link>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{current.note}</p>
          </div>
        }
      />
      {/* key: sekme değişince arama/sıralama durumu sıfırlansın */}
      <PeopleBoard key={tab} variant={tab === 'aile' ? 'member' : 'recipient'} />
    </>
  )
}
