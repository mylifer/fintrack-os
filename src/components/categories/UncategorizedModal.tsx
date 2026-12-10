'use client'

import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import { CategoryCascadeSelect } from '@/components/categories/CategoryCascadeSelect'
import { useCategoryStore, usePeopleStore, useTransactionStore } from '@/store'
import { useUndoStore } from '@/store/undo.store'
import { uncategorizedGroups, type UncategorizedGroup } from '@/lib/utils/uncategorized'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'

/* Kategorisiz kayıtları alıcıya (yoksa açıklamaya) göre gruplu listeler; her
   grup tek kategori seçimiyle toptan kategorilenir. Yazma updateMany ile:
   tek adımda, "Geri al" ile geri alınabilir. */

export function useUncategorizedGroups(): UncategorizedGroup[] {
  const transactions = useTransactionStore(s => s.transactions)
  const people = usePeopleStore(s => s.people)
  return useMemo(() => uncategorizedGroups(transactions, people), [transactions, people])
}

interface Applied { toastId: string; text: string }

export function UncategorizedModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const groups = useUncategorizedGroups()
  const total = groups.reduce((s, g) => s + g.ids.length, 0)
  // Uygulamadan sonra "Geri al" pencerenin İÇİNDE de durur: ekranın köşesindeki
  // geri alma bildirimi açık pencerenin arkasında kalıp tıklanamıyordu.
  const [applied, setApplied] = useState<Applied | null>(null)
  const toastAlive = useUndoStore(s => !!applied && s.toasts.some(t => t.id === applied.toastId))
  const runUndo = useUndoStore(s => s.runUndo)
  return (
    <Modal open={open} onClose={onClose} title={`Kategorisiz kayıtlar${total ? ` · ${total}` : ''}`} size="lg">
      <div className="flex flex-col overflow-y-auto overflow-x-hidden">
        {applied && toastAlive && (
          <div role="status" className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-xl bg-green-600/10 px-4 py-2.5 text-sm">
            <span className="min-w-0">{applied.text}</span>
            <button type="button" onClick={() => { void runUndo(applied.toastId); setApplied(null) }} className="shrink-0 font-medium text-foreground underline underline-offset-2">
              Geri al
            </button>
          </div>
        )}
        <p className="px-6 pt-4 pb-2 text-sm text-muted-foreground">
          Aynı alıcının ya da aynı açıklamanın kayıtları birlikte duruyor. Kategori seçip <b className="text-foreground font-medium">Uygula</b> dersen o gruptaki bütün kayıtlara yazılır; yanlışlıkla yaparsan “Geri al” ile dönebilirsin.
        </p>
        {groups.length === 0
          ? <div className="px-6 py-10 text-center text-sm text-muted-foreground">Kategorisiz kayıt kalmadı.</div>
          : <ul className="divide-y divide-border">{groups.map(g => <GroupRow key={g.key} g={g} onApplied={setApplied} />)}</ul>}
      </div>
    </Modal>
  )
}

function GroupRow({ g, onApplied }: { g: UncategorizedGroup; onApplied: (a: Applied) => void }) {
  const categories = useCategoryStore(useShallow(s => s.getByScope(g.type)))
  const updateMany = useTransactionStore(s => s.updateMany)
  const [categoryId, setCategoryId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function apply() {
    if (!categoryId) return
    setBusy(true); setError('')
    try {
      await updateMany(g.ids, { categoryId })
      const toast = useUndoStore.getState().toasts.at(-1)
      const cat = categories.find(c => c.id === categoryId)?.name ?? 'seçilen kategori'
      if (toast) onApplied({ toastId: toast.id, text: `“${g.title}”: ${g.ids.length} kayıt → ${cat}` })
    } catch (err) {
      console.error('[uncategorized:apply]', err)
      setError('Kaydedilemedi. Tekrar dene.')
      setBusy(false)
    }
  }

  return (
    <li className="px-6 py-4 flex flex-col gap-2.5" data-testid="uncat-group">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium truncate">{g.title}</span>
          <span className="text-xs font-medium text-muted-foreground shrink-0">{g.type === 'income' ? 'Gelir' : 'Gider'}</span>
        </div>
        <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
          {g.ids.length} kayıt · {formatCurrency(g.total)} · son {formatDate(g.lastDate)}
        </div>
        {g.recipientId && g.sample.some(t => t.description && t.description !== g.title) && (
          <div className="text-xs text-muted-foreground truncate mt-0.5">
            {g.sample.map(t => t.description).filter(Boolean).join(' · ')}
          </div>
        )}
        {error && <div className="text-xs text-destructive mt-1">{error}</div>}
      </div>
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <CategoryCascadeSelect categories={categories} value={categoryId} onChange={setCategoryId} placeholder="Kategori seç" />
        </div>
        <Button size="sm" onClick={apply} disabled={!categoryId} loading={busy} className="rounded-xl shrink-0" aria-label={`${g.title} grubuna uygula`}>
          Uygula
        </Button>
      </div>
    </li>
  )
}
