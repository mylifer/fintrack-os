'use client'

import { TransactionList } from '@/components/transactions/TransactionList'
import { useAccountListStyle } from '@/lib/hooks/useAccountListStyle'
import type { TxViewProps } from './shared'

/* ── Ortak işlem tablosu ─────────────────────────────────────────────────────
   Hesap detayı ve İşlemler sayfası AYNI tabloyu kullanır: biri değişince öteki
   de değişir. Fark yalnız sütunlarda:
   - `account` verilirse (hesap detayı) tablo o hesabın defteridir: Hesap
     sütunu gizli, Güncel Bakiye sütunu görünür.
   - verilmezse (İşlemler) çok hesaplı listedir: Hesap sütunu görünür, bakiye
     sütunu yoktur.
   Ekstre/Liste stili iki sayfada ortaktır (useAccountListStyle). */
export function TableView({
  transactions, account, projectedIds, plannedTxs, sort,
  emptyTitle, emptyDescription, onPersonClick, heightClass,
  selectable, selectedIds, onToggleSelect, onSelectMany, summary, footer,
}: TxViewProps) {
  const [tableStyle] = useAccountListStyle()
  return (
    <TransactionList
      heightClass={heightClass}
      pageScroll
      transactions={transactions}
      projectedIds={projectedIds}
      plannedTxs={plannedTxs}
      layout="table"
      framed
      tableStyle={tableStyle}
      sort={sort}
      showAccount={!account}
      primaryAccountId={account?.id}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      onPersonClick={onPersonClick}
      selectable={selectable}
      selectedIds={selectedIds}
      onToggleSelect={onToggleSelect}
      onSelectMany={onSelectMany}
      summary={summary}
      footer={footer}
    />
  )
}

/** Ekstre / Liste stil düğmesi — iki sayfada da aynı seçimi değiştirir.
 *  Telefonda liste her zaman kart düzeninde olduğu için yalnız masaüstünde. */
export function ListStyleToggle({ className = '' }: { className?: string }) {
  const [listStyle, setListStyle] = useAccountListStyle()
  return (
    <div className={`hidden lg:flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 ${className}`} role="group" aria-label="Liste görünümü">
      {([['statement', 'Ekstre'], ['twoLine', 'Liste']] as const).map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => setListStyle(v)}
          aria-pressed={listStyle === v}
          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${listStyle === v ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
