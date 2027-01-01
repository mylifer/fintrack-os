'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { TripFormModal } from '@/components/trips/TripFormModal'
import { tripDates, tripLength } from '@/components/trips/trip-text'
import { useCategoryStore, useTransactionStore, useTripsStore, useWorkspaceStore, selectActiveReadOnly } from '@/store'
import { sortTrips, tripSummary } from '@/lib/trips'
import { useMounted } from '@/lib/hooks/useMounted'
import { useTripInput } from '@/lib/hooks/useTripInput'
import { formatCurrency } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'

/* Seyahatler — adı ve tarihleri olan dönemler. O günlerdeki harcamalar
   kendiliğinden bağlanır; kurallar lib/trips'te. */

export default function TripsPage() {
  return useMounted() ? <Trips /> : <Header title="Seyahatler" />
}

function Trips() {
  const router     = useRouter()
  const trips      = useTripsStore(s => s.trips)
  const ready      = useTripsStore(s => s.ready)
  const txsReady   = useTransactionStore(s => s.ready)
  const categories = useCategoryStore(s => s.categories)
  const readOnly   = useWorkspaceStore(selectActiveReadOnly)
  const inputFor   = useTripInput()
  const [adding, setAdding] = useState(false)

  const asOf = today()
  const rows = useMemo(
    () => sortTrips(trips, asOf).map(trip => ({ trip, s: tripSummary(trip, inputFor(trip)) })),
    [trips, asOf, inputFor],
  )
  const catName = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories])

  return (
    <>
      <Header title="Seyahatler" action={{ label: 'Seyahat Ekle', onClick: () => setAdding(true) }} />
      <div className="p-6 flex flex-col gap-4">
        {ready && rows.length === 0 ? (
          <EmptyState
            icon="✈"
            title="Henüz seyahat yok"
            description="Adını ve tarihlerini yaz; o günlerdeki harcamaların kendiliğinden bağlansın. Dönünce ne kadar harcadığını görürsün. Geçmiş bir tatil de ekleyebilirsin."
            action={readOnly ? undefined : <Button size="sm" onClick={() => setAdding(true)}>Seyahat Ekle</Button>}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {rows.map(({ trip, s }) => {
              const top = s.categories[0]
              return (
                <Link
                  key={trip.id} href={`/trips/${trip.id}`} data-testid="trip-card"
                  className="rounded-xl border border-border bg-card p-5 flex flex-col gap-3 transition-colors hover:bg-secondary/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold truncate">{trip.name}</span>
                      <span className="block text-xs text-muted-foreground mt-0.5">{tripDates(trip.startDate, trip.endDate)} · {tripLength(s)}</span>
                    </span>
                    {s.status === 'active' && <Badge variant="ok">Sürüyor</Badge>}
                    {s.status === 'upcoming' && <Badge variant="info">Yaklaşıyor</Badge>}
                  </div>
                  {/* İşlemler yüklenmeden ₺0 yazılmasın */}
                  <span className="text-xl font-medium tabular-nums">{txsReady ? formatCurrency(s.total) : '…'}</span>
                  <span className="text-xs text-muted-foreground">
                    {s.items.length === 0 ? (s.status === 'upcoming' ? 'Başlayınca harcamaların burada toplanır' : 'Harcama yok') : [
                      s.daily !== null && `Günde ${formatCurrency(s.daily)}`,
                      top && `en çok ${top.categoryId ? catName.get(top.categoryId) ?? 'Kategorisiz' : 'Kategorisiz'}`,
                    ].filter(Boolean).join(' · ') || `${s.items.length} harcama`}
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </div>
      <TripFormModal open={adding} onClose={() => setAdding(false)} onSaved={id => router.push(`/trips/${id}`)} />
    </>
  )
}
