import type { Transaction } from '@/types'
import { today } from './date'

/** Son eklenen işlemler: işlem tarihinden bağımsız, ekleme zamanına (createdAt)
 *  göre. `showFuture` kapalıyken gelecek tarihli (planlı) satırlar atlanır —
 *  taksitler ve planlı kayıtlar toplu eklendiği için listeyi dolduruyordu. */
export function recentTransactions<T extends Pick<Transaction, 'date' | 'createdAt'>>(
  transactions: T[],
  count: number,
  showFuture: boolean,
  asOf: string = today(),
): T[] {
  const pool = showFuture ? transactions : transactions.filter(t => t.date.slice(0, 10) <= asOf)
  return [...pool].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).slice(0, count)
}
