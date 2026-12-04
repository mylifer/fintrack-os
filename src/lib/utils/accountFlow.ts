import { toMinor } from '@/lib/utils/money'
import type { Transaction } from '@/types'

/** Satırın bir hesaba etkisi (kuruş): + giren, − çıkan. Hesap detayındaki
 *  ekstre düzeni (Çıkan / Giren sütunları) ve iki satırlı listenin gün
 *  toplamı bunu okur. Transferde yön, hesabın kaynak mı hedef mi olduğuna
 *  göre; iade (negatif gider) girene düşer. */
export function accountFlowMinor(
  tx: Pick<Transaction, 'type' | 'amount' | 'toAccountId'>,
  accountId?: string,
): number {
  const m = toMinor(tx.amount)
  if (tx.type === 'transfer') return tx.toAccountId === accountId ? Math.abs(m) : -Math.abs(m)
  if (tx.type === 'income') return m
  return -m
}
