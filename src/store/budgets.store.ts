'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import type { Budget, BudgetWithSpent, Transaction, MonthYear } from '@/types'
import { enrichBudget, getBudgetCategoryIds, isMonthlyCategoryBudget, isTotalBudget, totalBudgetId, TOTAL_BUDGET_CATEGORY } from '@/lib/utils/calculations'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, softDelete } from '@/lib/sync/engine'
import { getActiveWorkspaceId, maintenanceWritesAllowed, rowInActiveWorkspace, isAllWorkspaces } from '@/lib/workspace-context'
import { loadEntities } from './entity-helpers'
import { useCategoryStore } from './categories.store'
import { useUndoStore, type RemoveOptions } from './undo.store'

// Display-name snapshot: join the names of the budget's currently-live
// categories. Returns '' when none resolve (nothing safe to stamp).
function liveCategoryName(budget: Pick<Budget, 'categoryId'>): string {
  const categories = useCategoryStore.getState().categories
  if (categories.length === 0) return ''
  const names = getBudgetCategoryIds(budget as Budget)
    .map(id => categories.find(c => c.id === id)?.name)
    .filter((n): n is string => Boolean(n))
  return names.join(', ')
}

interface BudgetState {
  budgets: Budget[]
  loading: boolean
  ready: boolean
  load: () => Promise<void>
  add: (budget: Budget) => Promise<void>
  update: (id: string, patch: Partial<Budget>) => Promise<void>
  remove: (id: string, opts?: RemoveOptions) => Promise<void>
  getMonthBudgets: (my: MonthYear, transactions: Transaction[]) => BudgetWithSpent[]
  /** Aktif alanın toplam aylık harcama limitini koyar/günceller; null ya da
   *  ≤ 0 limiti kaldırır (tombstone). Bkz. calculations.ts → isTotalBudget. */
  setTotalLimit: (amount: number | null, alertThreshold?: number) => Promise<void>
}

/** Aktif alanın toplam aylık limiti (yoksa undefined). Store yalnız aktif
 *  alanın satırlarını tutar; kimlik alandan türediği için en çok bir tane. */
export function selectTotalBudget(s: Pick<BudgetState, 'budgets'>): Budget | undefined {
  return s.budgets.find(isTotalBudget)
}

export const useBudgetStore = create<BudgetState>()((set, get) => ({
  budgets: [],
  loading: false,
  ready: false,

  load: async () => {
    set({ loading: true })
    // "Tüm alanlar" birleşik görünümünde bütçe gösterilmez: bütçeler alan
    // başınadır, birleşen kategorilerde iki alanın bütçesi aynı harcamayı
    // iki kez sayardı. Bütçe sayfası bunu açıklar (budgets/page.tsx).
    if (isAllWorkspaces()) { set({ budgets: [], loading: false, ready: true }); return }
    const budgets = await loadEntities<Budget>(
      'budgets', 'budgets',
      async () => (await db.budgets.toArray()).filter(isLive).filter(rowInActiveWorkspace),
    )
    // BACKFILL — capture the name snapshot for legacy budgets WHILE their
    // category is still alive, so it survives a later deletion. Categories load
    // in DataProvider Phase 1 (before budgets), so live categories are here.
    // Guard: skip if the category store isn't ready yet. Durable-migration
    // pattern (mirror categories.store load): patch in-memory + flow through the
    // outbox via localPatch.
    const toStamp: Array<{ id: string; categoryName: string }> = []
    // Salt okuma alanında (0028) bakım yazması denenmez (bkz. maintenanceWritesAllowed)
    if (useCategoryStore.getState().categories.length > 0 && maintenanceWritesAllowed()) {
      for (const b of budgets) {
        if (b.categoryName || isTotalBudget(b)) continue
        const categoryName = liveCategoryName(b)
        if (categoryName) {
          b.categoryName = categoryName
          toStamp.push({ id: b.id, categoryName })
        }
      }
    }
    set({ budgets, loading: false, ready: true })
    for (const { id, categoryName } of toStamp) {
      await localPatch('budgets', id, { categoryName })
    }
  },

  add: async (budget) => {
    // The outbox snapshot strips BudgetWithSpent computed fields (spent, etc.).
    // Belt-and-suspenders: stamp the name snapshot if the caller didn't.
    const entry: Budget = budget.categoryName
      ? budget
      : (() => { const n = liveCategoryName(budget); return n ? { ...budget, categoryName: n } : budget })()
    await localUpsert('budgets', entry)
    set(s => ({ budgets: [...s.budgets, entry] }))
  },

  update: async (id, patch) => {
    // Belt-and-suspenders: if the category is changing but no name snapshot was
    // supplied, resolve it from the incoming categoryId.
    let p = patch
    if (patch.categoryId !== undefined && patch.categoryName === undefined) {
      const categoryName = liveCategoryName({ categoryId: patch.categoryId })
      if (categoryName) p = { ...patch, categoryName }
    }
    await localPatch('budgets', id, p as Record<string, unknown>)
    set(s => ({
      budgets: s.budgets.map(b => b.id === id ? { ...b, ...p } : b),
    }))
  },

  remove: async (id, opts) => {
    const budget = get().budgets.find(b => b.id === id)
    await softDelete('budgets', id) // C3 — soft delete via durable outbox
    set(s => ({ budgets: s.budgets.filter(b => b.id !== id) }))
    if (budget && opts?.undoable !== false) {
      useUndoStore.getState().pushUndo('Bütçe silindi', async () => {
        await localPatch('budgets', id, { deleted_at: null })
        set(s => ({ budgets: [...s.budgets, budget] }))
      })
    }
  },

  setTotalLimit: async (amount, alertThreshold) => {
    const workspaceId = getActiveWorkspaceId()
    if (!workspaceId) throw new Error('Çalışma alanı henüz yüklenmedi — biraz sonra tekrar dene.')
    const id = totalBudgetId(workspaceId)
    const existing = get().budgets.find(b => b.id === id)
    if (amount === null || !(amount > 0)) {
      if (!existing) return
      await softDelete('budgets', id)
      set(s => ({ budgets: s.budgets.filter(b => b.id !== id) }))
      return
    }
    const row: Budget = {
      id,
      categoryId: TOTAL_BUDGET_CATEGORY,
      amount,
      period: 'total',
      rollover: false,
      alertThreshold: alertThreshold ?? existing?.alertThreshold ?? 80,
      workspaceId,
    }
    // Aynı kimlikle yeniden koymak eski tombstone'u diriltir (deleted_at null itilir)
    await localUpsert('budgets', row)
    set(s => ({ budgets: [...s.budgets.filter(b => b.id !== id), row] }))
  },

  getMonthBudgets: (my, transactions) => {
    // Üst kategoriye açılan bütçe alt kategori harcamalarını da kapsasın
    const categories = useCategoryStore.getState().categories
    return get().budgets
      .filter(isMonthlyCategoryBudget)
      .map(b => enrichBudget(b, transactions, my, categories))
      .sort((a, b) => b.percentUsed - a.percentUsed)
  },
}))
