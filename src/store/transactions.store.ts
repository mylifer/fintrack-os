'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import type { Transaction } from '@/types'
import { isInRange, today } from '@/lib/utils/date'
import { useAccountStore } from './accounts.store'
import { usePeopleStore } from './people.store'
import { useCategoryStore, getCategoryAlias } from './categories.store'
import { mergeCrossWorkspaceTransfers, remapCategoryIds } from '@/lib/all-workspaces'
import { makeTxSearchMatcher } from '@/lib/utils/txSearch'
import { useUndoStore } from './undo.store'
import { isLive } from '@/lib/sync/tombstone'
import { classifyCrossWsLegs } from '@/lib/cross-workspace'
import { reconcilingPull, localBatch, type BatchOp } from '@/lib/sync/engine'
import { rowInActiveWorkspace, isAllWorkspaces } from '@/lib/workspace-context'
import { baseSnapshot } from '@/lib/utils/fx'
import { txTouchesAccount, listTypeOf } from '@/lib/utils/calculations'
import { toMinor } from '@/lib/utils/money'
import { splitsAreValid, splitsMatchAmount, primarySplitCategoryId, rescaleSplits, txHasCategory } from '@/lib/utils/categorySplits'
import { tagKey, normalizeTag, dedupeTags } from '@/lib/utils/tags'
import { withLinkedInterestTax } from '@/lib/utils/interest-tax'
import { withBase, withSplits, withApproval, findTransferPeers, setDeletedWithDebts, writeWithDebts, dropRemoved, txSortComparator } from './transactions.helpers'
import { crossWorkspaceActions, crossWorkspacePeers } from './transactions.cross-workspace'
import { installmentActions } from './transactions.installments'
import { repairActions } from './transactions.repairs'
import type { TransactionState } from './transactions.types'

export { txSortComparator, classifyCrossWsLegs, crossWorkspacePeers }

export const useTransactionStore = create<TransactionState>()((set, get) => ({
  transactions: [],
  loading: false,
  ready: false,

  load: async () => {
    set({ loading: true })
    // "Tüm alanlar" birleşik görünümü: alanlar arası transfer çiftleri tek
    // transfere, birleşen kategoriler kalan kategoriye (bkz. lib/all-workspaces).
    // Yalnız bellekte; görünüm salt okunur olduğu için hiç yazılmaz.
    const view = (rows: Transaction[]) => isAllWorkspaces()
      ? remapCategoryIds(mergeCrossWorkspaceTransfers(rows), getCategoryAlias())
      : rows
    // Reconciling pull (C2) + pagination (C6): merge the full live cloud set
    // into Dexie without clobbering pending local writes; never truncate.
    try {
      const txs = view(await reconcilingPull<Transaction>('transactions')).sort(txSortComparator)
      set({ transactions: txs, loading: false, ready: true })
    } catch (err) {
      console.error('[transactions:load]', err)
      const txs = view((await db.transactions.toArray()).filter(isLive).filter(rowInActiveWorkspace) as Transaction[]).sort(txSortComparator)
      set({ transactions: txs, loading: false, ready: true })
    }
  },

  add: async (tx, source = 'form', debtPatches) => {
    // Base-currency snapshot (S2/S3) + onay kapısı + çoklu kategori değişmezi
    // + durable write (C1).
    const stamped = withSplits(withApproval(withBase(tx)))
    await writeWithDebts({ kind: 'upsert', table: 'transactions', entity: stamped }, source, debtPatches)
    // Pure updater: compute next array, set it, THEN fire the cross-store effect.
    const next = [stamped, ...get().transactions]
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
  },

  ...crossWorkspaceActions(set, get),
  ...installmentActions(set, get),
  ...repairActions(set, get),

  update: async (id, patch, source = 'form', debtPatches) => {
    const now = new Date().toISOString()
    const updated: Partial<Transaction> = { ...patch, updatedAt: now }
    // Re-snapshot amountTry whenever amount or currency changes (S2/S3).
    // withBase ile AYNI kural (baseSnapshot): kur henüz yoksa yanlış bir ham
    // değer damgalamak yerine snapshot'ı temizleriz — baseAmount() kurlar
    // gelince canlı çevirir. Eskiden koşulsuz toBaseTry çağrılıyordu ve fiyatlar
    // yüklenmeden düzenlenen $100 kalıcı olarak 100₺ diye kaydoluyordu.
    // Yalnız tutar ya da para birimi GERÇEKTEN değiştiyse: form her kayıtta
    // ikisini de gönderir; yalnız açıklaması düzeltilen Ocak'taki $100'lık
    // gider bugünkü kurla yeniden damgalanıp raporları/borcu kaydırıyordu.
    let clearBase = false
    if ('amount' in patch || 'currency' in patch) {
      const cur = get().transactions.find(t => t.id === id)
      const changed = !!cur && (
        ('amount' in patch && toMinor(patch.amount ?? 0) !== toMinor(cur.amount))
        || ('currency' in patch && patch.currency !== cur.currency)
      )
      if (cur && changed) {
        const merged = { ...cur, ...patch }
        const snap = baseSnapshot(merged.amount, merged.currency)
        // Eski snapshot yeni tutara ait DEĞİL → kur yoksa da bırakılamaz.
        updated.amountTry = snap ?? undefined
        clearBase = snap === null
      }
    }
    // Çoklu kategori: patch payları YA DA tutarı değiştiriyorsa değişmezi
    // yeniden kur. Tutar payları göndermeden değiştiyse (form dışı yollar)
    // paylar mevcut oranlarıyla ölçeklenir; toplamı tutmayan bir bölünme
    // hiçbir zaman kalıcı olmaz — geçersizse alan tamamen düşer.
    let clearSplits = false
    if ('categorySplits' in patch || 'amount' in patch) {
      const cur = get().transactions.find(t => t.id === id)
      if (cur) {
        const merged = { ...cur, ...updated } as Transaction
        let splits = merged.categorySplits
        if (splits && splits.length > 1 && !('categorySplits' in patch) && !splitsMatchAmount(splits, merged.amount)) {
          splits = rescaleSplits(splits, merged.amount)
        }
        if (splitsAreValid(splits, merged.amount)) {
          updated.categorySplits = splits
          updated.categoryId     = primarySplitCategoryId(splits)
        } else if (cur.categorySplits !== undefined || 'categorySplits' in patch) {
          // Satırda pay VARDI ya da patch açıkça pay gönderdi → temizleme
          // niyeti açık null ile gider. `merged`e bakmak yetmez: patch
          // `categorySplits: undefined` gönderdiğinde merged de undefined olur
          // ve eski paylar sessizce yerinde kalırdı.
          updated.categorySplits = undefined
          clearSplits = true
        }
      }
    }
    // Onay kapısı YALNIZ ileri tarihli kayıtlar içindir (withApproval): tarihi
    // gelmemiş kayıt gününde onay ister. Bekleyen bir kaydın tarihi bugüne ya da
    // geçmişe çekilirse kayıt artık "gelecek" değildir — damga düşer ve satır
    // doğrudan işlenir. Damga eskiden takılı kalıyordu: yanlışlıkla ileri
    // tarihle girilip hemen düzeltilen kayıt bakiyeye hiç girmeden bildirimde
    // sonsuza dek onay bekliyordu. Çağıran damgayı açıkça yönettiyse karışılmaz.
    if (typeof patch.date === 'string' && !('approvalStatus' in patch)) {
      const cur = get().transactions.find(t => t.id === id)
      if (cur?.approvalStatus === 'pending' && patch.date.slice(0, 10) <= today()) {
        updated.approvalStatus = 'approved'
        updated.approvedAt     = now
      }
    }
    // Dexie/Supabase'e `undefined` yazmak alanı ATLAR (eski snapshot kalırdı) →
    // temizleme niyetini açık `null` ile gönder.
    const persisted: Record<string, unknown> = { ...updated }
    if (clearBase)   persisted.amountTry     = null
    if (clearSplits) persisted.categorySplits = null
    await writeWithDebts({ kind: 'patch', table: 'transactions', id, patch: persisted }, source, debtPatches)
    // NOT: Borç paidAmount mutabakatı burada HESAPLANMAZ — düzenleme akışının tek
    // sahibi TransactionFormModal'dır (borç değişimi/kaldırma dahil tüm dalları
    // yönetir). Burada da ayarlamak çift sayıma yol açıyordu.
    // Pure updater: compute next array, set it, THEN fire the cross-store effect.
    const next = get().transactions.map(t => t.id === id ? { ...t, ...updated } : t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
  },

  // Toplu düzenleme (batch edit). Yalnızca mutabakat GEREKTİRMEYEN alanlar için
  // kullanılır — kategori, tarih, aile üyesi, alıcı, etiket. `amount`/`type`/
  // `debtId` GİBİ borç-taksit mutabakatını tetikleyen alanlar burada DÜZENLENMEZ;
  // o akışın tek sahibi TransactionFormModal'dır (bkz. update yorumu). addTags
  // verilirse etiketler satır-satır BİRLEŞTİRİLİR (mevcut etiketler korunur).
  // Tüm satırlar tek bir atomik localBatch içinde yazılır ve değişiklik geri
  // alınabilir (her satırın eski değerleri snapshot'lanır).
  updateMany: async (ids, patch, opts, source = 'batch') => {
    const now = new Date().toISOString()
    const before = get().transactions
    const txById = new Map(before.map(t => [t.id, t]))
    const affected = ids.filter(id => txById.has(id))
    if (affected.length === 0) return

    const addTags = (opts?.addTags ?? []).map(t => t.trim()).filter(Boolean)
    const keys = Object.keys(patch) as (keyof Transaction)[]

    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    for (const id of affected) {
      const t = txById.get(id)!
      const fwd: Record<string, unknown> = { ...patch, updatedAt: now }
      const rev: Record<string, unknown> = { updatedAt: t.updatedAt }
      for (const k of keys) rev[k] = (t as unknown as Record<string, unknown>)[k] ?? null
      // Toplu kategori ataması bölünmüş satırı TEK kategoriye indirger: paylar
      // yeni kategoriyle çelişmesin diye temizlenir (geri alınabilir — eski
      // paylar rev'e snapshot'lanır).
      if ('categoryId' in patch && t.categorySplits?.length) {
        fwd.categorySplits = null
        rev.categorySplits = t.categorySplits
      }
      if (addTags.length) {
        fwd.tags = [...new Set([...(t.tags ?? []), ...addTags])]
        rev.tags = t.tags ? [...t.tags] : null
      }
      // update() ile aynı kural: tarihi bugüne/geçmişe çekilen bekleyen satırın
      // onay damgası düşer (geri alınabilir — eski damga rev'e snapshot'lanır).
      if (typeof fwd.date === 'string' && !('approvalStatus' in patch) &&
          t.approvalStatus === 'pending' && (fwd.date as string).slice(0, 10) <= today()) {
        fwd.approvalStatus = 'approved'
        fwd.approvedAt     = now
        rev.approvalStatus = t.approvalStatus
        rev.approvedAt     = t.approvedAt ?? null
      }
      forward.push({ kind: 'patch', table: 'transactions', id, patch: fwd })
      undoOps.push({ kind: 'patch', table: 'transactions', id, patch: rev })
    }

    await localBatch(forward, { source })

    // Pure updater: compute next array, set it, THEN fire the cross-store effect.
    const fwdById = new Map(forward.map(o => [o.id, o.patch]))
    const next = get().transactions.map(t => fwdById.has(t.id) ? { ...t, ...fwdById.get(t.id) } : t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)

    const label = affected.length > 1 ? `${affected.length} işlem düzenlendi` : 'İşlem düzenlendi'
    useUndoStore.getState().pushUndo(label, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const revById = new Map(undoOps.map(o => [o.id, o.patch]))
      const reverted = get().transactions.map(t => revById.has(t.id) ? { ...t, ...revById.get(t.id) } : t)
      set({ transactions: reverted })
      useAccountStore.getState().recomputeBalances(reverted)
    })
  },

  // Etiket yeniden adlandırma. Etiketler ayrı bir varlık değil — her işlemin
  // `tags` dizisinde serbest metin olarak yaşar. "Düzenleme" bu yüzden tek satır
  // değil, eski etiketi (case-insensitive tagKey ile) TAŞIYAN TÜM işlemleri tek
  // atomik localBatch içinde günceller ve geri alınabilir. Yeni ad mevcut başka
  // bir etiketle çakışırsa dedupeTags aynı işlemdeki kopyaları birleştirir; bu
  // durumda iki etiket tek etikette birleşir (kasıtlı — birleştirme davranışı).
  renameTag: async (oldTag, newTag) => {
    const from = tagKey(oldTag)
    const to   = normalizeTag(newTag)
    if (!from || !to) return
    const now = new Date().toISOString()

    type PatchOp = Extract<BatchOp, { kind: 'patch' }>
    const forward: PatchOp[] = []
    const undoOps: PatchOp[] = []
    for (const t of get().transactions) {
      if (!t.tags?.some(x => tagKey(x) === from)) continue
      // Eşleşen etiketi yeni etiketle değiştir (sırayı koru), sonra dedupe et.
      const nextTags = dedupeTags(t.tags.map(x => (tagKey(x) === from ? to : x)))
      forward.push({ kind: 'patch', table: 'transactions', id: t.id, patch: { tags: nextTags, updatedAt: now } })
      undoOps.push({ kind: 'patch', table: 'transactions', id: t.id, patch: { tags: [...t.tags], updatedAt: t.updatedAt } })
    }
    if (forward.length === 0) return

    await localBatch(forward, { source: 'batch' })

    const fwdById = new Map(forward.map(o => [o.id, o.patch]))
    const next = get().transactions.map(t => fwdById.has(t.id) ? { ...t, ...fwdById.get(t.id) } : t)
    set({ transactions: next })

    useUndoStore.getState().pushUndo(`Etiket yeniden adlandırıldı (${forward.length} işlem)`, async () => {
      await localBatch(undoOps, { source: 'undo' })
      const revById = new Map(undoOps.map(o => [o.id, o.patch]))
      const reverted = get().transactions.map(t => revById.has(t.id) ? { ...t, ...revById.get(t.id) } : t)
      set({ transactions: reverted })
    })
  },

  remove: async (id, opts, source = 'form') => {
    const all = get().transactions
    const tx = all.find(t => t.id === id)
    // Taksitli işlem: tek taksit yalnız silinmez — satın almanın TÜM taksitleri
    // (aynı installGroupId) birlikte silinir ve undo hepsini birlikte geri getirir.
    // Faiz gelirinin stopaj gideri (interest-tax.ts) satırla birlikte silinir.
    const group = withLinkedInterestTax(tx?.installGroupId
      ? all.filter(t => t.installGroupId === tx.installGroupId)
      : tx ? [tx] : [], all)

    // Çalışma alanları arası transferin karşı bacak(lar)ı ham Dexie'den bulunup
    // onlar da tombstone'lanır (yetim kayıt kalmasın; mimari kısıt olarak
    // onaylandı: düzenleme karşı bacağa yansımaz ama silme yansır).
    const peers = await findTransferPeers(group)

    // Soft delete (C3) via the durable outbox: syncs as an UPDATE and cannot
    // resurrect on the next reconciling pull. Bağlı borca katkı TRY tabanıyla
    // geri alınır ve paidInstallments de azalır (M3, M4) — atomik (#22).
    await setDeletedWithDebts(group, peers, true, source)

    // Pure updater: compute next array, set it, THEN fire the cross-store effect.
    // Aktif alandaki karşı bacaklar (alanlar arası borç ödemesi) bellekte de
    // durur → onlar da düşer ve undo'da geri gelir.
    const { removed: localPeers, remaining } = dropRemoved(get().transactions, group, peers)
    set({ transactions: remaining })
    useAccountStore.getState().recomputeBalances(remaining)

    // Undo: un-tombstone, re-insert (sorted), recompute, and re-apply the debt
    // payment — symmetric with the revertPayment above (recordPayment +amount,
    // +1 installment ↔ revertPayment -amount, -1 installment).
    if (group.length && opts?.undoable !== false) {
      const label = tx?.installGroupId && group.length > 1
        ? `Taksitli işlem silindi (${group.length} taksit)`
        : group.length > 1 ? 'Faiz ve stopajı silindi' : 'İşlem silindi'
      useUndoStore.getState().pushUndo(label, async () => {
        await setDeletedWithDebts(group, peers, false, 'undo')
        const next = [...group, ...localPeers, ...get().transactions]
        next.sort(txSortComparator)
        set({ transactions: next })
        useAccountStore.getState().recomputeBalances(next)
      })
    }
  },

  // Toplu silme (batch delete). Tek-satır remove ile AYNI semantik: taksitli bir
  // işlem seçilince satın almanın TÜM taksitleri (installGroupId) silinir, borç
  // katkıları geri alınır. Fark: tüm seçim TEK bir "geri al" ile geri gelir ve
  // bakiye bir kez yeniden hesaplanır. Yatırım satışına bağlı satırların özel
  // temizliği burada YAPILMAZ (drawer onları hariç tutar) — tıpkı update gibi
  // mutabakat-karmaşık kayıtlar batch dışında bırakılır.
  removeMany: async (ids) => {
    const all = get().transactions
    const byId = new Map(all.map(t => [t.id, t]))
    const targetIds = new Set<string>()
    for (const id of ids) {
      const tx = byId.get(id)
      if (!tx) continue
      if (tx.installGroupId) {
        for (const t of all) if (t.installGroupId === tx.installGroupId) targetIds.add(t.id)
      } else {
        targetIds.add(id)
      }
    }
    const group = withLinkedInterestTax([...targetIds].map(id => byId.get(id)!).filter(Boolean), all)
    if (group.length === 0) return

    // Karşı bacağı da tombstone'la (bkz. remove() yorumu) — grup içinde her
    // iki bacak birden seçilmişse (nadir) zaten grupta olan tekrar eklenmez.
    const peers = await findTransferPeers(group)

    await setDeletedWithDebts(group, peers, true, 'batch')

    const { removed: localPeers, remaining } = dropRemoved(get().transactions, group, peers)
    set({ transactions: remaining })
    useAccountStore.getState().recomputeBalances(remaining)

    const label = group.length > 1 ? `${group.length} işlem silindi` : 'İşlem silindi'
    useUndoStore.getState().pushUndo(label, async () => {
      await setDeletedWithDebts(group, peers, false, 'undo')
      const next = [...group, ...localPeers, ...get().transactions]
      next.sort(txSortComparator)
      set({ transactions: next })
      useAccountStore.getState().recomputeBalances(next)
    })
  },

  getFiltered: (filters, transactions) => {
    // İkinci parametre isteğe bağlı: özet toplamlar taksit-indirgenmiş bir dizi
    // üzerinde aynı filtreleri uygulamak isteyebilir (bkz. transactions/page.tsx
    // özet çubuğu) — verilmezse her zamanki gibi ham store dizisi kullanılır.
    let txs = transactions ?? get().transactions
    // txTouchesAccount: transferin HEDEF bacağı da bu hesabın işlemidir —
    // yalnız accountId'ye bakmak gelen transferleri listeden gizliyordu.
    if (filters.accountIds?.length) txs = txs.filter(t => filters.accountIds!.some(id => txTouchesAccount(t, id)))
    // txHasCategory: bölünmüş işlem PAYLARINDAN biri eşleşse de listelenir — yalnız
    // categoryId'ye (baskın pay) bakılınca ikincil payın kategorisinde görünmüyordu.
    if (filters.categoryIds?.length) txs = txs.filter(t => filters.categoryIds!.some(id => txHasCategory(t, id)))
    // Çalışma alanları arası transferin bacağı (gelir/gider tipli) transfer sayılır
    if (filters.types?.length) txs = txs.filter(t => filters.types!.includes(listTypeOf(t)))
    if (filters.familyMemberIds?.length) txs = txs.filter(t => t.familyMemberId && filters.familyMemberIds!.includes(t.familyMemberId))
    if (filters.recipientIds?.length) txs = txs.filter(t => t.recipientId && filters.recipientIds!.includes(t.recipientId))
    if (filters.dateFrom && filters.dateTo) txs = txs.filter(t => isInRange(t.date, filters.dateFrom!, filters.dateTo!))
    if (filters.search) {
      // Tüm alanlarda arama — kişi/kategori/hesap adları dahil (bkz. txSearch.ts)
      txs = txs.filter(makeTxSearchMatcher(filters.search, {
        people:     usePeopleStore.getState().people,
        categories: useCategoryStore.getState().categories,
        accounts:   useAccountStore.getState().accounts,
      }))
    }
    return txs
  },
}))
