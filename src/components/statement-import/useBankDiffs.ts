'use client'

import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore, useTransactionStore } from '@/store'
import { isCommitted, useStatementDraftsStore, type StatementDraft } from '@/store/statement-drafts.store'
import { explainBankDiff } from '@/lib/statement-import/diff-explain'
import type { Account } from '@/types'

/** Hesabın farkı ölçülebilen en son onaylı ekstresi: kartta kesilmiş ekstre,
 *  vadesizde bakiye sütunu olan döküm. */
export function latestDiffDraft(drafts: readonly StatementDraft[], account: Pick<Account, 'id' | 'type'>): StatementDraft | undefined {
  const isCard = account.type === 'credit_card'
  return drafts
    .filter(d => isCommitted(d) && d.accountId === account.id && (isCard
      ? d.statement.type === 'credit_card' && !d.statement.provisional && !d.statement.mapped && !!d.statement.summary
      : d.statement.type === 'checking' && !!d.statement.account && (!d.statement.mapped || d.statement.mapped.hasBalance)))
    .sort((a, b) => b.statement.statementDate.localeCompare(a.statement.statementDate))[0]
}

export interface AccountBankDiff {
  account: Account
  /** Bankayla fark (büyüklük, TL) */
  amount: number
  /** Farkın ölçüldüğü gün (kesim / dönem sonu) */
  date: string
  kind: 'card' | 'checking'
}

/** Son ekstresiyle tutmayan hesaplar (ana sayfa uyarısı). Hesap sayfasındaki
 *  açıklamayla aynı hesap: explainBankDiff. Kayıtlar yüklenmeden boş döner
 *  (açılışta yanlış "fark var" çıkmasın). */
export function useBankDiffs(): AccountBankDiff[] {
  const drafts = useStatementDraftsStore(s => s.drafts)
  const load = useStatementDraftsStore(s => s.load)
  useEffect(() => { load() }, [load])
  const ready = useTransactionStore(s => s.ready)
  const transactions = useTransactionStore(s => s.transactions)
  const accounts = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  return useMemo(() => {
    if (!ready || drafts.length === 0) return []
    const out: AccountBankDiff[] = []
    for (const account of accounts) {
      const d = latestDiffDraft(drafts, account)
      const ex = d ? explainBankDiff(d.statement, account, transactions) : null
      if (ex && ex.total !== 0) out.push({ account, amount: Math.abs(ex.total), date: ex.date, kind: ex.kind })
    }
    return out.sort((a, b) => b.amount - a.amount)
  }, [ready, drafts, accounts, transactions])
}
