/* Geçmiş veri onarımları (Ayarlar → Veri Yönetimi) ve kart farkı düzeltmeleri. */
import type { Transaction } from '@/types'
import { useAccountStore } from './accounts.store'
import { useUndoStore } from './undo.store'
import { localBatch, type BatchOp } from '@/lib/sync/engine'
import { baseSnapshot } from '@/lib/utils/fx'
import { mulMoney, toMinor } from '@/lib/utils/money'
import { findInstallmentRoundingFixes, findInstallmentSplitFixes, groupCategorySplits } from '@/lib/utils/installments'
import { findRefundSignFixes } from '@/lib/utils/refund-installments'
import { findInstallmentRegroups, type RegroupCandidate } from '@/lib/utils/installment-regroup'
import { splitsForInstallments } from '@/lib/utils/categorySplits'
import { splitsEqual, withSplits, setDeletedWithDebts, txSortComparator } from './transactions.helpers'
import type { TransactionGet, TransactionSet, TransactionState } from './transactions.types'

export const repairActions = (set: TransactionSet, get: TransactionGet): Pick<TransactionState,
  'fixInstallmentRounding' | 'fixInstallmentSplits' | 'fixRefundSignGroups' | 'regroupInstallments' | 'applyDiffFixes'
> => ({
  // Tutar alanını doğrudan yamalar: toplam korunur, yalnızca kuruşlar taksitler
  // arasında yer değiştirir. TRY karşılığı (amountTry) aynı oranla güncellenir
  // (kur yeniden okunmaz: kuruş kaydırması satırı bugünkü kura taşımasın).
  // Borca bağlı ve çoklu paylı gruplar buraya hiç gelmez (findInstallmentRoundingFixes
  // onları "elle kontrol et" listesine ayırır); aşağıdaki pay dağıtımı savunmadır.
  // skip: "Sorun değil" denmiş grup kimlikleri (Veri sağlığı) — onarılmaz
  fixInstallmentRounding: async skip => {
    const fixes = findInstallmentRoundingFixes(get().transactions).filter(f => !skip?.has(f.groupId))
    if (fixes.length === 0) return 0
    const now = new Date().toISOString()
    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const prevById = new Map<string, Transaction>()

    for (const fix of fixes) {
      // Kategori payları grup düzeyinde yeniden dağıtılır: satır satır ölçeklemek
      // (rescaleSplits) kategori toplamlarını kuruş kaydırıyordu. Kategori
      // toplamları korunur, yalnız taksitler arası dağılım yeni tutarlara uyar.
      const groupRows = get().transactions
        .filter(t => t.installGroupId === fix.groupId && !t.deleted_at)
        .sort((x, y) => (x.installIndex ?? 0) - (y.installIndex ?? 0))
      const newAmount = new Map(fix.changes.map(c => [c.tx.id, c.amount]))
      const groupSplits = groupRows.length ? groupCategorySplits(groupRows[0], groupRows) : undefined
      const rowSplits = groupSplits && groupSplits.length > 1
        ? splitsForInstallments(groupSplits, groupRows.map(t => newAmount.get(t.id) ?? t.amount))
        : null
      const rowChanges = groupRows
        .map((tx, i) => ({ tx, amount: newAmount.get(tx.id) ?? tx.amount, splits: rowSplits ? rowSplits[i] : tx.categorySplits }))
        .filter(c => newAmount.has(c.tx.id) || (rowSplits && !splitsEqual(c.tx.categorySplits, c.splits)))
      for (const { tx, amount, splits } of rowChanges) {
        const amountTry = tx.amountTry == null || amount === tx.amount ? tx.amountTry : mulMoney(tx.amountTry, amount / tx.amount)
        const merged = withSplits({ ...tx, amount, amountTry, categorySplits: splits, updatedAt: now })
        const patch: Record<string, unknown> = {
          amount,
          amountTry:      merged.amountTry ?? null,
          categorySplits: merged.categorySplits ?? null,
          categoryId:     merged.categoryId ?? null,
          updatedAt:      now,
        }
        const rev: Record<string, unknown> = {}
        for (const k of Object.keys(patch)) rev[k] = (tx as unknown as Record<string, unknown>)[k] ?? null
        forward.push({ kind: 'patch', table: 'transactions', id: tx.id, patch })
        undoOps.push({ kind: 'patch', table: 'transactions', id: tx.id, patch: rev })
        nextById.set(tx.id, merged)
        prevById.set(tx.id, tx)
      }
    }

    await localBatch(forward, { source: 'app' })
    const next = get().transactions.map(t => nextById.get(t.id) ?? t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    useUndoStore.getState().pushUndo(`${fixes.length} taksitli işlemin kuruşları düzeltildi`, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const reverted = get().transactions.map(t => prevById.get(t.id) ?? t)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
    return fixes.length
  },

  fixInstallmentSplits: async skip => {
    const fixes = findInstallmentSplitFixes(get().transactions).fixes.filter(f => !skip?.has(f.groupId))
    if (fixes.length === 0) return 0
    const now = new Date().toISOString()
    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const prevById = new Map<string, Transaction>()

    for (const fix of fixes) {
      for (const { tx, splits } of fix.changes) {
        // Satır tutarı değişmez → amountTry aynen kalır; yalnız paylar (ve en
        // büyük paya bağlı categoryId) yeniden yazılır.
        const merged = withSplits({ ...tx, categorySplits: splits, updatedAt: now })
        const patch: Record<string, unknown> = {
          categorySplits: merged.categorySplits ?? null,
          categoryId:     merged.categoryId ?? null,
          updatedAt:      now,
        }
        const rev: Record<string, unknown> = {}
        for (const k of Object.keys(patch)) rev[k] = (tx as unknown as Record<string, unknown>)[k] ?? null
        forward.push({ kind: 'patch', table: 'transactions', id: tx.id, patch })
        undoOps.push({ kind: 'patch', table: 'transactions', id: tx.id, patch: rev })
        nextById.set(tx.id, merged)
        prevById.set(tx.id, tx)
      }
    }

    await localBatch(forward, { source: 'app' })
    const next = get().transactions.map(t => nextById.get(t.id) ?? t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    useUndoStore.getState().pushUndo(`${fixes.length} taksitli işlemin kategori payları onarıldı`, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const reverted = get().transactions.map(t => prevById.get(t.id) ?? t)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
    return fixes.length
  },

  fixRefundSignGroups: async skip => {
    const fixes = findRefundSignFixes(get().transactions).fixes.filter(f => !skip?.has(f.groupId))
    if (fixes.length === 0) return 0
    const now = new Date().toISOString()
    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const prevById = new Map<string, Transaction>()

    for (const fix of fixes) {
      for (const { tx, to } of fix.changes) {
        // Tutar değişiyor → TRY damgası yeni tutara göre yenilenir (S2/S3).
        // Kur henüz yoksa damga DÜŞER (null): eski damga artık bu tutara ait
        // değil, baseAmount() kurlar gelince canlı çevirir.
        const snap = baseSnapshot(to, tx.currency)
        forward.push({ kind: 'patch', table: 'transactions', id: tx.id, patch: { amount: to, amountTry: snap, updatedAt: now } })
        undoOps.push({ kind: 'patch', table: 'transactions', id: tx.id, patch: { amount: tx.amount, amountTry: tx.amountTry ?? null, updatedAt: tx.updatedAt } })
        nextById.set(tx.id, { ...tx, amount: to, amountTry: snap ?? undefined, updatedAt: now })
        prevById.set(tx.id, tx)
      }
    }

    await localBatch(forward, { source: 'app' })
    const next = get().transactions.map(t => nextById.get(t.id) ?? t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    useUndoStore.getState().pushUndo(`${fixes.length} taksitli iadenin işareti düzeltildi`, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const reverted = get().transactions.map(t => prevById.get(t.id) ?? t)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
    return fixes.length
  },

  regroupInstallments: async keys => {
    const wanted = new Set(keys)
    const { candidates } = findInstallmentRegroups(
      get().transactions,
      useAccountStore.getState().accounts,
      [],
    )
    const picked: RegroupCandidate[] = candidates.filter(c => wanted.has(c.key))
    if (picked.length === 0) return 0

    const now = new Date().toISOString()
    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const prevById = new Map<string, Transaction>()

    for (const c of picked) {
      const groupId = crypto.randomUUID()
      const total = c.txs.length
      c.txs.forEach((t, i) => {
        // Yalnız taksit bağı yazılır: tutar ve tarih değişmediği için TRY
        // damgası (amountTry) olduğu gibi kalır.
        const patch = { isInstallment: true, installIndex: i + 1, installTotal: total, installGroupId: groupId, updatedAt: now }
        forward.push({ kind: 'patch', table: 'transactions', id: t.id, patch })
        // undefined yama motorunda null'a çevrilir: alan temizlenir
        undoOps.push({ kind: 'patch', table: 'transactions', id: t.id, patch: { isInstallment: false, installIndex: undefined, installTotal: undefined, installGroupId: undefined, updatedAt: t.updatedAt } })
        nextById.set(t.id, { ...t, ...patch })
        prevById.set(t.id, t)
      })
    }

    await localBatch(forward, { source: 'app' })
    const next = get().transactions.map(t => nextById.get(t.id) ?? t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    const label = picked.length === 1 ? 'Tek çekim kayıtlar taksitli alıma çevrildi' : `${picked.length} alım taksitli hale getirildi`
    useUndoStore.getState().pushUndo(label, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const reverted = get().transactions.map(t => prevById.get(t.id) ?? t)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
    return picked.length
  },

  applyDiffFixes: async (label, { patches, deletes }) => {
    const all = get().transactions
    const byId = new Map(all.map(t => [t.id, t]))
    const delSet = new Set(deletes.filter(id => byId.has(id)))
    const now = new Date().toISOString()
    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const prevById = new Map<string, Transaction>()

    for (const { txId, patch } of patches) {
      const cur = nextById.get(txId) ?? byId.get(txId)
      if (!cur || delSet.has(txId)) continue
      const next: Transaction = { ...cur, ...patch, updatedAt: now }
      const fwd: Record<string, unknown> = { ...patch, updatedAt: now }
      // Tutar değişiyor → TRY damgası yeni tutara göre yenilenir (S2/S3)
      if ('amount' in patch && toMinor(patch.amount ?? 0) !== toMinor(cur.amount)) {
        const snap = baseSnapshot(next.amount, next.currency)
        fwd.amountTry = snap
        next.amountTry = snap ?? undefined
      }
      if (!prevById.has(txId)) {
        const orig = byId.get(txId)!
        prevById.set(txId, orig)
        undoOps.push({ kind: 'patch', table: 'transactions', id: txId, patch: { amount: orig.amount, date: orig.date, ...('description' in patch ? { description: orig.description } : {}), amountTry: orig.amountTry ?? null, updatedAt: orig.updatedAt } })
      }
      forward.push({ kind: 'patch', table: 'transactions', id: txId, patch: fwd })
      nextById.set(txId, next)
    }

    const removed = [...delSet].map(id => byId.get(id)!)
    if (forward.length) await localBatch(forward, { source: 'app' })
    if (removed.length) await setDeletedWithDebts(removed, [], true, 'batch')
    const next = all.filter(t => !delSet.has(t.id)).map(t => nextById.get(t.id) ?? t)
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    useUndoStore.getState().pushUndo(label, async () => {
      if (undoOps.length) await localBatch(undoOps, { source: 'undo' })
      if (removed.length) await setDeletedWithDebts(removed, [], false, 'undo')
      const back = new Set(removed.map(t => t.id))
      const reverted = [...removed, ...get().transactions.filter(t => !back.has(t.id)).map(t => prevById.get(t.id) ?? t)]
      reverted.sort(txSortComparator)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
  },
})
