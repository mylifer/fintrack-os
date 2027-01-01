'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import type { Transaction, Trip } from '@/types'
import { setTripMember, type TripInput } from '@/lib/trips'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, softDelete } from '@/lib/sync/engine'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import { loadEntities } from './entity-helpers'
import { useUndoStore } from './undo.store'

/* Seyahatler store'u. Harcamalar ve toplamlar burada TUTULMAZ — her render'da
   lib/trips ile işlemlerden türetilir. */

export type TripPatch = Partial<Pick<Trip, 'name' | 'startDate' | 'endDate' | 'includedIds' | 'excludedIds'>>

interface TripsState {
  trips: Trip[]
  ready: boolean
  load: () => Promise<void>
  add: (trip: Trip) => Promise<void>
  update: (id: string, patch: TripPatch) => Promise<void>
  /** Bir harcamayı seyahate elle ekler / çıkarır */
  setMember: (id: string, tx: Transaction, member: boolean, input: TripInput) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** Art arda işaretlenen kutular birbirinin değişikliğini ezmesin */
let memberQueue: Promise<void> = Promise.resolve()

export const useTripsStore = create<TripsState>()((set, get) => ({
  trips: [],
  ready: false,

  load: async () => {
    const trips = await loadEntities<Trip>(
      'trips', 'trips',
      async () => (await db.trips.toArray()).filter(isLive).filter(rowInActiveWorkspace),
    )
    set({ trips, ready: true })
  },

  add: async (trip) => {
    await localUpsert('trips', trip)
    set(s => ({ trips: [...s.trips, trip] }))
  },

  update: async (id, patch) => {
    const full = { ...patch, updatedAt: new Date().toISOString() }
    await localPatch('trips', id, full)
    set(s => ({ trips: s.trips.map(t => (t.id === id ? { ...t, ...full } : t)) }))
  },

  setMember: (id, tx, member, input) => {
    const run = memberQueue.then(async () => {
      const trip = get().trips.find(t => t.id === id)
      if (trip) await get().update(id, setTripMember(trip, tx, member, input))
    })
    memberQueue = run.catch(() => {})
    return run
  },

  remove: async (id) => {
    const trip = get().trips.find(t => t.id === id)
    await softDelete('trips', id)
    set(s => ({ trips: s.trips.filter(t => t.id !== id) }))
    if (trip) {
      useUndoStore.getState().pushUndo('Seyahat silindi', async () => {
        await localPatch('trips', id, { deleted_at: null })
        set(s => ({ trips: [...s.trips, trip] }))
      })
    }
  },
}))
