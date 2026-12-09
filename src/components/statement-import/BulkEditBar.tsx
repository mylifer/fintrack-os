'use client'

import { useMemo, useRef, useState } from 'react'
import { useEscapeKey } from '@/lib/hooks/useEscapeKey'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CategoryCascadeSelect } from '@/components/categories/CategoryCascadeSelect'
import { PersonSelect } from '@/components/people/PersonSelect'
import { useCategoryStore, usePeopleStore } from '@/store'
import { suggestCategoryIcon } from '@/lib/category-icon-suggest'
import type { Category } from '@/types'
import type { PlanRow } from '@/lib/statement-import/classify'
import type { RowChoices } from '@/lib/statement-import/commit'
import { BULK_DECISION_LABEL, bulkCategoryScope, decisionTargets, type BulkDecision } from '@/lib/statement-import/bulk'

/* ── Toplu düzenleme çubuğu (ekstre önizlemesi) ─────────────────────────────
   Seçili satırlara tek seferde karar, kategori ya da alıcı verir. Onay
   çubuğunun üstünde durur (yapışkan), böylece liste kaydırılırken de erişilir.
   Her işlemden sonra kaç satıra uygulandığı ve kaçının atlandığı yazılır. */

interface Props {
  selected: PlanRow[]
  choices: Readonly<RowChoices>
  onDecide: (kind: BulkDecision) => void
  onCategory: (categoryId: string, scope: 'expense' | 'income') => void
  /** Var olan alıcı (id), yeni alıcı (name) ya da alıcıyı kaldır (null) */
  onRecipient: (r: { id: string } | { name: string } | null) => void
  onClear: () => void
  onDone: () => void
  /** Son toplu işlemin sonucu */
  message: string
}

export function BulkEditBar({ selected, choices, onDecide, onCategory, onRecipient, onClear, onDone, message }: Props) {
  const categories  = useCategoryStore(s => s.categories)
  const addCategory = useCategoryStore(s => s.add)
  const people      = usePeopleStore(s => s.people)
  const recipients  = useMemo(() => people.filter(p => p.role === 'recipient' && !p.isArchived), [people])
  // Seçiciler her uygulamadan sonra boşa döner (yeniden mount)
  const [round, setRound] = useState(0)
  // Esc toplu düzenlemeden çıkar (açık bir seçim listesi varsa önce o kapanır)
  const ref = useRef<HTMLDivElement>(null)
  useEscapeKey(true, onDone, ref)

  const scope = bulkCategoryScope(selected, choices)
  const scopedCats = useMemo(
    () => categories.filter(c => c.scope === (scope ?? 'expense') && !c.isArchived),
    [categories, scope],
  )
  const decisions = (['expense', 'income', 'skip'] as const)
    .map(k => ({ k, n: decisionTargets(selected, choices, k).apply.length }))
    .filter(x => x.n > 0)

  async function createCategory(name: string): Promise<string> {
    const s = scope ?? 'expense'
    const suggestion = suggestCategoryIcon(name, s)
    const cat: Category = {
      id: crypto.randomUUID(), name, icon: suggestion.icon, color: suggestion.color, scope: s, isSystem: false,
      sortOrder: categories.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1,
    }
    await addCategory(cat)
    return cat.id
  }

  const none = selected.length === 0

  return (
    <div ref={ref} className="border-b border-border/60 bg-primary/5" role="region" aria-label="Toplu düzenleme" data-testid="bulk-edit-bar">
      <div className="pl-4 pr-4 sm:pl-6 sm:pr-6 py-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-sm font-semibold tabular-nums">{selected.length} satır seçili</span>
          {!none && <button type="button" onClick={onClear} className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">Seçimi temizle</button>}
          <span className="flex-1" />
          <Button size="sm" variant="outline" onClick={onDone} className="rounded-lg">Bitti</Button>
        </div>
        {none ? (
          <p className="text-xs text-muted-foreground">Değiştirmek istediğin satırlara dokunarak seç; bölüm başlığındaki kutu o bölümün tümünü seçer.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {decisions.map(({ k, n }) => (
              <button
                key={k} type="button" onClick={() => onDecide(k)}
                className="rounded-full border border-border bg-card px-3 py-1 text-xs font-medium hover:bg-muted"
              >
                {BULK_DECISION_LABEL[k]}{n < selected.length && <span className="text-muted-foreground tabular-nums"> · {n}</span>}
              </button>
            ))}
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <div className={cn('min-w-0 sm:w-56', !scope && 'col-span-2 sm:w-auto')} key={`c${round}`}>
              {scope ? (
                <CategoryCascadeSelect
                  categories={scopedCats}
                  value=""
                  placeholder={scope === 'income' ? 'Gelir kategorisi seç' : 'Kategori seç'}
                  onChange={id => { if (id) { onCategory(id, scope); setRound(r => r + 1) } }}
                  onCreate={createCategory}
                />
              ) : (
                <span className="text-xs text-muted-foreground">Kategori için önce “Gider olarak gir” ya da “Gelir olarak gir” de</span>
              )}
            </div>
            {scope && (
              <div className="min-w-0 sm:w-56" key={`p${round}`}>
                <PersonSelect
                  people={recipients}
                  value={undefined}
                  placeholder="Alıcı seç"
                  onChange={id => { onRecipient(id ? { id } : null); setRound(r => r + 1) }}
                  // null: seçici ayrıca onChange çağırmaz (geçici kimlik yeni alıcının üstüne yazılmasın); kapanış yeniden mount ile
                  onCreate={async name => { onRecipient({ name }); setRound(r => r + 1); return null }}
                  createAlongsideResults
                />
              </div>
            )}
            </div>
          </div>
        )}
        {message && <p className="text-xs text-muted-foreground" role="status">{message}</p>}
      </div>
    </div>
  )
}
