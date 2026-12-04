'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import type { Debt, DebtWithRemaining } from '@/types'
import { enrichDebt } from '@/lib/utils/calculations'
import { isDueSoon } from '@/lib/utils/date'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, softDelete } from '@/lib/sync/engine'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import { loadEntities } from './entity-helpers'
import { useUndoStore, type RemoveOptions } from './undo.store'

interface DebtState {
  debts: Debt[]
  loading: boolean
  /** İlk yükleme bitti (grafikler bunu bekler; bkz. useChartsReady). */
  ready: boolean
  load: () => Promise<void>
  add: (debt: Debt) => Promise<void>
  update: (id: string, patch: Partial<Debt>) => Promise<void>
  remove: (id: string, opts?: RemoveOptions) => Promise<void>
  /** Record a NEW payment: +amount and +1 installment. `amount` is in the debt's
   *  (TRY) base currency — callers must normalize foreign-account payments first. */
  recordPayment: (id: string, amount: number) => Promise<void>
  /** Reverse a WHOLE payment: -amount and -1 installment (delete/cascade/edit-away). */
  revertPayment: (id: string, amount: number) => Promise<void>
  /** Adjust paidAmount by delta only, WITHOUT touching installment count
   *  (used when the amount of an existing payment is edited). */
  adjustPaidAmount: (id: string, delta: number) => Promise<void>
  /** recordPayment (+1) / revertPayment (−1) yamalarını YAZMADAN hesaplar —
   *  çağıran bunları kendi atomik localBatch'ine koyar. */
  paymentPatches: (
    changes: { debtId: string; amount: number }[],
    sign: 1 | -1,
    /** Bellekte olmayan (başka çalışma alanına ait) borçlar — bkz. debtPaymentPatches. */
    extraDebts?: readonly Debt[],
  ) => Map<string, Partial<Debt>>
  /** Yazılmış yamaları bellekteki listeye uygular (outbox'a yazmaz). */
  applyLocal: (patches: Map<string, Partial<Debt>>) => void
  getActive: () => DebtWithRemaining[]
  getDueSoon: (days?: number) => DebtWithRemaining[]
}

export const useDebtStore = create<DebtState>()((set, get) => ({
  debts: [],
  loading: false,
  ready: false,

  load: async () => {
    set({ loading: true })
    const debts = await loadEntities<Debt>(
      'debts', 'debts',
      async () => (await db.debts.toArray()).filter(isLive).filter(rowInActiveWorkspace),
    )
    set({ debts, loading: false, ready: true })
  },

  add: async (debt) => {
    // The outbox snapshot strips DebtWithRemaining computed fields.
    await localUpsert('debts', debt)
    set(s => ({ debts: [...s.debts, debt] }))
  },

  update: async (id, patch) => {
    await localPatch('debts', id, patch as Record<string, unknown>)
    set(s => ({
      debts: s.debts.map(d => d.id === id ? { ...d, ...patch } : d),
    }))
  },

  remove: async (id, opts) => {
    const debt = get().debts.find(d => d.id === id)
    await softDelete('debts', id) // C3 — soft delete via durable outbox
    set(s => ({ debts: s.debts.filter(d => d.id !== id) }))
    if (debt && opts?.undoable !== false) {
      useUndoStore.getState().pushUndo('Borç silindi', async () => {
        await localPatch('debts', id, { deleted_at: null })
        set(s => ({ debts: [...s.debts, debt] }))
      })
    }
  },

  recordPayment: async (id, amount) => {
    const debt = get().debts.find(d => d.id === id)
    if (!debt) return
    const paidAmount = Math.round((debt.paidAmount + amount) * 100) / 100
    // Negatif tutar bir ödemenin geri alınmasıdır → taksit sayısını azalt (0'ın altına düşme)
    const installmentDelta = amount < 0 ? -1 : amount > 0 ? 1 : 0
    const paidInstallments = Math.max(0, (debt.paidInstallments ?? 0) + installmentDelta)
    const isSettled = paidAmount >= debt.totalAmount
    const patch = { paidAmount, paidInstallments, isSettled }

    await localPatch('debts', id, patch)
    set(s => ({
      debts: s.debts.map(d => d.id === id ? { ...d, ...patch } : d),
    }))
  },

  revertPayment: async (id, amount) => {
    const debt = get().debts.find(d => d.id === id)
    if (!debt) return
    const paidAmount = Math.round(Math.max(0, debt.paidAmount - amount) * 100) / 100
    const paidInstallments = Math.max(0, (debt.paidInstallments ?? 0) - 1)
    const isSettled = paidAmount >= debt.totalAmount
    const patch = { paidAmount, paidInstallments, isSettled }
    await localPatch('debts', id, patch)
    set(s => ({ debts: s.debts.map(d => d.id === id ? { ...d, ...patch } : d) }))
  },

  adjustPaidAmount: async (id, delta) => {
    const debt = get().debts.find(d => d.id === id)
    if (!debt) return
    const paidAmount = Math.round(Math.max(0, debt.paidAmount + delta) * 100) / 100
    const isSettled = paidAmount >= debt.totalAmount
    const patch = { paidAmount, isSettled }
    await localPatch('debts', id, patch)
    set(s => ({ debts: s.debts.map(d => d.id === id ? { ...d, ...patch } : d) }))
  },

  paymentPatches: (changes, sign, extraDebts) => {
    // recordPayment/revertPayment ile AYNI aritmetik, ama yazmadan: çağıran
    // yamaları kendi localBatch'ine koyar ki işlem silme ve borç geri alma
    // tek IndexedDB işleminde olsun (denetim #22). Aynı borca birden çok
    // değişiklik (taksit grubu) sırayla birikir.
    const working = new Map<string, Debt>()
    for (const { debtId, amount } of changes) {
      const debt = working.get(debtId)
        ?? get().debts.find(d => d.id === debtId)
        ?? extraDebts?.find(d => d.id === debtId)
      if (!debt) continue
      let paidAmount: number
      let paidInstallments: number
      if (sign < 0) {
        paidAmount = Math.round(Math.max(0, debt.paidAmount - amount) * 100) / 100
        paidInstallments = Math.max(0, (debt.paidInstallments ?? 0) - 1)
      } else {
        paidAmount = Math.round((debt.paidAmount + amount) * 100) / 100
        const delta = amount < 0 ? -1 : amount > 0 ? 1 : 0
        paidInstallments = Math.max(0, (debt.paidInstallments ?? 0) + delta)
      }
      working.set(debtId, { ...debt, paidAmount, paidInstallments, isSettled: paidAmount >= debt.totalAmount })
    }
    return new Map([...working].map(([id, d]) => [id, {
      paidAmount: d.paidAmount, paidInstallments: d.paidInstallments, isSettled: d.isSettled,
    }]))
  },

  applyLocal: (patches) => {
    if (patches.size === 0) return
    set(s => ({ debts: s.debts.map(d => patches.has(d.id) ? { ...d, ...patches.get(d.id) } : d) }))
  },

  getActive: () => get().debts.filter(d => !d.isSettled).map(enrichDebt),

  getDueSoon: (days = 7) =>
    get().debts
      .filter(d => !d.isSettled && d.dueDate && isDueSoon(d.dueDate, days))
      .map(enrichDebt),
}))

/** paymentPatches'in çalışma alanından bağımsız hâli. Bellekte yalnız AKTİF
 *  alanın borçları vardır; çalışma alanları arası borç ödemesinde borç başka
 *  alana aittir → eksik borçlar ham Dexie'den okunur. Yamalar YAZILMAZ: çağıran
 *  kendi atomik localBatch'ine koyar, sonra applyLocal ile belleğe yansıtır
 *  (applyLocal yalnız yüklü borçlara dokunur). */
export async function debtPaymentPatches(
  changes: { debtId: string; amount: number }[],
  sign: 1 | -1,
): Promise<Map<string, Partial<Debt>>> {
  const state = useDebtStore.getState()
  if (changes.length === 0) return new Map()
  const loaded = new Set(state.debts.map(d => d.id))
  const missing = [...new Set(changes.map(c => c.debtId))].filter(id => !loaded.has(id))
  const extra = missing.length === 0
    ? []
    : (await db.debts.bulkGet(missing)).filter((d): d is Debt => !!d && isLive(d))
  return state.paymentPatches(changes, sign, extra)
}
