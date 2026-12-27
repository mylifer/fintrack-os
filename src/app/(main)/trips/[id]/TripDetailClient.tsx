'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { IconListCheck, IconPencil, IconTrash } from '@tabler/icons-react'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CatMark, KpiCard, Section, ShareRow } from '@/components/reports/summary-bits'
import { TransactionList } from '@/components/transactions/TransactionList'
import { TripFormModal } from '@/components/trips/TripFormModal'
import { TripPicker } from '@/components/trips/TripPicker'
import { SKIP_LABEL, tripDates, tripLength } from '@/components/trips/trip-text'
import { useCategoryStore, useTransactionStore, useTripsStore, useWorkspaceStore, selectActiveReadOnly } from '@/store'
import { tripSummary } from '@/lib/trips'
import { useMounted } from '@/lib/hooks/useMounted'
import { useTripInput } from '@/lib/hooks/useTripInput'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import type { Trip } from '@/types'

export default function TripDetailClient({ id }: { id: string }) {
  const mounted  = useMounted()
  const trip     = useTripsStore(s => s.trips.find(t => t.id === id))
  const ready    = useTripsStore(s => s.ready)
  const txsReady = useTransactionStore(s => s.ready)
  const remove   = useTripsStore(s => s.remove)
  const router   = useRouter()
  // Silinen seyahatten listeye dönerken "bulunamadı" görünmesin
  const [leaving, setLeaving] = useState(false)
  if (!mounted || !ready || !txsReady || leaving) return <BackBar />
  if (trip) {
    return (
      <TripDetail
        trip={trip}
        onRemove={() => {
          setLeaving(true)
          remove(trip.id).then(() => router.push('/trips'), err => { console.error('[trip:remove]', err); setLeaving(false) })
        }}
      />
    )
  }
  return (
    <>
      <BackBar />
      <EmptyState icon="✈" title="Seyahat bulunamadı" description="Silinmiş ya da başka bir alanda olabilir."
        action={<Link href="/trips" className={buttonVariants({ size: 'sm' })}>Seyahatlere dön</Link>} />
    </>
  )
}

function BackBar({ children }: { children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30">
      <Link href="/trips" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors">
        <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15} aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
        </svg>
        Seyahatler
      </Link>
      <div className="ml-auto flex items-center gap-1">{children}</div>
    </div>
  )
}

function TripDetail({ trip, onRemove }: { trip: Trip; onRemove: () => void }) {
  const setMember  = useTripsStore(s => s.setMember)
  const categories = useCategoryStore(s => s.categories)
  const readOnly   = useWorkspaceStore(selectActiveReadOnly)
  const inputFor   = useTripInput()
  const [editing, setEditing] = useState(false)
  const [picking, setPicking] = useState(false)

  const input = useMemo(() => inputFor(trip), [inputFor, trip])
  const s     = useMemo(() => tripSummary(trip, input), [trip, input])
  const catById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  const cat = (id: string | null) => (id ? catById.get(id) : undefined)
  const top = s.categories[0]

  const iconBtn = 'size-11 lg:size-8 flex items-center justify-center rounded-lg text-muted-foreground transition-colors'
  const sub = 'text-xs text-muted-foreground'

  return (
    <>
      <BackBar>
        {!readOnly && (
          <>
            <button type="button" onClick={() => setEditing(true)} aria-label="Seyahati düzenle" title="Düzenle" className={`${iconBtn} hover:text-foreground hover:bg-accent`}>
              <IconPencil size={16} />
            </button>
            <button
              type="button" aria-label="Seyahati sil" title="Sil" className={`${iconBtn} hover:text-destructive hover:bg-destructive/10`}
              onClick={onRemove}
            >
              <IconTrash size={16} />
            </button>
          </>
        )}
      </BackBar>

      <div className="p-4 pb-28 lg:p-6 flex flex-col gap-5" data-testid="trip-detail">
        <div>
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-lg font-semibold truncate">{trip.name}</h1>
            {s.status === 'active' && <Badge variant="ok">Sürüyor</Badge>}
            {s.status === 'upcoming' && <Badge variant="info">Yaklaşıyor</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{tripDates(trip.startDate, trip.endDate)} · {tripLength(s)}</p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard title="Toplam harcama" value={formatCurrency(s.total)}>
            <div className={sub}>{s.items.length} harcama</div>
          </KpiCard>
          <KpiCard title="Günlük ortalama" value={s.daily === null ? '—' : formatCurrency(s.daily)}>
            <div className={sub}>{s.status === 'upcoming' ? 'Seyahat başlayınca hesaplanır' : `${s.elapsed} günün ortalaması`}</div>
          </KpiCard>
          <KpiCard title="En çok harcadığın" value={top ? cat(top.categoryId)?.name ?? 'Kategorisiz' : '—'}>
            {top && <div className={sub}>{formatCurrency(top.amount)} · %{Math.round(top.share)}</div>}
          </KpiCard>
          <KpiCard title="Başka günlerde ödenen" value={formatCurrency(s.outside)}>
            <div className={sub}>{s.outside === 0 ? 'Bileti ya da oteli önceden aldıysan ekle' : 'Günlük ortalamaya girmez'}</div>
          </KpiCard>
        </div>

        {(s.categories.length > 0 || s.skipped.length > 0) && (
          <div className="grid gap-5 lg:grid-cols-2 items-start">
            {s.categories.length > 0 && (
              <Section title="Neye harcadın">
                <ul className="flex flex-col gap-3">
                  {s.categories.map(c => (
                    <ShareRow
                      key={c.categoryId ?? 'none'}
                      mark={<CatMark icon={cat(c.categoryId)?.icon} color={cat(c.categoryId)?.color} />}
                      name={cat(c.categoryId)?.name ?? 'Kategorisiz'} note={`%${Math.round(c.share)}`}
                      amount={c.amount} max={s.categories[0].amount} color={cat(c.categoryId)?.color}
                    />
                  ))}
                </ul>
              </Section>
            )}
            {s.skipped.length > 0 && (
              <Section title="Bu günlerde olup sayılmayanlar">
                <ul className="flex flex-col divide-y divide-border/60 -my-2">
                  {s.skipped.map(({ tx, reason }) => (
                    <li key={tx.id} className="flex items-center gap-3 py-2.5" data-testid="trip-skipped">
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm truncate">{tx.description}</span>
                        <span className="block text-xs text-muted-foreground truncate">{formatDate(tx.date, 'd MMM')} · {SKIP_LABEL[reason]}</span>
                      </span>
                      <span className="text-sm font-medium tabular-nums whitespace-nowrap">{formatCurrency(tx.amount, tx.currency)}</span>
                      {!readOnly && (
                        <Button size="sm" variant="secondary" className="rounded-lg h-8" aria-label={`${tx.description} harcamasını seyahate ekle`}
                          onClick={() => void setMember(trip.id, tx, true, input)}>
                          Ekle
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Harcamalar</h2>
            {!readOnly && (
              <Button size="sm" variant="secondary" className="rounded-lg" onClick={() => setPicking(true)}>
                <IconListCheck size={16} /> Harcamaları seç
              </Button>
            )}
          </div>
          <TransactionList
            dense pageScroll showAccount transactions={s.items} heightClass="max-h-[calc(100dvh-160px)]"
            emptyTitle="Henüz harcama yok"
            emptyDescription={s.status === 'upcoming' ? 'Seyahat başlayınca harcamaların burada görünür.' : 'Bu tarihlerde seyahate sayılan harcama yok.'}
          />
        </div>
      </div>

      <TripFormModal open={editing} trip={trip} onClose={() => setEditing(false)} />
      <TripPicker open={picking} onClose={() => setPicking(false)} trip={trip} input={input} summary={s} />
    </>
  )
}
