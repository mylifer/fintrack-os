import { today } from '@/lib/utils/date'
import { baseAmount } from '@/lib/utils/fx'
import type { ReactNode } from 'react'
import type { Account, PersonRole, Transaction } from '@/types'
import type { TxSortOption } from '../TransactionList'

/* Hesap detayındaki işlem tablosunun sözleşmesi. Tablo yalnızca SUNUM
   katmanıdır: filtreleme, dönem, planlanan işlem üretimi ve seçim state'i
   sayfada (AccountDetailClient) kalır. */

export interface TxViewProps {
  /** Gösterilecek işlemler — gerçekleşenler + planlananlar birlikte. */
  transactions: Transaction[]
  /** Detayı açık olan hesap; bakiye/net hesapları bu hesabın gözünden yapılır.
   *  Verilmezse (İşlemler sayfası) tablo çok hesaplıdır: Hesap sütunu görünür. */
  account?: Account
  /** Planlanan (tekrarlayan şablondan projekte edilmiş) işlem id'leri. */
  projectedIds: Set<string>
  /** Planlanan işlemlerin kendisi — ileriye dönük bakiye projeksiyonu için. */
  plannedTxs: Transaction[]
  sort: TxSortOption
  emptyTitle: string
  emptyDescription: string
  onPersonClick?: (role: PersonRole, id: string) => void
  /** Kaydırma kabının yükseklik sınıfı. Sayfa kolonu sınırsız yükseklikte
   *  (ana layout `min-h-screen`) olduğu için `h-full` çöker — yükseklik
   *  viewport'a göre verilir. */
  heightClass: string
  selectable?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (id: string) => void
  onSelectMany?: (ids: string[], selected: boolean) => void
  /** Tablonun üstünde, çerçevenin içinde gösterilen özet şeridi. */
  summary?: ReactNode
  /** Tablonun en altında sabit duran toplam satırı (Excel'deki gibi). */
  footer?: ReactNode
}

/** Gün sınırı: legacy tam-ISO datetime tarihler (`2026-08-15T15:00`) de doğru
 *  kıyaslansın diye her yerde `slice(0, 10)` ile karşılaştırılır. */
export function isFutureDate(date: string, todayStr: string = today()): boolean {
  return date.slice(0, 10) > todayStr
}

/** Listeyi "gelecek" (bugünden sonrası) ve "gerçekleşen" olarak ikiye ayırır —
 *  liste bu ayrımı iki bölüm olarak gösterir. */
export function splitFuture(
  transactions: Transaction[],
  todayStr: string = today(),
): { future: Transaction[]; past: Transaction[] } {
  const future: Transaction[] = []
  const past:   Transaction[] = []
  for (const t of transactions) {
    (isFutureDate(t.date, todayStr) ? future : past).push(t)
  }
  return { future, past }
}

/** Tutar sıralaması için karşılaştırıcı. Farklı para birimleri ancak ₺ karşılığı
 *  (baseAmount) üzerinden kıyaslanabilir — ham tutar $100'ü ₺500'ün altına koyar. */
export function compareByAmount(
  a: Pick<Transaction, 'amount' | 'currency' | 'amountTry'>,
  b: Pick<Transaction, 'amount' | 'currency' | 'amountTry'>,
  sort: TxSortOption,
): number {
  const d = Math.abs(baseAmount(a)) - Math.abs(baseAmount(b))
  return sort === 'amount-asc' ? d : -d
}
