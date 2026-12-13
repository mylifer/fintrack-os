'use client'

import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore, useTransactionStore } from '@/store'
import { useStatementDraftsStore } from '@/store/statement-drafts.store'
import { reconcileState, sinceReview, type ReconcileState, type SinceReview } from '@/lib/utils/account-reconcile'
import { today } from '@/lib/utils/date'

/* Mutabakat durumunun TEK kaynağı: hesap listesi, hesap detayı, telefon
   görünümü ve ekstre yükleme ekranı aynı sayıyı okur, ayrışamaz.
   Kapsama ekstre taslaklarından türetildiği için taslaklar burada yüklenir
   (sayfa onları başka bir yerden okumuyor olabilir). */

/** Her hesap için mutabakat durumu, hesap kimliğiyle. */
export function useReconcileStates(asOf: string = today()): Map<string, ReconcileState> {
  const accounts     = useAccountStore(useShallow(s => s.accounts))
  const transactions = useTransactionStore(useShallow(s => s.transactions))
  const drafts       = useStatementDraftsStore(useShallow(s => s.drafts))

  useEffect(() => { useStatementDraftsStore.getState().load() }, [])

  return useMemo(() => {
    const map = new Map<string, ReconcileState>()
    for (const a of accounts) map.set(a.id, reconcileState(a, transactions, drafts, asOf))
    return map
  }, [accounts, transactions, drafts, asOf])
}

/** Tek hesabın mutabakat durumu. */
export function useReconcileState(accountId: string | undefined, asOf: string = today()): ReconcileState | null {
  const states = useReconcileStates(asOf)
  return accountId ? states.get(accountId) ?? null : null
}

/** "Mutabakattan bu yana": çapa, hareket, beklenen bakiye ve açıklanamayan
 *  fark. Hesap yoksa null. */
export function useSinceReview(accountId: string | undefined, asOf: string = today()): SinceReview | null {
  const accounts     = useAccountStore(useShallow(s => s.accounts))
  const transactions = useTransactionStore(useShallow(s => s.transactions))
  const drafts       = useStatementDraftsStore(useShallow(s => s.drafts))

  useEffect(() => { useStatementDraftsStore.getState().load() }, [])

  return useMemo(() => {
    const account = accounts.find(a => a.id === accountId)
    return account ? sinceReview(account, transactions, drafts, asOf) : null
  }, [accounts, accountId, transactions, drafts, asOf])
}
