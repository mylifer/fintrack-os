'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import { computeTransactionEffect, excludeFuture } from '@/lib/utils/calculations'
import type { Account, Debt, InvestmentTransaction, Transaction } from '@/types'
import { useTransactionStore } from './transactions.store'
import { useDebtStore, debtPaymentPatches } from './debts.store'
import { useRecurringStore } from './recurring.store'
import { useInvestmentStore } from './investment.store'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, localBatch, reconcilingPull } from '@/lib/sync/engine'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import { baseAmount } from '@/lib/utils/fx'

interface AccountState {
  accounts: Account[]
  loading: boolean
  ready: boolean
  load: () => Promise<void>
  add: (account: Account) => Promise<void>
  update: (id: string, patch: Partial<Account>) => Promise<void>
  remove: (id: string) => Promise<void>
  recomputeBalances: (transactions: Transaction[]) => void
  getById: (id: string) => Account | undefined
}

export const useAccountStore = create<AccountState>()((set, get) => ({
  accounts: [],
  loading: false,
  ready: false,

  // `ready` load'da değil, bakiyeler hesaplanınca (recomputeBalances) açılır:
  // aradaki an hesaplar yalnız açılış bakiyesiyle durur (ör. çalışma alanı
  // geçişinde Net Varlık bir an yanlış görünüyordu).
  load: async () => {
    set({ loading: true })
    // Reconciling pull (C2) + pagination (C6). Cloud accounts have no `balance`
    // column — seed a placeholder; DataProvider.recomputeBalances corrects it.
    try {
      const raw = await reconcilingPull<Account>('accounts')
      // Yeniden yüklemede (yerel-önce açılışın bulut turu, canlı senkron) bilinen
      // hesabın hesaplanmış bakiyesi korunur: recomputeBalances birazdan
      // tazeler; aradaki an grafikler/kartlar açılış bakiyesini görmesin.
      const prev = new Map(get().accounts.map(a => [a.id, a.balance]))
      const accounts = raw.map(a => ({ ...a, balance: prev.get(a.id) ?? a.initialBalance ?? 0 }))
      set({ accounts, loading: false })
    } catch (err) {
      console.error('[accounts:load]', err)
      const raw = (await db.accounts.toArray()).filter(isLive).filter(rowInActiveWorkspace)
      const accounts = raw.map(a => ({ ...a, initialBalance: a.initialBalance ?? a.balance }))
      set({ accounts, loading: false })
    }
  },

  add: async (account) => {
    // Durable write (C1); the outbox snapshot strips the computed `balance`.
    await localUpsert('accounts', account)
    set(s => ({ accounts: [...s.accounts, account] }))
  },

  update: async (id, patch) => {
    await localPatch('accounts', id, patch)
    set(s => ({
      accounts: s.accounts.map(a => a.id === id ? { ...a, ...patch } : a),
    }))
  },

  remove: async (id) => {
    // 1. Bağlı tüm CANLI işlemleri tam olarak çek (debtId kontrolü için obje gerekiyor).
    //    isLive şart: Dexie tombstone'lu satırları tutmaya devam eder ve zaten
    //    silinmiş bir borç ödemesi 2. adımda İKİNCİ kez revertPayment'tan geçerdi
    //    (silme anında bir kez geri alınmıştı). revertPayment `Math.max(0, …)` ile
    //    kırptığı için basit vakada fark görünmez; borcun BAŞKA bir hesaptan
    //    yapılmış canlı ödemesi varsa paidAmount gerçek değerinin altına düşer ve
    //    kalan borç kalıcı olarak şişer (paidAmount kalıcı bir sütundur, buluta
    //    senkronlanır). Bkz. accounts.store.test.ts — "tombstone'lu borç ödemesi".
    const linkedTxs = (await db.transactions
      .filter(t => t.accountId === id || t.toAccountId === id)
      .toArray() as Transaction[]).filter(isLive)
    // Çalışma alanları arası transferin KARŞI bacağı başka alandaki bir hesaba
    // yazılıdır; tekil silme (transactions.store remove) onu da tombstone'lar.
    // Hesap silmede atlanınca diğer alanda karşılığı olmayan bir satır kalıyordu.
    const linkedIds   = new Set(linkedTxs.map(t => t.id))
    const transferIds = new Set(linkedTxs.flatMap(t => (t.workspaceTransferId ? [t.workspaceTransferId] : [])))
    const peerTxs = transferIds.size === 0 ? [] : (await db.transactions
      .filter(t => !!t.workspaceTransferId && transferIds.has(t.workspaceTransferId) && !linkedIds.has(t.id))
      .toArray() as Transaction[]).filter(isLive)
    const linkedTxIds = [...linkedTxs, ...peerTxs].map(t => t.id)

    // 2. Borç bağlantılı işlemlerin ödemelerini geri al (TL bazında, taksit
    //    sayısı da düşürülerek — M3/M4). Yamalar YAZILMADAN hesaplanır ve
    //    aşağıdaki atomik bloğa girer (veri denetimi #7): eskiden borçlar ayrı
    //    ayrı ÖNCE yazılıyordu; toplu yazma düşerse ya da sekme kapanırsa borç
    //    geri alınmış, hesap ve ödemeler canlı kalıyordu. Karşı bacak da bir borç
    //    ödemesi olabilir (alanlar arası borç ödemesi): borcu genelde BAŞKA
    //    alandadır, bellekte yoktur → debtPaymentPatches Dexie'den okur.
    const payments = [...linkedTxs, ...peerTxs].filter(t => t.debtId)
    const debtPatches = payments.length === 0
      ? new Map<string, Partial<Debt>>()
      : await debtPaymentPatches(payments.map(t => ({ debtId: t.debtId!, amount: baseAmount(t) })), -1)

    // 3+4. Hesabı VE bağlı işlemleri TEK atomik blokta tombstone'la (C5): ikisi
    // ya birlikte silinir ya da hiç — yarıda kalıp dangling (hesapsız işlem /
    // işlemsiz hesap) bırakmaz. Kalan temizlikler (borç/tekrarlayan/yatırım)
    // outbox üzerinden tek tek dayanıklı kalır.
    const ts = new Date().toISOString()
    await localBatch([
      ...(linkedTxIds.length > 0
        ? [{ kind: 'patchMany' as const, table: 'transactions' as const, ids: linkedTxIds, patch: { deleted_at: ts } }]
        : []),
      { kind: 'patch' as const, table: 'accounts' as const, id, patch: { deleted_at: ts } },
      ...[...debtPatches].map(([debtId, patch]) => ({ kind: 'patch' as const, table: 'debts' as const, id: debtId, patch })),
    ])
    if (debtPatches.size > 0) useDebtStore.getState().applyLocal(debtPatches)

    // 4b. Bu hesaba bağlı tekrarlayan işlemleri sil — aksi halde silinmiş
    // hesaba yeni işlemler üretilmeye devam eder
    const recurringStore = useRecurringStore.getState()
    const linkedRecurring = recurringStore.recurring.filter(r => r.accountId === id || r.toAccountId === id)
    for (const r of linkedRecurring) {
      // No undo toast for cascade children — account deletion is a lossy
      // multi-store cascade with no single-entity restore (out of scope).
      await recurringStore.remove(r.id, { undoable: false })
    }

    // 4c. Yatırım işlemlerindeki hesap referanslarını temizle (linked tx'ler
    // adım 3'te silindi; referanslar dangling kalmasın)
    const investStore = useInvestmentStore.getState()
    const linkedInvest = investStore.transactions.filter(t => t.sourceAccountId === id || t.targetAccountId === id)
    for (const t of linkedInvest) {
      const patch: Partial<InvestmentTransaction> = { linkedTransactionId: undefined }
      if (t.sourceAccountId === id) patch.sourceAccountId = undefined
      if (t.targetAccountId === id) patch.targetAccountId = undefined
      await localPatch('investment_transactions', t.id, patch as Record<string, unknown>)
    }
    if (linkedInvest.length > 0) {
      const linkedIds = new Set(linkedInvest.map(t => t.id))
      useInvestmentStore.setState(s => ({
        transactions: s.transactions.map(t => linkedIds.has(t.id)
          ? {
              ...t,
              linkedTransactionId: undefined,
              ...(t.sourceAccountId === id && { sourceAccountId: undefined }),
              ...(t.targetAccountId === id && { targetAccountId: undefined }),
            }
          : t),
      }))
    }

    // 4d. Borçların bu hesaba işaret eden ödeme hesabı bağlantısını temizle
    const debtStore = useDebtStore.getState()
    for (const d of debtStore.debts.filter(d => d.accountId === id)) {
      await debtStore.update(d.id, { accountId: undefined })
    }

    // 5. Store'ları güncelle
    const removedTxIds = new Set(linkedTxIds)
    const remainingTxs = useTransactionStore.getState().transactions.filter(
      t => t.accountId !== id && t.toAccountId !== id && !removedTxIds.has(t.id),
    )
    useTransactionStore.setState({ transactions: remainingTxs })
    set(s => ({ accounts: s.accounts.filter(a => a.id !== id) }))
    // 6. Kalan hesapların bakiyelerini yeniden hesapla (transfer işlemleri etkilenmiş olabilir)
    get().recomputeBalances(remainingTxs)
  },

  recomputeBalances: (transactions) => {
    // Gelecek tarihli işlemler güncel bakiyeye dahil edilmez; günü gelince
    // (DataProvider'daki gün-değişimi tetikleyicisi veya sonraki yükleme ile)
    // otomatik olarak bakiyeye işlenir.
    const posted = excludeFuture(transactions)
    set(s => ({
      accounts: s.accounts.map(a => ({
        ...a,
        balance: a.initialBalance + computeTransactionEffect(a, posted),
      })),
      ready: true,
    }))
  },

  getById: (id) => get().accounts.find(a => a.id === id),
}))
