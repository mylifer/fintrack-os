import type { ActivityLogEntry, TxHistorySource } from '@/types'
import { actionOf } from './history'

/* ────────────────────────────────────────────────────────────────────────
   İşlem kaydı (activity log) — SAF satır üretimi

   İşlem geçmişinin (history.ts) tüm tablolara genişletilmiş hâli; fark,
   değerlerin GERİ ALINABİLECEK kadar tam tutulması. history.ts değeri 500
   karakterde kırpar (yalnız gösterim içindir); burada sınır çok daha geniş ve
   kırpma olursa satır `partial` işaretlenir → arayüz onu geri almaz.

   Bu modül Dexie/Supabase/React'ten bağımsızdır; engine'in yerel yazma
   primitive'leri Dexie işleminin İÇİNDE çağırır (bkz. engine.ts recordActivity).
──────────────────────────────────────────────────────────────────────── */

/** Kaydı TUTULMAYAN tablolar: kaydın kendisi (sonsuz döngü), işlem geçmişi
 *  (kendisi zaten bir kayıt) ve çalışma alanları (bölümleme ekseni — geri
 *  alınması diğer tüm tabloları etkiler). */
export const UNLOGGED_TABLES: ReadonlySet<string> = new Set(['activity_log', 'transaction_history', 'workspaces'])

/** Karşılaştırmaya ve kayda GİRMEYEN alanlar. `updatedAt` her yazmada değişir;
 *  `user_id` çalışma zamanı alanıdır. */
const IGNORED = new Set(['updatedAt', 'user_id'])

/** Store'ların hesapladığı, buluta gitmeyen türetilmiş alanlar (engine.ts
 *  COMPUTED ile aynı liste) — geri almada yazılmamalı. Tabloya göre: ör.
 *  `status` bütçede türetilmiş ama ödeme kaydında gerçek bir alan. */
const COMPUTED: Record<string, ReadonlySet<string>> = {
  accounts: new Set(['balance']),
  budgets:  new Set(['spent', 'carryover', 'limit', 'remaining', 'percentUsed', 'status', 'category']),
  debts:    new Set(['remainingAmount', 'progressPercent']),
}

/** Tek bir değerin JSON gösteriminin azami uzunluğu. Fiş görseli gibi dev
 *  değerler kaydı şişirmesin diye kırpılır; kırpılan satır geri alınamaz. */
export const MAX_ACTIVITY_VALUE_CHARS = 20_000

const isBlank = (v: unknown): boolean => v === undefined || v === null

function canonical(v: unknown): string {
  if (isBlank(v)) return 'null'
  try {
    return JSON.stringify(v) ?? 'null'
  } catch {
    return String(v)
  }
}

/** JSON-güvenli değer; sınırı aşarsa kırpılmış metin ve `cut: true`. */
function fullValue(v: unknown): { value: unknown; cut: boolean } {
  if (isBlank(v)) return { value: null, cut: false }
  const text = canonical(v)
  if (text.length <= MAX_ACTIVITY_VALUE_CHARS) {
    try {
      return { value: JSON.parse(text) as unknown, cut: false }
    } catch {
      return { value: text, cut: false }
    }
  }
  return { value: `${(typeof v === 'string' ? v : text).slice(0, 200)}…`, cut: true }
}

/** Değişen alanlar `{ alan: [eski, yeni] }` — tam değerlerle. */
export function diffFull(
  table: string,
  prev: Record<string, unknown> | undefined | null,
  next: Record<string, unknown> | undefined | null,
): { changes: Record<string, [unknown, unknown]>; partial: boolean } {
  const computed = COMPUTED[table]
  const a = prev ?? {}
  const b = next ?? {}
  const changes: Record<string, [unknown, unknown]> = {}
  let partial = false
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (IGNORED.has(key) || computed?.has(key)) continue
    if (canonical(a[key]) === canonical(b[key])) continue
    const before = fullValue(a[key])
    const after = fullValue(b[key])
    if (before.cut || after.cut) partial = true
    changes[key] = [before.value, after.value]
  }
  return { changes, partial }
}

/** Kaydın okunur adı: ad → açıklama → başlık → varlık. */
export function labelOf(row: Record<string, unknown> | undefined | null): string | null {
  if (!row) return null
  for (const key of ['name', 'description', 'title', 'pattern', 'asset']) {
    const v = row[key]
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 120)
  }
  return null
}

export interface ActivityMeta {
  source?: TxHistorySource
  undoOf?: string | null
  device?: string | null
}

/** Bir yazmadan kayıt satırı üretir. Diff BOŞSA null (gürültü yazılmaz) —
 *  'create' hariç. */
export function activityRowFor(
  table: string,
  entityId: string,
  prev: Record<string, unknown> | undefined | null,
  next: Record<string, unknown> | undefined | null,
  meta: ActivityMeta | undefined,
  at: string,
  newId: string,
  batchId: string,
): ActivityLogEntry | null {
  if (UNLOGGED_TABLES.has(table)) return null
  const action = actionOf(prev, next)
  const { changes, partial } = diffFull(table, prev, next)
  if (action !== 'create' && Object.keys(changes).length === 0) return null
  return {
    id:           newId,
    at,
    entity:       table,
    entityId,
    label:        labelOf(next) ?? labelOf(prev),
    action,
    source:       meta?.source ?? 'app',
    changes,
    batchId,
    rowUpdatedAt: (next?.updatedAt as string | undefined) ?? null,
    partial:      partial || null,
    undoOf:       meta?.undoOf ?? null,
    device:       meta?.device ?? null,
    createdAt:    at,
    updatedAt:    at,
    workspaceId:  (next?.workspaceId ?? prev?.workspaceId ?? null) as string | null,
    deleted_at:   null,
  }
}
