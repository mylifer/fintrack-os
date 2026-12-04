'use client'

import { TransactionList } from '@/components/transactions/TransactionList'
import type { TxViewProps } from './shared'

/* ── Tablo görünümü ──────────────────────────────────────────────────────────
   Hesap detayındaki defter tablosu — sütunlu, güncel bakiyeli, toplu seçim
   destekli. Tek görünüm: "Ayraçsız" ve "Tarih Kolonu" alternatifleri
   kullanıcının isteğiyle kaldırıldı (Aralık 2026). */
export function TableView({
  transactions, account, projectedIds, plannedTxs, sort,
  emptyTitle, emptyDescription, onPersonClick, heightClass,
  selectable, selectedIds, onToggleSelect, onSelectMany, tableStyle,
}: TxViewProps) {
  return (
    <TransactionList
      heightClass={heightClass}
      transactions={transactions}
      projectedIds={projectedIds}
      plannedTxs={plannedTxs}
      layout="table"
      framed
      tableStyle={tableStyle}
      sort={sort}
      showAccount={false}
      primaryAccountId={account.id}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      onPersonClick={onPersonClick}
      selectable={selectable}
      selectedIds={selectedIds}
      onToggleSelect={onToggleSelect}
      onSelectMany={onSelectMany}
    />
  )
}
