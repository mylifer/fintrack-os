import type { DraftTx, PlanRow } from './classify'
import { selectedOption, type RowChoices } from './commit'

/* ── Ekstre önizlemesinde toplu düzenleme (kullanıcı talebi, 9 Ara 2026) ──
   Birden çok satır seçilip karar, kategori ya da alıcı tek seferde verilir.
   Her alan yalnız uyan satırlara yazılır; uymayanlar atlanır ve sayısı
   söylenir (ör. "Girme" denmiş satıra kategori yazılmaz). Satır penceresindeki
   kurallarla aynı: kategori ve alıcı yalnız düzenlenebilir, transfer olmayan
   ve tek kayıt oluşturan kararda değişir; kategori kaydın türüne uymalı. */

/** Seçili kararın tek "oluştur" taslağı (yoksa undefined) */
export function selectedDraft(row: PlanRow, choices: Readonly<RowChoices>): DraftTx | undefined {
  const i = selectedOption(row, choices)
  const creates = i === null ? [] : row.options[i]?.actions.filter(a => a.type === 'create') ?? []
  return creates.length === 1 && creates[0].type === 'create' ? creates[0].draft : undefined
}

function editableDraft(row: PlanRow, choices: Readonly<RowChoices>): DraftTx | undefined {
  const d = selectedDraft(row, choices)
  return d && d.editable && d.type !== 'transfer' ? d : undefined
}

export interface BulkSplit { apply: PlanRow[]; skip: PlanRow[] }

/** Kategori yazılabilecek satırlar: kaydı bu türde (gider/gelir) olanlar */
export function categoryTargets(rows: readonly PlanRow[], choices: Readonly<RowChoices>, scope: 'expense' | 'income'): BulkSplit {
  const apply: PlanRow[] = [], skip: PlanRow[] = []
  for (const r of rows) (editableDraft(r, choices)?.type === scope ? apply : skip).push(r)
  return { apply, skip }
}

/** Alıcı yazılabilecek satırlar */
export function recipientTargets(rows: readonly PlanRow[], choices: Readonly<RowChoices>): BulkSplit {
  const apply: PlanRow[] = [], skip: PlanRow[] = []
  for (const r of rows) (editableDraft(r, choices) ? apply : skip).push(r)
  return { apply, skip }
}

/** Seçili satırların kategori türü: çoğunluk (eşitlikte gider); hiç uygun yoksa null */
export function bulkCategoryScope(rows: readonly PlanRow[], choices: Readonly<RowChoices>): 'expense' | 'income' | null {
  let e = 0, i = 0
  for (const r of rows) {
    const t = editableDraft(r, choices)?.type
    if (t === 'expense') e++
    else if (t === 'income') i++
  }
  if (!e && !i) return null
  return i > e ? 'income' : 'expense'
}

export type BulkDecision = 'expense' | 'income' | 'skip'

export const BULK_DECISION_LABEL: Record<BulkDecision, string> = {
  expense: 'Gider olarak gir',
  income:  'Gelir olarak gir',
  skip:    'Girme',
}

function optionType(o: PlanRow['options'][number]): DraftTx['type'] | null {
  const creates = o.actions.filter(a => a.type === 'create')
  return creates.length && creates[0].type === 'create' ? creates[0].draft.type : null
}

/** Toplu kararın her satırda seçeceği seçenek. Satır penceresindeki tür
 *  sekmesiyle aynı kural: seçili karar zaten o türdeyse o kalır, değilse
 *  önerilen (o türdeyse) ya da o türdeki ilk seçenek. "Girme" yalnız "skip"
 *  seçeneği olan satırda. Uymayan satır atlanır. */
export function decisionTargets(
  rows: readonly PlanRow[], choices: Readonly<RowChoices>, kind: BulkDecision,
): { apply: { row: PlanRow; index: number }[]; skip: PlanRow[] } {
  const apply: { row: PlanRow; index: number }[] = [], skip: PlanRow[] = []
  for (const r of rows) {
    let index = -1
    if (kind === 'skip') index = r.options.findIndex(o => o.key === 'skip')
    else {
      const cur = selectedOption(r, choices)
      if (cur !== null && optionType(r.options[cur]) === kind) index = cur
      else if (r.recommended !== null && optionType(r.options[r.recommended]) === kind) index = r.recommended
      else index = r.options.findIndex(o => optionType(o) === kind)
    }
    if (index < 0) skip.push(r)
    else apply.push({ row: r, index })
  }
  return { apply, skip }
}
