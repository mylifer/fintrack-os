/* Çalışma alanları arası transfer: ekleme, düzenleme, sıradan satıra çevirme. */
import { db } from '@/lib/db'
import type { Account, Debt, Transaction } from '@/types'
import { useAccountStore } from './accounts.store'
import { useDebtStore, debtPaymentPatches } from './debts.store'
import { isLive } from '@/lib/sync/tombstone'
import { classifyCrossWsLegs } from '@/lib/cross-workspace'
import { localPatch, localBatch, type BatchOp } from '@/lib/sync/engine'
import { rowInWorkspace } from '@/lib/workspace-context'
import { useWorkspaceStore } from './workspace.store'
import { toBaseTry, fromBaseTry, baseAmount, baseSnapshot } from '@/lib/utils/fx'
import { setDeletedWithDebts, txSortComparator } from './transactions.helpers'
import type { CrossWorkspaceTransferInput, TransactionGet, TransactionSet, TransactionState } from './transactions.types'

/** Alanlar arası transfer bacaklarını işaretleyen ikon — kategori analizlerinden
 *  hariç tutulsun diye (bkz. addCrossWorkspaceTransfer). */
const CROSS_WS_ICON = '⇄'

/** Alanlar arası transferi düzenlerken karşı bacak(lar): satırın kendisi hariç,
 *  aynı workspaceTransferId'li canlı satırlar (ham Dexie — karşı alan yüklü değil). */
export async function crossWorkspacePeers(tx: Pick<Transaction, 'id' | 'workspaceTransferId'>): Promise<Transaction[]> {
  if (!tx.workspaceTransferId) return []
  const rows = await db.transactions.where('workspaceTransferId').equals(tx.workspaceTransferId).toArray()
  return (rows as Transaction[]).filter(p => p.id !== tx.id && isLive(p))
}

/** Borç ödemesi düzenlenirken borç yamaları: önce eski ödeme geri alınır (−1),
 *  yeni ödeme geri alınmış durumun ÜZERİNE uygulanır (+1). Aynı borçta taksit
 *  sayısı net değişmez, yalnız tutar farkı yansır. */
async function debtEditPatches(
  oldPay: { debtId: string; amount: number } | undefined,
  newPay: { debtId: string; amount: number } | undefined,
): Promise<Map<string, Partial<Debt>>> {
  const out = oldPay ? await debtPaymentPatches([oldPay], -1) : new Map<string, Partial<Debt>>()
  if (!newPay) return out
  const current = useDebtStore.getState().debts.find(d => d.id === newPay.debtId) ?? await db.debts.get(newPay.debtId)
  if (!current) return out
  const base = { ...current, ...(out.get(newPay.debtId) ?? {}) } as Debt
  // recordPayment/paymentPatches(+1) ile aynı aritmetik, geri alınmış durumun üstüne.
  const paidAmount = Math.round((base.paidAmount + newPay.amount) * 100) / 100
  const step = newPay.amount > 0 ? 1 : newPay.amount < 0 ? -1 : 0
  const paidInstallments = Math.max(0, (base.paidInstallments ?? 0) + step)
  out.set(newPay.debtId, { paidAmount, paidInstallments, isSettled: paidAmount >= base.totalAmount })
  return out
}

/** Bir hesabı (aktif alandaysa bellekten, değilse ham Dexie'den) okur ve
 *  verilen alana ait olduğunu doğrular. */
async function crossWsAccount(id: string, workspaceId: string): Promise<Account | undefined> {
  const mem = useAccountStore.getState().accounts.find(a => a.id === id)
  const acc = mem ?? (await db.accounts.get(id) as Account | undefined)
  return acc && isLive(acc) && rowInWorkspace(acc, workspaceId) ? acc : undefined
}

/** Kaynak/hedef hesabı doğrular ve karşı tutarı (gerekirse FX ile) hesaplar —
 *  ekleme ve düzenleme aynı kuralı kullanır. Tutar kaynak ya da hedef para
 *  biriminde verilebilir (giriş bacağından düzenleme hedef tutarı girer). */
async function resolveCrossWorkspaceAmounts(
  input: CrossWorkspaceTransferInput, sourceWorkspaceId: string, amountIn: 'source' | 'target' = 'source',
) {
  const sourceAccount = await crossWsAccount(input.sourceAccountId, sourceWorkspaceId)
  if (!sourceAccount) throw new Error('Kaynak hesap bulunamadı')
  const targetAccount = await crossWsAccount(input.targetAccountId, input.targetWorkspaceId)
  if (!targetAccount) throw new Error('Hedef hesap bulunamadı')

  const sourceCurrency = sourceAccount.currency
  const targetCurrency = targetAccount.currency
  // Karşı tutar kur yokken ham fallback'e düşebilir (transfer ANINDA donar,
  // sonradan düzeltilemez). KALICI snapshot ise baseSnapshot'tan gelir: kur
  // yoksa damgalanmaz, böylece baseAmount() kurlar gelince canlı çevirir
  // (withBase/update ile aynı kural — yanlış ham değer kalıcılaşmasın).
  const givenCurrency = amountIn === 'target' ? targetCurrency : sourceCurrency
  const amountTry = toBaseTry(input.amount, givenCurrency)
  const amountTrySnap = baseSnapshot(input.amount, givenCurrency) ?? undefined
  const convert = (to: typeof sourceCurrency) =>
    to === givenCurrency ? input.amount : fromBaseTry(amountTry, to)
  const sourceAmount = convert(sourceCurrency)
  const targetAmount = convert(targetCurrency)
  return { sourceCurrency, targetCurrency, sourceAmount, targetAmount, amountTry, amountTrySnap }
}

export const crossWorkspaceActions = (set: TransactionSet, get: TransactionGet): Pick<TransactionState,
  'addCrossWorkspaceTransfer' | 'updateCrossWorkspaceTransfer' | 'detachCrossWorkspaceTransfer'
> => ({
  // Çalışma alanları arası transfer (S1): kaynak alanda 'expense', hedef
  // alanda 'income' olarak iki bağımsız satır, ortak workspaceTransferId ile
  // eşleştirilir (bkz. yatırım al/sat linked-transaction deseni,
  // investment.store.ts — farkla: burada ATOMİK tek localBatch kullanılır).
  // Hedef hesap aktif alanda YÜKLENMEMİŞ olabileceğinden ham Dexie'den okunur.
  // Para birimleri farklıysa hedef tutar OLUŞTURMA ANINDA donan bir FX
  // dönüşümüyle hesaplanır — aynı-alan transferindeki gibi her okumada canlı
  // yeniden hesaplanmaz (artık iki bağımsız satır olduğu için mümkün değil).
  addCrossWorkspaceTransfer: async (input) => {
    const sourceWorkspaceId = useWorkspaceStore.getState().activeId
    if (!sourceWorkspaceId) throw new Error('Aktif çalışma alanı bulunamadı')

    const { sourceCurrency, targetCurrency, amountTry, amountTrySnap, targetAmount } =
      await resolveCrossWorkspaceAmounts(input, sourceWorkspaceId)

    // Borç ödemesi: borç hedef alana ait ve ödenecek yönde (benim borcum) olmalı.
    // Hedef alan yüklü olmadığından borç da ham Dexie'den okunur.
    let targetDebt: Debt | undefined
    if (input.targetDebtId) {
      targetDebt = await db.debts.get(input.targetDebtId)
      if (!targetDebt || !isLive(targetDebt) || !rowInWorkspace(targetDebt, input.targetWorkspaceId)
        || targetDebt.direction !== 'owe' || targetDebt.isSettled) {
        throw new Error('Ödenecek borç bulunamadı')
      }
    }

    const linkId = crypto.randomUUID()
    const now = new Date().toISOString()
    // Kategori analizlerinden hariç tutulsun diye bir ikon işareti taşır —
    // yatırım defter satırlarının kategori dağılımından hariç tutulma
    // deseniyle aynı (bkz. DetailedStats.tsx: `!t.icon` filtresi).
    const ICON = CROSS_WS_ICON

    const outgoing: Transaction = {
      id: crypto.randomUUID(),
      type: 'expense',
      amount: input.amount,
      amountTry: amountTrySnap,
      currency: sourceCurrency,
      date: input.date,
      accountId: input.sourceAccountId,
      icon: ICON,
      description: input.description,
      notes: input.notes,
      isInstallment: false,
      createdAt: now,
      updatedAt: now,
      workspaceId: sourceWorkspaceId,
      workspaceTransferId: linkId,
      peerWorkspaceId: input.targetWorkspaceId,
    }
    const incoming: Transaction = {
      ...outgoing,
      id: crypto.randomUUID(),
      type: 'income',
      amount: targetAmount,
      currency: targetCurrency,
      accountId: input.targetAccountId,
      workspaceId: input.targetWorkspaceId,
      peerWorkspaceId: sourceWorkspaceId,
    }

    // Alanlar arası borç ödemesi: hedef alanda, giriş bacağının yattığı hesaptan
    // sıradan bir borç ödemesi (debtId'li transfer — borçlar sayfasındaki
    // "Ödeme Yap" ile aynı biçim). Böylece hedef alanın borç geçmişi, ödeme
    // takibi ve silme/geri alma akışları ödemeyi kendi satırı olarak görür;
    // hedef hesabın bakiyesi ise giriş + ödeme ile net değişmez. Üç satır da
    // aynı workspaceTransferId'yi taşır → herhangi biri silinince hepsi silinir.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { icon: _icon, ...incomingFields } = incoming
    const payment: Transaction | undefined = targetDebt && {
      ...incomingFields,
      id: crypto.randomUUID(),
      type: 'transfer',
      debtId: targetDebt.id,
    }
    // Borç tutarları TRY bazlıdır (M4) — ödeme satırının TL değeriyle aynı kural.
    const debtPatches = payment
      ? await debtPaymentPatches([{ debtId: payment.debtId!, amount: amountTry }], 1)
      : new Map<string, Partial<Debt>>()

    await localBatch([
      { kind: 'upsert', table: 'transactions', entity: outgoing },
      { kind: 'upsert', table: 'transactions', entity: incoming },
      ...(payment ? [{ kind: 'upsert', table: 'transactions', entity: payment } as BatchOp] : []),
      ...[...debtPatches].map(([id, patch]): BatchOp => ({ kind: 'patch', table: 'debts', id, patch })),
    ], { source: 'form' })
    useDebtStore.getState().applyLocal(debtPatches)

    // Sadece AKTİF alana ait bacak belleğe alınır — karşı bacak o alan
    // yüklenmediği için burada yok; o alana geçilince reconcilingPull getirir.
    const next = [outgoing, ...get().transactions]
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
  },

  updateCrossWorkspaceTransfer: async (id, input) => {
    const activeId = useWorkspaceStore.getState().activeId
    if (!activeId) throw new Error('Aktif çalışma alanı bulunamadı')
    const sourceWorkspaceId = input.sourceWorkspaceId ?? activeId
    if (input.targetWorkspaceId === sourceWorkspaceId) throw new Error('Hedef alan kaynak alanla aynı olamaz')

    const cur = get().transactions.find(t => t.id === id)
    if (!cur) throw new Error('İşlem bulunamadı')
    // Taksit/sistem satırı alanlar arası transfere çevrilemez.
    if (cur.isInstallment || cur.installGroupId || cur.systemKind || cur.refundOfId) {
      throw new Error('Bu işlem alanlar arası transfere çevrilemez')
    }

    // Bacaklar: var olan alanlar arası transferde düzenlenen satır + karşı
    // bacaklar sınıflanır. Bağsız satırlar:
    //   • aynı-alan transferi (hedefi hesap) → çıkış bacağına dönüşür; kaynak
    //     aktif alandır;
    //   • aynı-alan borç ödemesi (debtId'li transfer) → ödeme bacağı olarak
    //     yerinde kalır; kaynak diğer alana taşınır, aradaki çıkış/giriş
    //     bacakları yeni doğar (hedef aktif alandır).
    let prevOut: Transaction | undefined
    let prevIn: Transaction | undefined
    let prevPayment: Transaction | undefined
    if (cur.workspaceTransferId) {
      const legs = classifyCrossWsLegs([cur, ...await crossWorkspacePeers(cur)])
      if (!legs.outgoing) throw new Error('Bu alanlar arası transfer düzenlenemez')
      ;({ outgoing: prevOut, incoming: prevIn, payment: prevPayment } = legs)
    } else if (cur.type === 'transfer' && cur.debtId && !cur.toAccountId) {
      prevPayment = cur
    } else if (cur.type !== 'transfer' || cur.debtId) {
      throw new Error('Bu işlem alanlar arası transfere çevrilemez')
    }
    // Düzenlenen satır kendi alanında kalır: çıkıştan düzenlemede kaynak,
    // girişten ya da borç ödemesinden düzenlemede hedef aktif alandır.
    const editingIncoming = cur.id === prevIn?.id || cur.id === prevPayment?.id
    if (editingIncoming ? input.targetWorkspaceId !== activeId : sourceWorkspaceId !== activeId) {
      throw new Error('Düzenlenen bacak kendi alanında kalmalı')
    }

    const { sourceCurrency, targetCurrency, sourceAmount, targetAmount, amountTry, amountTrySnap } =
      await resolveCrossWorkspaceAmounts(input, sourceWorkspaceId, input.amountIn)

    // Borç: hedef alana ait ve ödenecek yönde olmalı. Kapanmış borç yalnız bu
    // ödemenin kendi borcuysa kabul edilir (onu bu ödeme kapatmış olabilir).
    let targetDebt: Debt | undefined
    if (input.targetDebtId) {
      targetDebt = useDebtStore.getState().debts.find(d => d.id === input.targetDebtId)
        ?? await db.debts.get(input.targetDebtId)
      if (!targetDebt || !isLive(targetDebt) || !rowInWorkspace(targetDebt, input.targetWorkspaceId)
        || targetDebt.direction !== 'owe'
        || (targetDebt.isSettled && targetDebt.id !== prevPayment?.debtId)) {
        throw new Error('Ödenecek borç bulunamadı')
      }
    }

    const now = new Date().toISOString()
    const linkId = cur.workspaceTransferId ?? crypto.randomUUID()
    const shared = {
      date:        input.date,
      icon:        CROSS_WS_ICON,
      description: input.description,
      notes:       input.notes,
      amountTry:   amountTrySnap,
      isInstallment: false,
      updatedAt:   now,
      workspaceTransferId: linkId,
    }

    // Çıkış bacağı: var olan çıkış, (bağsız) aynı-alan transferi — o zaman
    // hedef/kategori alanları düşer — ya da (bağsız borç ödemesinden
    // çevrilirken) yepyeni bir satır.
    const outSeed: Transaction = prevOut
      ?? (cur.id === prevPayment?.id
        ? { ...cur, id: crypto.randomUUID(), debtId: undefined, createdAt: now }
        : cur)
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { toAccountId: _to, categoryId: _cat, categorySplits: _splits, ...outBase } = outSeed
    const outgoing: Transaction = {
      ...outBase,
      ...shared,
      type:        'expense',
      amount:      sourceAmount,
      currency:    sourceCurrency,
      accountId:   input.sourceAccountId,
      workspaceId: sourceWorkspaceId,
      peerWorkspaceId: input.targetWorkspaceId,
    }
    const incoming: Transaction = {
      ...(prevIn ?? {}),
      ...shared,
      id:            prevIn?.id ?? crypto.randomUUID(),
      type:          'income',
      amount:        targetAmount,
      currency:      targetCurrency,
      accountId:     input.targetAccountId,
      approvalStatus: (prevIn ?? outgoing).approvalStatus,
      createdAt:     prevIn?.createdAt ?? now,
      workspaceId:   input.targetWorkspaceId,
      peerWorkspaceId: sourceWorkspaceId,
    }

    // Borç ödemesi bacağı: giriş bacağının yattığı hesaptan borca transfer
    // (addCrossWorkspaceTransfer ile aynı biçim). Varsa id'si korunur.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { icon: _icon, ...incomingFields } = incoming
    const payment: Transaction | undefined = targetDebt && {
      ...incomingFields,
      id:        prevPayment?.id ?? crypto.randomUUID(),
      type:      'transfer',
      debtId:    targetDebt.id,
      createdAt: prevPayment?.createdAt ?? now,
    }
    // Borç tutarları (TRY): eski ödeme geri alınır, yenisi uygulanır.
    const debtPatches = await debtEditPatches(
      prevPayment?.debtId ? { debtId: prevPayment.debtId, amount: baseAmount(prevPayment) } : undefined,
      payment ? { debtId: payment.debtId!, amount: amountTry } : undefined,
    )
    const removedPayment = prevPayment && !payment ? prevPayment : undefined

    await localBatch([
      { kind: 'upsert', table: 'transactions', entity: outgoing },
      { kind: 'upsert', table: 'transactions', entity: incoming },
      ...(payment ? [{ kind: 'upsert', table: 'transactions', entity: payment } as BatchOp] : []),
      ...(removedPayment
        ? [{ kind: 'patch', table: 'transactions', id: removedPayment.id, patch: { deleted_at: now } } as BatchOp]
        : []),
      ...[...debtPatches].map(([did, patch]): BatchOp => ({ kind: 'patch', table: 'debts', id: did, patch })),
    ], { source: 'form' })
    useDebtStore.getState().applyLocal(debtPatches)

    // Bellek yalnız aktif alanın satırlarını tutar: yazılan bacaklardan aktif
    // alana ait olanlar yerine konur, gerisi (ve silinen ödeme) düşer.
    const written = [outgoing, incoming, ...(payment ? [payment] : [])]
    const touched = new Set([...written.map(t => t.id), ...(removedPayment ? [removedPayment.id] : [])])
    const next = [
      ...get().transactions.filter(t => !touched.has(t.id)),
      ...written.filter(t => t.workspaceId === activeId),
    ]
    next.sort(txSortComparator)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
  },

  detachCrossWorkspaceTransfer: async (id) => {
    const cur = get().transactions.find(t => t.id === id)
    if (!cur?.workspaceTransferId) return
    const peers = await crossWorkspacePeers(cur)
    // Karşı bacaklar (borç ödemesi dahil) silinir; borç katkısı geri alınır.
    if (peers.length) await setDeletedWithDebts([], peers, true)
    const clear: Partial<Transaction> = {
      workspaceTransferId: undefined,
      peerWorkspaceId:     undefined,
      ...(cur.icon === CROSS_WS_ICON ? { icon: undefined } : {}),
    }
    await localPatch('transactions', id, clear, { source: 'form' })
    const peerIds = new Set(peers.map(p => p.id))
    const next = get().transactions
      .filter(t => !peerIds.has(t.id))
      .map(t => t.id === id ? { ...t, ...clear } : t)
    set({ transactions: next })
    useAccountStore.getState().recomputeBalances(next)
  },
})
