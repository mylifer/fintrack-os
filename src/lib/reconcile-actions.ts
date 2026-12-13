'use client'

import { localBatch, type BatchOp } from '@/lib/sync/engine'
import { removeStamp } from '@/lib/utils/account-reconcile'
import { useAccountStore } from '@/store/accounts.store'
import { useTransactionStore, txSortComparator } from '@/store/transactions.store'
import { useUndoStore } from '@/store/undo.store'
import type { Account, ReconcileStamp, Transaction } from '@/types'

/* ── Mutabakat kaydı silme ───────────────────────────────────────────────────

   Yanlış tarihe ya da yanlış bakiyeye atılmış bir damga defterde kalırsa fark
   analizinin başlangıç noktası yanlış olur ("30 Kasım'da tuttu" diyen bir
   satır aslında tutmamışsa sonraki her arama yanlış yerden başlar). Bu yüzden
   damga silinebilir.

   İKİ AYRI ŞEY vardır ve karıştırılmaz:

   1. DAMGA — "şu gün kontrol ettim" kaydı. Silinmesi bakiyeyi DEĞİŞTİRMEZ.
   2. DÜZELTME İŞLEMİ — fark varken yazılan hayalet satır. Bakiyeyi o tutar
      kadar oynatır. Silinmesi bakiyeyi eski haline döndürür.

   Kullanıcı pencerede hangisini (ya da ikisini) sileceğini seçer. İkisi TEK
   IndexedDB işleminde yazılır (yarı silinmiş bir çift kalmasın) ve TEK "geri
   al" ile birlikte geri gelir.
──────────────────────────────────────────────────────────────────────────── */

/** Damgayı — istenirse oluşturduğu düzeltme işlemiyle birlikte — siler.
 *  `correction` verilmezse yalnız damga gider, bakiye değişmez. */
export async function deleteReconcileStamp(
  account: Pick<Account, 'id' | 'reconciliations'>,
  stamp: ReconcileStamp,
  correction?: Transaction | null,
): Promise<void> {
  const before = account.reconciliations ? [...account.reconciliations] : undefined
  const after  = removeStamp(before, stamp)

  const ops = (deleted: boolean): BatchOp[] => [
    {
      kind: 'patch', table: 'accounts', id: account.id,
      patch: { reconciliations: deleted ? after : (before ?? null) },
    },
    ...(correction ? [{
      kind: 'patch' as const, table: 'transactions' as const, id: correction.id,
      patch: { deleted_at: deleted ? new Date().toISOString() : null },
    }] : []),
  ]

  const applyAccount = (list: ReconcileStamp[] | undefined) => {
    useAccountStore.setState(s => ({
      accounts: s.accounts.map(a => a.id === account.id ? { ...a, reconciliations: list } : a),
    }))
  }

  await localBatch(ops(true))
  applyAccount(after.length ? after : undefined)

  // Düzeltme satırı bellekten de düşer; bakiyeler yeniden hesaplanır.
  // Mutabakat satırının borcu, taksiti ya da transfer karşı bacağı olmaz
  // (Bakiye Eşitle onları yazmaz) — bu yüzden tombstone yetiyor.
  if (correction) {
    const remaining = useTransactionStore.getState().transactions.filter(t => t.id !== correction.id)
    useTransactionStore.setState({ transactions: remaining })
    useAccountStore.getState().recomputeBalances(remaining)
  }

  const label = correction ? 'Mutabakat kaydı ve düzeltme işlemi silindi' : 'Mutabakat kaydı silindi'
  useUndoStore.getState().pushUndo(label, async () => {
    await localBatch(ops(false), { source: 'undo' })
    applyAccount(before && before.length ? before : undefined)
    if (correction) {
      const current = useTransactionStore.getState().transactions
      const next = current.some(t => t.id === correction.id) ? current : [correction, ...current]
      next.sort(txSortComparator)
      useTransactionStore.setState({ transactions: next })
      useAccountStore.getState().recomputeBalances(next)
    }
  })
}
