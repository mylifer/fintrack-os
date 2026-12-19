'use client'

import { useMemo } from 'react'
import { XIcon } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogClose,
} from '@/components/ui/dialog'
import { TransactionList }     from '@/components/transactions/TransactionList'
import type { CategorySlice }  from '@/components/reports/_CategoryDonutChart'
import { formatCurrency } from '@/lib/utils/currency'
import type { Transaction } from '@/types'

/* ── Gider / gelir kategori detayı (drill-down) ─────────────────────
 * Grafikte bir kategoriye tıklanınca işlemleri pencerede açılır (kullanıcı
 * talebi, 19 Ara 2026 — önceden grafiklerin altında satır içi kart olarak
 * çıkıyordu). Sütun başlıklarına tıklayınca liste o sütuna göre sıralanır;
 * telefonda başlık olmadığından aynı sütunlar listenin üstünde düğmelerdir.
 * Esc, ✕ ile kapanır; dışarı tıklamak kapatmaz (DialogContent). */
export function CategoryDrilldowns({
  isLoading, selectedCat, catFilteredTxs, setSelectedCat, setActiveSliceIdx,
  selectedIncomeCat, incomeCatFilteredTxs, setSelectedIncomeCat, setActiveIncomeSliceIdx,
}: {
  isLoading: boolean
  selectedCat: CategorySlice | null
  catFilteredTxs: Transaction[]
  setSelectedCat: (s: CategorySlice | null) => void
  setActiveSliceIdx: (i: number | null) => void
  selectedIncomeCat: CategorySlice | null
  incomeCatFilteredTxs: Transaction[]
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
        focus={expenseFocus}
        onClose={() => { setSelectedCat(null); setActiveSliceIdx(null) }}
      />
      <DrilldownDialog
        slice={!isLoading && !selectedCat ? selectedIncomeCat : null}
        kind="income"
        transactions={incomeCatFilteredTxs}
        focus={incomeFocus}
        onClose={() => { setSelectedIncomeCat(null); setActiveIncomeSliceIdx(null) }}
      />
    </>
  )
}

function DrilldownDialog({ slice, kind, transactions, focus, onClose }: {
  slice: CategorySlice | null
  kind: 'expense' | 'income'
  transactions: Transaction[]
  focus: ReadonlySet<string> | undefined
  onClose: () => void
}) {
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
          <div className="min-h-0 flex-1 overflow-x-hidden p-3">
            <TransactionList
              dense
              sortableColumns
              heightClass="max-h-[min(560px,calc(90vh-120px))]"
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
