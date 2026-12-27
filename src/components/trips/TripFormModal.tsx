'use client'

import { useMemo, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/button'
import { useTripsStore } from '@/store'
import { defaultTripDates, tripSummary } from '@/lib/trips'
import { useTripInput } from '@/lib/hooks/useTripInput'
import { formatCurrency } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'
import type { Trip } from '@/types'

const isDay = (s: string) => /^20\d{2}-\d{2}-\d{2}$/.test(s)

export function TripFormModal({ open, trip, onClose, onSaved }: {
  open: boolean
  /** Düzenlenen seyahat; yoksa yeni */
  trip?: Trip
  onClose: () => void
  onSaved?: (id: string) => void
}) {
  return (
    <Modal open={open} onClose={onClose} title={trip ? 'Seyahati Düzenle' : 'Seyahat Ekle'} size="sm">
      <TripForm trip={trip} onClose={onClose} onSaved={onSaved} />
    </Modal>
  )
}

function TripForm({ trip, onClose, onSaved }: { trip?: Trip; onClose: () => void; onSaved?: (id: string) => void }) {
  const add    = useTripsStore(s => s.add)
  const update = useTripsStore(s => s.update)
  const inputFor = useTripInput()
  const [name, setName]   = useState(trip?.name ?? '')
  const [dates, setDates] = useState(() => trip ? { startDate: trip.startDate, endDate: trip.endDate } : defaultTripDates(today()))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  const { startDate, endDate } = dates
  const complete = isDay(startDate) && isDay(endDate)
  const reversed = complete && endDate < startDate
  const canSave = !!name.trim() && complete && !reversed

  // Kaydetmeden önce kaç harcamanın bağlanacağı
  const preview = useMemo(() => {
    if (!complete || reversed) return null
    const s = tripSummary({ id: '', name: '', createdAt: '', updatedAt: '', ...trip, startDate, endDate }, inputFor({ workspaceId: trip?.workspaceId }))
    if (s.items.length > 0) return `${s.items.length} harcama bağlanacak: ${formatCurrency(s.total)}`
    return s.status === 'past' ? 'Bu tarihlerde seyahate sayılacak harcama yok.' : 'O günlerde girdiğin harcamalar kendiliğinden bağlanacak.'
  }, [complete, reversed, trip, startDate, endDate, inputFor])

  async function save() {
    if (!canSave || saving) return
    setSaving(true)
    setFailed(false)
    try {
      const fields = { name: name.trim(), startDate, endDate }
      if (trip) await update(trip.id, fields)
      const id = trip?.id ?? crypto.randomUUID()
      if (!trip) {
        const now = new Date().toISOString()
        await add({ id, ...fields, includedIds: null, excludedIds: null, createdAt: now, updatedAt: now })
      }
      onClose()
      onSaved?.(id)
    } catch (err) {
      console.error('[trip:save]', err)
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void save() }}>
      <Input label="Seyahatin adı" value={name} onChange={e => setName(e.target.value)} placeholder="Kapadokya" maxLength={80} autoFocus />
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="Başlangıç" type="date" value={startDate}
          // Başlangıç bitişi geçerse bitiş de kayar
          onChange={e => { const v = e.target.value; setDates(d => ({ startDate: v, endDate: isDay(v) && d.endDate < v ? v : d.endDate })) }}
        />
        <Input label="Bitiş" type="date" value={endDate} min={startDate} onChange={e => { const v = e.target.value; setDates(d => ({ ...d, endDate: v })) }} />
      </div>
      <p className={`-mt-1 text-xs ${reversed ? 'text-destructive' : 'text-muted-foreground'}`} data-testid="trip-preview">
        {reversed ? 'Bitiş, başlangıçtan önce olamaz.' : preview ?? 'Başlangıç ve bitiş tarihini seç.'}
      </p>
      <p className="-mt-2 text-xs text-muted-foreground">Kira gibi düzenli ödemeler, abonelikler ve borç ödemeleri sayılmaz.</p>
      {failed && <p className="text-xs text-destructive">Kaydedilemedi. Tekrar dene.</p>}
      <div className="flex flex-col gap-2">
        <Button type="submit" loading={saving} disabled={!canSave} fullWidth>{trip ? 'Güncelle' : 'Ekle'}</Button>
        <Button type="button" variant="secondary" onClick={onClose} fullWidth>İptal</Button>
      </div>
    </form>
  )
}
