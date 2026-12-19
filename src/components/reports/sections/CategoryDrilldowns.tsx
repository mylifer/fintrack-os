'use client'

import { useMemo } from 'react'
import { XIcon } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogClose,
} from '@/components/ui/dialog'
import { TransactionList }     from '@/components/transactions/TransactionList'
import type { CategorySlice }  from '@/components/reports/_CategoryDonutChart'
import { formatCurrency } from '@/lib/utils/currency'
import { buildDrilldownSummary } from '@/lib/reports/report-data'
import type { CategoryTrendPoint } from '@/components/reports/_CategoryTrendChart'
import type { Transaction } from '@/types'

/* ── Gider / gelir kategori detayı (drill-down) ─────────────────────
 * Grafikte bir kategoriye tıklanınca işlemleri pencerede açılır (kullanıcı
 * talebi, 19 Ara 2026 — önceden grafiklerin altında satır içi kart olarak
 * çıkıyordu). Sütun başlıklarına tıklayınca liste o sütuna göre sıralanır;
 * telefonda başlık olmadığından aynı sütunlar listenin üstünde düğmelerdir.
 * Esc, ✕ ile kapanır; dışarı tıklamak kapatmaz (DialogContent).
 * Listenin üstünde özet (kullanıcı seçimi C, 19 Ara 2026): işlem sayısı,
 * ortalama, en büyük tek tutar ve son 6 ayın küçük grafiği. Telefonda yalnız
 * ilk ikisi (yer dar). */
export function CategoryDrilldowns({
  isLoading, selectedCat, catFilteredTxs, catTrend, setSelectedCat, setActiveSliceIdx,
  selectedIncomeCat, incomeCatFilteredTxs, incomeCatTrend, setSelectedIncomeCat, setActiveIncomeSliceIdx,
}: {
  isLoading: boolean
  selectedCat: CategorySlice | null
  catFilteredTxs: Transaction[]
  catTrend: CategoryTrendPoint[]
  setSelectedCat: (s: CategorySlice | null) => void
  setActiveSliceIdx: (i: number | null) => void
  selectedIncomeCat: CategorySlice | null
  incomeCatFilteredTxs: Transaction[]
  incomeCatTrend: CategoryTrendPoint[]
  setSelectedIncomeCat: (s: CategorySlice | null) => void
  setActiveIncomeSliceIdx: (i: number | null) => void
}) {
  // Satırlar memo'lu → Set her render'da yeniden kurulmasın.
  const expenseCatId = selectedCat?.categoryId ?? null
  const incomeCatId  = selectedIncomeCat?.categoryId ?? null
  const expenseFocus = useMemo(() => expenseCatId ? new Set([expenseCatId]) : undefined, [expenseCatId])
  const incomeFocus  = useMemo(() => incomeCatId ? new Set([incomeCatId]) : undefined, [incomeCatId])
  return (
    <>
      <DrilldownDialog
        slice={!isLoading ? selectedCat : null}
        kind="expense"
        transactions={catFilteredTxs}
        trend={catTrend}
        focus={expenseFocus}
        onClose={() => { setSelectedCat(null); setActiveSliceIdx(null) }}
      />
      <DrilldownDialog
        slice={!isLoading && !selectedCat ? selectedIncomeCat : null}
        kind="income"
        transactions={incomeCatFilteredTxs}
        trend={incomeCatTrend}
        focus={incomeFocus}
        onClose={() => { setSelectedIncomeCat(null); setActiveIncomeSliceIdx(null) }}
      />
    </>
  )
}

function DrilldownDialog({ slice, kind, transactions, trend, focus, onClose }: {
  slice: CategorySlice | null
  kind: 'expense' | 'income'
  transactions: Transaction[]
  trend: CategoryTrendPoint[]
  focus: ReadonlySet<string> | undefined
  onClose: () => void
}) {
  const categoryId = slice?.categoryId ?? null
  const summary = useMemo(() => buildDrilldownSummary(transactions, categoryId), [transactions, categoryId])
  return (
    <Dialog open={!!slice} onOpenChange={v => !v && onClose()}>
      {slice && (
        <DialogContent
          showCloseButton={false}
          data-testid="category-drilldown"
          className="gap-0 p-0 max-h-[90vh] flex flex-col sm:max-w-3xl lg:max-w-5xl"
        >
          <DialogHeader className="flex-row items-center gap-3 px-5 py-4 border-b border-border/50 flex-shrink-0 text-left">
            <span className="w-3 h-3 rounded-sm flex-shrink-0" style={{ background: slice.color }} />
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-base font-semibold text-foreground truncate">{slice.name}</DialogTitle>
              <DialogDescription className="text-xs font-medium text-muted-foreground">
                {transactions.length} işlem · {kind === 'expense' ? 'gider' : 'gelir'}
              </DialogDescription>
            </div>
            <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${kind === 'expense' ? 'text-destructive' : 'text-green-600'}`}>
              {kind === 'expense' ? '−' : '+'}{formatCurrency(slice.amount)}
            </span>
            <DialogClose
              className="w-8 h-8 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-accent transition-colors flex-shrink-0"
              aria-label="Kapat"
            >
              <XIcon className="size-4" />
            </DialogClose>
          </DialogHeader>
          {transactions.length > 0 && (
            <DrilldownSummaryRow summary={summary} trend={trend} color={slice.color} />
          )}
          <div data-testid="drilldown-list" className="min-h-0 flex-1 overflow-x-hidden p-3 pt-0">
            <TransactionList
              dense
              sortableColumns
              heightClass="max-h-[min(520px,calc(90vh-240px))]"
              transactions={transactions}
              focusCategoryIds={focus}
              showAccount
              emptyTitle="İşlem bulunamadı"
              emptyDescription={`Seçili dönemde bu kategoride ${kind === 'expense' ? 'gider' : 'gelir'} yok.`}
            />
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}

function SummaryTile({ label, value, sub, className = '' }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={`min-w-0 rounded-2xl border border-border px-3.5 py-3 ${className}`}>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums text-foreground truncate">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground truncate" title={sub}>{sub}</div>}
    </div>
  )
}

function DrilldownSummaryRow({ summary, trend, color }: {
  summary: ReturnType<typeof buildDrilldownSummary>
  trend: CategoryTrendPoint[]
  color: string
}) {
  const max = Math.max(0, ...trend.map(p => p.amount))
  return (
    <div data-testid="drilldown-summary" className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.4fr)] sm:p-4">
      <SummaryTile label="İşlem" value={String(summary.count)} />
      <SummaryTile label="Ortalama" value={formatCurrency(summary.average)} />
      <SummaryTile
        label="En büyük"
        value={summary.largest ? formatCurrency(summary.largest.amount) : '—'}
        sub={summary.largest?.description || undefined}
        className="hidden sm:block"
      />
      {trend.length > 0 && (
        <div className="hidden min-w-0 rounded-2xl border border-border px-3.5 py-3 sm:block">
          <div className="text-xs font-medium text-muted-foreground">Son 6 ay</div>
          <ol className="mt-1.5 flex h-[60px] items-end gap-2" aria-label="Son 6 ayın tutarları">
            {trend.map((p, i) => {
              const last = i === trend.length - 1
              return (
                <li key={p.label} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${p.label}: ${formatCurrency(p.amount)}`}>
                  <span className="sr-only">{p.label}: {formatCurrency(p.amount)}</span>
                  <span
                    aria-hidden
                    className="w-full max-w-7 rounded-md"
                    style={{
                      height: Math.max(3, max > 0 ? Math.round((p.amount / max) * 40) : 0),
                      background: color,
                      opacity: last ? 1 : 0.35,
                    }}
                  />
                  <span aria-hidden className="text-xs text-muted-foreground truncate">{p.label.split(' ')[0]}</span>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </div>
  )
}
