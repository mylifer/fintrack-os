/* Taksit grubu: oluşturma, topluca düzenleme, tekil işlemi gruba çevirme. */
import type { Transaction } from '@/types'
import { addMonths, format, parseISO } from 'date-fns'
import { useAccountStore } from './accounts.store'
import { useUndoStore } from './undo.store'
import { localBulkUpsert, localPatch, softDeleteMany, localBatch, type BatchOp } from '@/lib/sync/engine'
import { splitInstallments } from '@/lib/utils/money'
import { splitsForInstallments } from '@/lib/utils/categorySplits'
import { withBase, restampedAmountTry, withSplits, txSortComparator } from './transactions.helpers'
import type { TransactionGet, TransactionSet, TransactionState } from './transactions.types'

export const installmentActions = (set: TransactionSet, get: TransactionGet): Pick<TransactionState,
  'addInstallmentGroup' | 'updateInstallmentGroup' | 'convertToInstallmentGroup'
> => ({
  addInstallmentGroup: async (base, count, amounts, source = 'form') => {
    const groupId = crypto.randomUUID()
    const now = new Date().toISOString()
    const txs: Transaction[] = []
    // base.amount toplam satın alma tutarı; her işlem AYLIK taksit tutarını
    // taşır. Kullanıcı elle tutar girdiyse (amounts) onlar kullanılır; yoksa
    // banka kuralı: taksitler aşağı yuvarlanır, kuruş kalanı 1. taksite.
    const perInstallment = amounts?.length === count ? amounts : splitInstallments(base.amount, count)
    const rowSplits = base.categorySplits?.length ? splitsForInstallments(base.categorySplits, perInstallment) : null
    for (let i = 0; i < count; i++) {
      const date = format(addMonths(parseISO(base.date), i), 'yyyy-MM-dd')
      // Taksitler onay kapısında BEKLEMEZ: gelecek aylara düşenler dahil hepsi
      // 'approved' doğar ve günü gelince kendiliğinden işlenir (bkz. awaitsApproval).
      // Kategori payları toplam satın alma tutarına göre girilir; her taksit
      // satırı kendi tutarına ölçeklenmiş payları taşır (toplamları o satırın
      // tutarına eşit) — böylece kategori bazlı raporlar taksit taksit doğrudur.
      const splits = rowSplits ? rowSplits[i] : undefined
      txs.push(withSplits(withBase({ ...base, amount: perInstallment[i], categorySplits: splits, id: crypto.randomUUID(), isInstallment: true, installTotal: count, installIndex: i + 1, installGroupId: groupId, date, approvalStatus: 'approved', approvedAt: now, createdAt: now, updatedAt: now })))
    }
    await localBulkUpsert('transactions', txs, { source })
    // Pure updater: compute next array, set it, THEN fire the cross-store effect.
    const next = [...txs, ...get().transactions]
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
    return txs.map(t => t.id)
  },

  // Taksitli grubu 'ilk giriş' gibi topluca günceller. Mevcut satırların ID'leri
  // KORUNUR (patch) — böylece senkron/geçmiş bozulmaz; taksit sayısı artınca yeni
  // satır eklenir, azalınca fazla satırlar tombstone edilir. `amounts.length` hedef
  // taksit sayısıdır; `shared.date` ilk taksitin tarihidir (sonrakiler +1 ay).
  // Tümü tek undo ile geri alınır. Borç mutabakatı YOKTUR: taksitli işlemler
  // harcamadır, debtId taşımaz (bkz. update yorumu — mutabakatın sahibi form).
  updateInstallmentGroup: async (groupId, shared, amounts) => {
    const count = amounts.length
    if (count < 1) return
    const now = new Date().toISOString()
    const before = get().transactions
    const existing = before
      .filter(t => t.installGroupId === groupId)
      .sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0))
    if (existing.length === 0) return
    const startDate = shared.date

    const forward: BatchOp[] = []
    const undoOps: BatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const createdIds: string[] = []
    const removedRows = existing.slice(count)   // taksit sayısı azaldıysa

    for (let i = 0; i < count; i++) {
      const date = format(addMonths(parseISO(startDate), i), 'yyyy-MM-dd')
      const rowFields: Partial<Transaction> = {
        ...shared,
        amount:         amounts[i],
        date,
        isInstallment:  true,
        installTotal:   count,
        installIndex:   i + 1,
        installGroupId: groupId,
        updatedAt:      now,
      }
      // Paylar toplam tutara göre gelir → her taksit kendi tutarına ölçeklenir
      // (bkz. addInstallmentGroup). 'categorySplits' shared'da varsa ama boşsa
      // bölme kaldırılmış demektir: alan açıkça null'lanır ki eski paylar kalmasın.
      if ('categorySplits' in shared) {
        const src = shared.categorySplits
        rowFields.categorySplits = src?.length ? splitsForInstallments(src, amounts)[i] : undefined
      }
      if (i < existing.length) {
        const cur = existing[i]
        const draft = { ...cur, ...rowFields } as Transaction
        const stamp = restampedAmountTry(cur, draft)
        if (stamp !== undefined) draft.amountTry = stamp ?? undefined
        const merged = withSplits(draft)
        const patch: Record<string, unknown> = {
          ...rowFields,
          ...(stamp !== undefined ? { amountTry: stamp } : {}),
          categoryId: merged.categoryId ?? null,   // paylar değiştiyse baskın kategori de taşınır
        }
        forward.push({ kind: 'patch', table: 'transactions', id: cur.id, patch })
        const rev: Record<string, unknown> = {}
        for (const k of Object.keys(patch)) rev[k] = (cur as unknown as Record<string, unknown>)[k] ?? null
        undoOps.push({ kind: 'patch', table: 'transactions', id: cur.id, patch: rev })
        nextById.set(cur.id, merged)
      } else {
        // Yeni satır: ilk taksiti şablon al; taksit onay beklemez → 'approved'.
        const row = withSplits(withBase({
          ...existing[0],
          ...rowFields,
          id:             crypto.randomUUID(),
          approvalStatus: 'approved',
          approvedAt:     now,
          createdAt:      now,
        } as Transaction))
        forward.push({ kind: 'upsert', table: 'transactions', entity: row })
        createdIds.push(row.id)
        nextById.set(row.id, row)
      }
    }

    await localBatch(forward, { source: 'form' })
    if (removedRows.length) await softDeleteMany('transactions', removedRows.map(t => t.id), { source: 'form' })

    // Local state: çıkarılanları filtrele, güncellenen/eklenen satırları uygula.
    const removedIds = new Set(removedRows.map(t => t.id))
    const next = get().transactions
      .filter(t => !removedIds.has(t.id))
      .map(t => nextById.get(t.id) ?? t)
    for (const id of createdIds) if (!next.some(t => t.id === id)) next.push(nextById.get(id)!)
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    // Undo: patch'leri geri al, yeni satırları tombstone et, çıkarılanları geri
    // getir — sonra yerel durumu orijinal gruba (`existing`) döndür.
    useUndoStore.getState().pushUndo('Taksitli işlem güncellendi', async () => {
      await localBatch(undoOps, { source: 'undo' })
      if (createdIds.length) await softDeleteMany('transactions', createdIds, { source: 'undo' })
      for (const t of removedRows) await localPatch('transactions', t.id, { deleted_at: null }, { source: 'undo' })
      const reverted = get().transactions.filter(t => t.installGroupId !== groupId)
      reverted.push(...existing)
      reverted.sort(txSortComparator)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
  },

  // Var olan TEKİL bir işlemi taksitli gruba DÖNÜŞTÜRÜR ("bunu sonradan
  // taksitlendir"). Satırın kendisi 1. taksit olur — id KORUNUR, böylece
  // senkron/geçmiş ve satıra bağlı kayıtlar (iade vb.) bozulmaz; kalan
  // taksitler yeni satır olarak doğar (+1 ay, onay beklemez → 'approved').
  // `amounts` hedef taksit tutarlarıdır
  // (toplamı satın alma tutarı), `shared.date` ilk taksitin tarihi.
  // Tek undo ile geri alınır: satır eski haline döner, üretilenler tombstone.
  // Mutabakat gerektiren satırlar (borç ödemesi, alanlar arası transfer bacağı,
  // iade, sistem kaydı) ve negatif tutarlar bu yoldan GEÇMEZ — değişmez burada
  // da uygulanır ki form dışı çağrılar da sızdırmasın.
  convertToInstallmentGroup: async (id, shared, amounts) => {
    const count = amounts.length
    if (count < 2) return
    const cur = get().transactions.find(t => t.id === id)
    if (!cur || cur.isInstallment || cur.installGroupId) return
    if (cur.debtId || cur.workspaceTransferId || cur.systemKind || cur.refundOfId) return
    if (cur.amount <= 0) return
    const now = new Date().toISOString()
    const groupId = crypto.randomUUID()

    const forward: BatchOp[] = []
    const nextById = new Map<string, Transaction>()
    const createdIds: string[] = []
    const headUndo: Record<string, unknown> = {}

    for (let i = 0; i < count; i++) {
      const date = format(addMonths(parseISO(shared.date), i), 'yyyy-MM-dd')
      const rowFields: Partial<Transaction> = {
        ...shared,
        amount:         amounts[i],
        date,
        isInstallment:  true,
        installTotal:   count,
        installIndex:   i + 1,
        installGroupId: groupId,
        updatedAt:      now,
      }
      // Paylar TOPLAM tutara göre gelir → her taksit kendi tutarına ölçeklenir
      // (bkz. addInstallmentGroup); boş gelirse bölme kaldırılmış demektir.
      if ('categorySplits' in shared) {
        const src = shared.categorySplits
        rowFields.categorySplits = src?.length ? splitsForInstallments(src, amounts)[i] : undefined
      }
      if (i === 0) {
        const draft = { ...cur, ...rowFields } as Transaction
        const stamp = restampedAmountTry(cur, draft)
        if (stamp !== undefined) draft.amountTry = stamp ?? undefined
        const merged = withSplits(draft)
        const patch: Record<string, unknown> = {
          ...rowFields,
          ...(stamp !== undefined ? { amountTry: stamp } : {}),
          categoryId:     merged.categoryId ?? null,
          categorySplits: merged.categorySplits ?? null,
        }
        for (const k of Object.keys(patch)) headUndo[k] = (cur as unknown as Record<string, unknown>)[k] ?? null
        forward.push({ kind: 'patch', table: 'transactions', id: cur.id, patch })
        nextById.set(cur.id, merged)
      } else {
        // Yeni taksit: dönüştürülen satır şablon; taksit onay beklemez →
        // gelecek tarihliler de 'approved' doğar (bkz. awaitsApproval).
        const row = withSplits(withBase({
          ...cur,
          ...rowFields,
          id:             crypto.randomUUID(),
          approvalStatus: 'approved',
          approvedAt:     now,
          createdAt:      now,
        } as Transaction))
        forward.push({ kind: 'upsert', table: 'transactions', entity: row })
        createdIds.push(row.id)
        nextById.set(row.id, row)
      }
    }

    await localBatch(forward, { source: 'form' })

    const next = get().transactions.map(t => nextById.get(t.id) ?? t)
    for (const cid of createdIds) if (!next.some(t => t.id === cid)) next.push(nextById.get(cid)!)
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    useUndoStore.getState().pushUndo('İşlem taksitlendirildi', async () => {
      await localBatch([{ kind: 'patch', table: 'transactions', id: cur.id, patch: headUndo }], { source: 'undo' })
      if (createdIds.length) await softDeleteMany('transactions', createdIds, { source: 'undo' })
      const createdSet = new Set(createdIds)
      const reverted = get().transactions
        .filter(t => !createdSet.has(t.id))
        .map(t => t.id === cur.id ? cur : t)
      reverted.sort(txSortComparator)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
  },
})
