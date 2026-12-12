'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import type { Debt, DebtWithRemaining } from '@/types'
import { enrichDebt } from '@/lib/utils/calculations'
import { addMoney, subMoney } from '@/lib/utils/money'
import { isDueSoon } from '@/lib/utils/date'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, softDelete, localBatch, type BatchOp } from '@/lib/sync/engine'
import type { DebtPaidFix } from '@/lib/utils/debt-ledger'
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
  /** Ödenen toplamı defterdeki ödemelerden az kalmış borçları düzeltir
   *  (Ayarlar → Veri Yönetimi; geri alınabilir). Düzeltilen borç sayısı. */
  repairPaidAmounts: (fixes: readonly DebtPaidFix[]) => Promise<number>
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

  repairPaidAmounts: async (fixes) => {
    if (fixes.length === 0) return 0
    const ops: BatchOp[] = fixes.map(f => ({ kind: 'patch', table: 'debts', id: f.debt.id, patch: f.patch }))
    const undoOps: BatchOp[] = fixes.map(f => ({
      kind: 'patch', table: 'debts', id: f.debt.id,
      patch: { paidAmount: f.debt.paidAmount, paidInstallments: f.debt.paidInstallments ?? 0, isSettled: f.debt.isSettled },
    }))
    await localBatch(ops)
    const byId = new Map(fixes.map(f => [f.debt.id, f.patch]))
    set(s => ({ debts: s.debts.map(d => (byId.has(d.id) ? { ...d, ...byId.get(d.id) } : d)) }))
    useUndoStore.getState().pushUndo(`${fixes.length} borcun ödenen tutarı düzeltildi`, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const prev = new Map(fixes.map(f => [f.debt.id, f.debt]))
      set(s => ({ debts: s.debts.map(d => prev.get(d.id) ?? d) }))
    })
    return fixes.length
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

/** Borç ödemesi ekleme/düzenlemesinin yamaları, YAZILMADAN (veri denetimi #5).
 *  Form eskiden işlemi ve borcu ayrı yazıyordu; İşlem Kaydı'nda iki ayrı grup
 *  doğuyor, işlemi geri almak borcu bozuk bırakıyordu. Çağıran bu yamaları
 *  işlem yazmasıyla aynı localBatch'e koyar (transactions.store add/update).
 *  Aritmetik eski recordPayment / revertPayment / adjustPaidAmount ile aynı:
 *  aynı borçta tutar düzeltmesi taksit sayısını değiştirmez. */
export async function debtPaymentEditPatches(
  oldPay: { debtId: string; amount: number } | null,
  newPay: { debtId: string; amount: number } | null,
): Promise<Map<string, Partial<Debt>>> {
  if (oldPay && newPay && oldPay.debtId === newPay.debtId) {
    const delta = subMoney(newPay.amount, oldPay.amount)
    if (delta === 0) return new Map()
    const debt = useDebtStore.getState().debts.find(d => d.id === newPay.debtId)
      ?? (await db.debts.get(newPay.debtId) as Debt | undefined)
    if (!debt || !isLive(debt)) return new Map()
    const paidAmount = Math.max(0, addMoney(debt.paidAmount, delta))
    return new Map([[debt.id, { paidAmount, isSettled: paidAmount >= debt.totalAmount }]])
  }
  const out = oldPay ? await debtPaymentPatches([oldPay], -1) : new Map<string, Partial<Debt>>()
  if (newPay) for (const [id, p] of await debtPaymentPatches([newPay], 1)) out.set(id, { ...out.get(id), ...p })
  return out
}
