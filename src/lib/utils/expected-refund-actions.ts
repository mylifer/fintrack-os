'use client'

import { useTransactionStore } from '@/store/transactions.store'
import type { Transaction } from '@/types'
import { withExpectedRefund } from './expected-refund'

/** Beklemeyi yazar ya da (null) kaldırır; yalnız alımın notu değişir. Taksitli
 *  alımda BÜTÜN taksitlere yazılır: grubu web'de ya da iPhone'da düzenlemek,
 *  açılan taksidin notunu hepsine yazar; not tek taksitte dursa başka taksitten
 *  yapılan düzenleme beklemeyi sessizce silerdi. */
export async function saveExpectedRefund(tx: Transaction, expected: { since: string; amount: number } | null): Promise<void> {
  const store = useTransactionStore.getState()
  const rows = tx.installGroupId ? store.transactions.filter(t => t.installGroupId === tx.installGroupId) : [tx]
  const byNote = new Map<string, string[]>()
  for (const t of rows) {
    const notes = withExpectedRefund(t.notes, expected)
    byNote.set(notes, [...(byNote.get(notes) ?? []), t.id])
  }
  for (const [notes, ids] of byNote) await store.updateMany(ids, { notes }, undefined, 'refund')
}
