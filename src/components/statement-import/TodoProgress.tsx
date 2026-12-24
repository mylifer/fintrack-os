'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEscapeKey } from '@/lib/hooks/useEscapeKey'
import { formatCurrency } from '@/lib/utils/currency'
import { type PlanRow } from '@/lib/statement-import/classify'
import { rowTitle, type RowChoices, type RowEdit } from '@/lib/statement-import/commit'

/** Yapılacaklar sayacı ve "Kalanlar" listesi: karar bekleyen ya da eksik alanı olan satırlar. */
export function TodoProgress({ todo, decisions, edits, onJump }: {
  todo: { row: PlanRow; undecided: boolean; done: boolean; why: string | null }[]
  decisions: RowChoices
  edits: Record<string, RowEdit>
  onJump: (row: PlanRow, openDrawer: boolean) => void
}) {
  const [showTodo, setShowTodo] = useState(false)
  // "Kalanlar" açılır listesi Radix dışı bir katman → Esc ile kapanır.
  const todoRef = useRef<HTMLDivElement>(null)
  useEscapeKey(showTodo, () => setShowTodo(false), todoRef)
  const todoDone = todo.filter(t => t.done).length
  const remaining = todo.filter(t => !t.done)
  const jump = (row: PlanRow, openDrawer: boolean) => { setShowTodo(false); onJump(row, openDrawer) }
  // Karar bekleyen satırda seçim listede yapılır; eksik alan için çekmece açılır
  const jumpNext = () => { const t = remaining[0]; if (t) jump(t.row, !t.undecided) }
  return (
    <div className="relative flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => setShowTodo(v => !v)}
        aria-expanded={showTodo}
        className="flex items-center gap-2 text-xs tabular-nums rounded-lg px-2 py-1 -mx-2 hover:bg-muted"
        title="Kalanları göster"
      >
        <span className={cn('font-semibold', remaining.length ? 'text-amber-600' : 'text-green-600')}>
          {remaining.length ? `${todoDone}/${todo.length} tamamlandı · ${remaining.length} kalan` : `${todo.length}/${todo.length} tamamlandı`}
        </span>
        <span className="h-1.5 w-16 rounded-full bg-muted overflow-hidden">
          <span className={cn('block h-full rounded-full transition-all', remaining.length ? 'bg-primary' : 'bg-green-600')} style={{ width: `${(todoDone / todo.length) * 100}%` }} />
        </span>
      </button>
      {remaining.length > 0 && (
        <Button size="sm" variant="outline" className="rounded-lg" onClick={jumpNext}>Sıradaki →</Button>
      )}
      {showTodo && remaining.length > 0 && (
        <div ref={todoRef} className="absolute bottom-full left-0 mb-2 w-[min(22rem,calc(100vw-2rem))] max-h-72 overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-popover shadow-lg p-1.5">
          <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">Kalanlar</div>
          {remaining.map(t => (
            <button
              key={t.row.key}
              type="button"
              onClick={() => jump(t.row, !t.undecided)}
              className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-muted flex items-start gap-2"
            >
              <span className={cn('size-2 rounded-full mt-1.5 flex-shrink-0', t.undecided ? 'bg-orange-600' : 'bg-destructive')} />
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-2 text-sm">
                  <span className="truncate font-medium">{rowTitle(t.row, decisions, edits[t.row.key])}</span>
                  {t.row.amount !== null && <span className="tabular-nums text-muted-foreground whitespace-nowrap">{formatCurrency(t.row.amount)}</span>}
                </span>
                <span className="block text-xs text-muted-foreground truncate">{t.why}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
