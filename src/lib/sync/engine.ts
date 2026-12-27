'use client'

import type { EntityTable } from 'dexie'
import { db } from '@/lib/db'
import { supabase } from '@/lib/supabase'
import { getUserId, clearBrowserStorage } from '@/lib/auth'
import { isLive } from './tombstone'
import { sanitizeIdRefs } from './sanitize'
import { useSyncStatusStore } from '@/store/sync-status.store'
import type { OutboxEntry, TxHistorySource } from '@/types'
import { historyRowFor, deviceLabel } from './history'
import { activityRowFor } from './activity'
import {
  getActiveWorkspaceId, getMemberWorkspaceIds, setMemberWorkspaceIds, rowInActiveWorkspace,
  ALL_WORKSPACES, isAllWorkspaces,
  getReadOnlyWorkspaceIds, setReadOnlyWorkspaceIds,
} from '@/lib/workspace-context'
import { blockedWorkspace, ReadOnlyWorkspaceError, ALL_WORKSPACES_READ_ONLY_MESSAGE } from '@/lib/workspace-permissions'

/* ────────────────────────────────────────────────────────────────────────
   Sync Engine — P0 remediation for offline data-loss (C1 / C2 / C6)

   Replaces the old "write Dexie + fire-and-forget Supabase" + "clear() then
   bulkAdd() from cloud" model, which lost any write that never reached the
   cloud and truncated local data at the 1,000-row PostgREST cap.

   • C1 (Durable outbox): every local mutation writes the entity table AND the
     `_outbox` in ONE IndexedDB transaction. A background flusher pushes the
     outbox to Supabase with retry/backoff and deletes an entry only on ACK.
   • C2 (Reconciling pull): load() no longer clears Dexie. Cloud rows upsert
     into Dexie, but rows with a pending outbox entry are never overwritten,
     and cloud-side deletions only apply after a COMPLETE fetch.
   • C6 (Pagination): reads page through `.range()` past the 1,000-row cap; a
     partial/failed fetch never triggers the destructive merge.

   Mutations are modelled as idempotent UPSERTS of the current row snapshot
   (soft-deletes included — they are just rows carrying `deleted_at`). This
   makes the outbox order-independent per entity and safe to replay.
──────────────────────────────────────────────────────────────────────── */

export type SyncTable =
  | 'accounts'
  | 'transactions'
  | 'categories'
  | 'budgets'
  | 'debts'
  | 'investment_transactions'
  | 'people'
  | 'recurring_transactions'
  | 'workspaces'
  | 'payment_plans'
  | 'payment_occurrences'
  | 'savings_goals'
  | 'trips'
  | 'transaction_rules'
  | 'transaction_history'
  | 'activity_log'

// Minimal row shape every synced table shares. `workspaces` itself has no
// workspaceId (it IS the partition axis for the other 8 tables).
type Row = { id: string; deleted_at?: string | null; workspaceId?: string | null }

// Outbox row + the owner uid we tag at ENQUEUE time. `ownerId` is metadata ON
// the outbox entry (NOT inside the snapshot payload) recording which user's
// session created the mutation, so a pending write is only ever replayed into
// the account that produced it (shared-device cross-tenant leak fix). It is not
// indexed, so it needs no Dexie schema/version bump — Dexie persists the whole
// object regardless of which keys are indexed.
// `seq` sürüm damgasıdır: flush, push ettiği SÜRÜM hâlâ kuyruktaysa girdiyi
// siler (bkz. flushOutbox). `updatedAt` bu iş için yetmez — aynı milisaniyede
// yapılan iki yazma aynı damgayı alır ve taze düzenleme yanlışlıkla silinir.
// ownerId ile aynı desen: indekslenmez, Dexie nesnenin tamamını sakladığı için
// şema/sürüm yükseltmesi GEREKMEZ. Oturum önekiyle birleştirilir ki sayaç
// sayfa yenilemesiyle sıfırlandığında eski bir girdinin damgasıyla çakışmasın.
type OutboxRow = OutboxEntry & { ownerId?: string | null; seq?: string }

const OUTBOX_SESSION = typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : String(Math.random()).slice(2)
let outboxSeq = 0
const nextSeq = (): string => `${OUTBOX_SESSION}:${++outboxSeq}`

// Supabase table name → Dexie table.
const DEXIE: Record<SyncTable, EntityTable<Row, 'id'>> = {
  accounts:                db.accounts as unknown as EntityTable<Row, 'id'>,
  transactions:            db.transactions as unknown as EntityTable<Row, 'id'>,
  categories:              db.categories as unknown as EntityTable<Row, 'id'>,
  budgets:                 db.budgets as unknown as EntityTable<Row, 'id'>,
  debts:                   db.debts as unknown as EntityTable<Row, 'id'>,
  investment_transactions: db.investmentTransactions as unknown as EntityTable<Row, 'id'>,
  people:                  db.people as unknown as EntityTable<Row, 'id'>,
  recurring_transactions:  db.recurringTransactions as unknown as EntityTable<Row, 'id'>,
  workspaces:              db.workspaces as unknown as EntityTable<Row, 'id'>,
  payment_plans:           db.paymentPlans as unknown as EntityTable<Row, 'id'>,
  payment_occurrences:     db.paymentOccurrences as unknown as EntityTable<Row, 'id'>,
  savings_goals:           db.savingsGoals as unknown as EntityTable<Row, 'id'>,
  trips:                   db.trips as unknown as EntityTable<Row, 'id'>,
  transaction_rules:       db.transactionRules as unknown as EntityTable<Row, 'id'>,
  transaction_history:     db.transactionHistory as unknown as EntityTable<Row, 'id'>,
  activity_log:            db.activityLog as unknown as EntityTable<Row, 'id'>,
}

export function isSyncTable(name: string): name is SyncTable {
  return Object.prototype.hasOwnProperty.call(DEXIE, name)
}

/** Yerel (Dexie) satır — realtime yankı tespiti için. */
export async function localRowOf(table: SyncTable, id: string): Promise<(Row & { updatedAt?: string }) | undefined> {
  return DEXIE[table].get(id) as Promise<(Row & { updatedAt?: string }) | undefined>
}

// Runtime-computed fields that are NOT Supabase columns and must be stripped
// before a row is pushed. `user_id` is stripped everywhere and re-attached at
// flush time from the current session.
const COMPUTED: Partial<Record<SyncTable, string[]>> = {
  accounts: ['balance'],
  budgets:  ['spent', 'carryover', 'limit', 'remaining', 'percentUsed', 'status', 'category'],
  debts:    ['remainingAmount', 'progressPercent'],
}

function toSnapshot(table: SyncTable, row: Record<string, unknown>): Record<string, unknown> {
  const strip = COMPUTED[table] ?? []
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    // synced_at (0037) sunucu damgasıdır; istemci göndermez (migration'dan
    // önceki bir bulutta sütun yoktur ve gönderilmesi push'u kırardı).
    if (k === 'user_id' || k === 'synced_at' || strip.includes(k)) continue
    out[k] = v === undefined ? null : v   // undefined → null so cleared fields propagate
  }
  // deleted_at is ALWAYS explicit in the payload: an entity object that simply
  // lacks the key (every fresh create) must push null, so re-creating a row
  // under a previously tombstoned id resurrects it in the cloud instead of the
  // upsert silently leaving the old tombstone in place.
  if (!('deleted_at' in out)) out.deleted_at = null
  return out
}

function now(): string {
  return new Date().toISOString()
}

// Yeni oluşturulan her varlık, hangi çalışma alanı aktifse ona damgalanır —
// AMA çağıran zaten açıkça bir workspaceId verdiyse (çalışma alanları arası
// transferin karşı bacağı gibi — bkz. transactions.store.ts
// addCrossWorkspaceTransfer) buna dokunulmaz. `workspaces` tablosu bunun
// İSTİSNASIdır — o, diğerlerinin bölümleme eksenidir, kendi başına bir
// workspaceId taşımaz. Tek çağrı noktası: bu modüldeki 3 yaratma primitive'i
// (localUpsert/localBulkUpsert/localBatch) — store'ların büyük çoğunluğu
// workspaceId'yi kendisi set etmek ZORUNDA değildir.
function stampWorkspace<T extends { id: string }>(table: SyncTable, entity: T): T {
  if (table === 'workspaces') return entity
  const withId = entity as T & { workspaceId?: string | null }
  return { ...entity, workspaceId: withId.workspaceId ?? getActiveWorkspaceId() }
}

// Her yerel yazma satırın `updatedAt`'ini o anın ISO damgasıyla işaretler — tüm
// tablolarda. Sunucudaki keep_newer_row tetikleyicisi (0016) daha ESKİ damgalı
// bir yazmanın daha yeni satırı ezmesini engeller: iki cihaz aynı kaydı
// düzenlediğinde sonra VARAN değil sonra YAPILAN düzenleme kazanır (denetim #3).
// Realtime yankı tespiti de bu damgaya bakar (bkz. sync/realtime.ts).
function stampTime<T extends object>(row: T, ts: string): T {
  return { ...row, updatedAt: ts }
}

// Saat kayması: damga, satırın bilinen son damgasından ESKİ olamaz. Saati ileri
// bir cihaz (başka tarayıcı/telefon) satırı en son yazdıysa, bu cihazın "şimdi"si
// geride kalır ve keep_newer_row yazmayı SESSİZCE yok sayardı (hata dönmez,
// düzenleme bir sonraki çekişte geri gelir). O durumda son damga + 1 ms.
// iOS ile aynı kural (AppModel.stamp(after:now:)).
export function stampAfter(prev: unknown, ts: string): string {
  if (typeof prev !== 'string' || prev < ts) return ts
  const ms = Date.parse(prev)
  return Number.isFinite(ms) ? new Date(ms + 1).toISOString() : ts
}

// Dexie's update() DELETES keys whose value is undefined, so a "clear this
// field" patch would vanish before we snapshot it and never reach the cloud
// (the classic field-resurrection bug). Normalise undefined → null so the
// cleared value is stored locally AND pushed.
function nullifyPatch(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) out[k] = v === undefined ? null : v
  return out
}

/* ── Salt okuma kilidi (0028) ─────────────────────────────────────────────
   TEK MERKEZ: aşağıdaki yerel yazma primitive'lerinin (localUpsert,
   localBulkUpsert, localPatch, localPatchMany, localBatch; softDelete* bunların
   üzerinden) her biri, dokunduğu satırın alanı salt okuma ise yazmayı Dexie
   transaction'ı İÇİNDE reddeder: transaction geri alınır, ne yerel tablo ne
   outbox değişir — sunucunun zaten reddedeceği yazma kuyruğa hiç girmez.
   Kontrol edilen alanlar: yeni satırın alanı, satırın ÖNCEKİ alanı ve yamada
   "workspaceId" varsa hedef alan (salt okuma alanından/alanına taşıma da
   yazmadır). `workspaces` tablosu muaf: alan satırını zaten yalnız sahibi
   düzenler (0021), üye için kural sunucuda.
   Kullanıcı bildirimi burada verilir; çağıran store hatayı yakalamasa da
   bildirim görünür, hata kaydına (error_logs) düşmez. Asıl kilit sunucuda
   (0028 RESTRICTIVE politikaları) — bu katman yalnız kullanıcı deneyimi ve
   outbox hijyeni içindir.

   SESSİZ ATLAMA YOK: burada her ret bildirilir — açılıştaki yükleme sırasında
   da. Kendiliğinden bakım yazmaları (simge/renk göçü, ad anlık görüntüsü,
   varsayılan kategoriler, kategori yeniden yapılandırma, defter onarımı) salt
   okuma alanında buraya HİÇ gelmez: kendi kapılarında
   (workspace-context maintenanceWritesAllowed) atlanırlar. */
function assertWritable(table: SyncTable, touched: Array<string | null | undefined>): boolean {
  if (table === 'workspaces') return true
  // "Tüm alanlar" birleşik görünümü salt okunurdur: hiçbir veri yazılmaz
  // (yeni satır gerçek bir alana damgalanamaz; birleştirilmiş kategori/transfer
  // satırları da yalnız bellekte vardır). Bkz. workspace-context ALL_WORKSPACES.
  if (isAllWorkspaces()) {
    const err = new ReadOnlyWorkspaceError(ALL_WORKSPACES, ALL_WORKSPACES_READ_ONLY_MESSAGE)
    useSyncStatusStore.getState().notify(err.message)
    throw err
  }
  const blocked = blockedWorkspace(touched, getReadOnlyWorkspaceIds())
  if (blocked === null) return true
  const err = new ReadOnlyWorkspaceError(blocked)
  useSyncStatusStore.getState().notify(err.message)
  throw err
}

type WsRow = { workspaceId?: string | null } | undefined
const wsOf = (r: unknown): string | null | undefined => (r as WsRow)?.workspaceId
const patchWs = (patch: Record<string, unknown>): string | null | undefined =>
  'workspaceId' in patch ? (patch.workspaceId as string | null | undefined) : undefined

/* ── Enqueue (must run inside an active Dexie rw transaction) ───────────── */

// Resolve the current session uid to tag onto an outbox entry. MUST be called
// BEFORE opening the Dexie transaction (getUserId hits supabase.auth, and
// awaiting a non-Dexie promise inside a Dexie tx would leak the transaction
// zone — same reason localBatch avoids nested async-helper awaits).
async function currentOwnerId(): Promise<string | null> {
  return (await getUserId()) ?? null
}

async function putOutbox(table: SyncTable, row: { id: string }, ownerId: string | null): Promise<void> {
  const id = `${table}:${row.id}`
  const existing = await db._outbox.get(id)
  const ts = now()
  const entry: OutboxRow = {
    id,
    table,
    entityId: row.id,
    ownerId,                                       // owner tagged at enqueue time (cross-tenant guard)
    snapshot: toSnapshot(table, row as Record<string, unknown>),
    attempts: 0,                                   // fresh payload → fresh attempts
    lastError: null,
    enqueuedAt: existing?.enqueuedAt ?? ts,        // preserve first-seen order
    updatedAt: ts,
    seq: nextSeq(),                                // sürüm damgası (ACK kapısı)
  }
  await db._outbox.put(entry)
}

/* ── İşlem değişiklik geçmişi (audit log) ─────────────────────────────────
   TEK MERKEZ: aşağıdaki 5 primitive'in her biri, YALNIZ `transactions`
   tablosuna yazarken, kendi Dexie işleminin İÇİNDE bir geçmiş satırı üretip
   `transactionHistory` tablosuna ve outbox'a koyar. Böylece hiçbir yazma yolu
   (form, ekstre içe aktarma, iade, toplu düzenleme, tekrarlayan üretim, onay,
   geri alma) geçmişi atlayamaz — ve bir yazma salt okuma kilidiyle (0028)
   reddedilirse geçmiş satırı da yazılmaz (işlem geri alınır).

   Diff mantığı SAF ve ayrı bir modülde: ./history.ts.

   Üç kural:
   • Geçmiş tablosunun KENDİSİ için geçmiş yazılmaz (sonsuz döngü koruması) —
     erken dönüş `table !== 'transactions'`.
   • Geçmiş yazımı ana yazmayı ASLA bozmaz: her şey try/catch içinde, hata
     sessizce (console.error) atlanır — kullanıcının işlemi kaybolmasın.
   • İşlemin İÇİNDE yalnız Dexie çağrısı yapılır; `getUserId()` gibi Dexie dışı
     bir await zone'u sızdırır — `ownerId` zaten işlemden ÖNCE alınıyor.
──────────────────────────────────────────────────────────────────────── */

/** Yazma meta bilgisi — çağıran store/bileşen semantik kaynağı bilir ve
 *  primitive'lere isteğe bağlı son parametre olarak geçirir. */
export interface WriteMeta {
  source?: TxHistorySource
  /** Bu yazma bir geri almaysa, geri alınan toplu işlemin batchId'si
   *  (İşlem Kaydı onu "geri alındı" diye işaretler). */
  undoOf?: string
}

// Cihaz etiketi oturum boyunca sabittir — her yazmada yeniden türetilmez.
let deviceTag: string | null | undefined
function device(): string | null {
  if (deviceTag === undefined) deviceTag = deviceLabel() ?? null
  return deviceTag
}

function historyId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `h-${Date.now()}-${String(Math.random()).slice(2)}`
}

type AnyRow = Record<string, unknown> | undefined

/** MUST run inside the primitive's own Dexie rw transaction. */
async function recordHistory(
  table: SyncTable, txId: string, prev: AnyRow, next: AnyRow,
  meta: WriteMeta | undefined, at: string, ownerId: string | null,
): Promise<void> {
  if (table !== 'transactions') return
  try {
    const row = historyRowFor(txId, prev, next, {
      source:      meta?.source,
      device:      device(),
      workspaceId: (next?.workspaceId ?? prev?.workspaceId ?? null) as string | null,
    }, at, historyId())
    if (!row) return
    await db.transactionHistory.put(row)
    await putOutbox('transaction_history', row, ownerId)
  } catch (err) {
    // Geçmiş kaydı en iyi gayrettir: ana yazma hiçbir koşulda düşmez.
    console.error('[sync:history]', err)
  }
}

/* ── İşlem kaydı (activity log) ───────────────────────────────────────────
   recordHistory'nin tüm tablolara açılan kardeşi: her yazma, aynı Dexie
   işleminde `activityLog`a bir satır bırakır (Ayarlar → İşlem Kaydı). Aynı
   primitive çağrısında doğan satırlar ortak `batchId` taşır — toplu işlem
   (ekstre içe aktarma, hesap silme…) tek satırda görünür ve tek tıkla geri
   alınır. Aynı kurallar: kayıt ana yazmayı asla bozmaz, kaydın kendisi için
   kayıt yazılmaz (bkz. activity.ts UNLOGGED_TABLES). */
async function recordActivity(
  table: SyncTable, id: string, prev: AnyRow, next: AnyRow,
  meta: WriteMeta | undefined, at: string, ownerId: string | null, batchId: string,
): Promise<void> {
  try {
    const row = activityRowFor(table, id, prev, next, {
      source: meta?.source, undoOf: meta?.undoOf ?? null, device: device(),
    }, at, historyId(), batchId)
    if (!row) return
    await db.activityLog.put(row)
    await putOutbox('activity_log', row, ownerId)
  } catch (err) {
    console.error('[sync:activity]', err)
  }
}

/** Bir yazmanın iki kaydı birlikte: işlem geçmişi (yalnız işlemler) + işlem kaydı. */
async function recordAll(
  table: SyncTable, id: string, prev: AnyRow, next: AnyRow,
  meta: WriteMeta | undefined, at: string, ownerId: string | null, batchId: string,
): Promise<void> {
  await recordHistory(table, id, prev, next, meta, at, ownerId)
  await recordActivity(table, id, prev, next, meta, at, ownerId, batchId)
}

/* ── Local mutation primitives (entity + outbox, one transaction) ──────── */

/** Insert-or-replace a full entity locally and enqueue it for push. */
export async function localUpsert<T extends { id: string }>(table: SyncTable, entity: T, meta?: WriteMeta): Promise<void> {
  const t = DEXIE[table]
  const ts = now()
  const batch = historyId()   // İşlem Kaydı: bu çağrının satırları tek grup
  const ownerId = await currentOwnerId()   // capture before the tx (see currentOwnerId)
  await db.transaction('rw', t, db._outbox, db.transactionHistory, db.activityLog, async () => {
    const prev = await t.get(entity.id) as AnyRow
    const stamped = stampTime(stampWorkspace(table, entity), stampAfter(prev?.updatedAt, ts))
    if (!assertWritable(table, [wsOf(stamped), wsOf(prev)])) return
    await t.put(stamped)
    await putOutbox(table, stamped, ownerId)
    await recordAll(table, entity.id, prev, stamped as unknown as AnyRow, meta, ts, ownerId, batch)
  })
  kickSync()
}

/** Insert-or-replace many entities in one transaction (installments, defaults). */
export async function localBulkUpsert<T extends { id: string }>(table: SyncTable, entities: T[], meta?: WriteMeta): Promise<void> {
  if (entities.length === 0) return
  const t = DEXIE[table]
  const ts = now()
  const batch = historyId()   // İşlem Kaydı: bu çağrının satırları tek grup
  const ownerId = await currentOwnerId()
  await db.transaction('rw', t, db._outbox, db.transactionHistory, db.activityLog, async () => {
    const stamped = []
    const prevs: AnyRow[] = []                    // satır başına bir geçmiş satırı için
    for (const e of entities) {
      const prev = await t.get(e.id) as AnyRow
      const row = stampTime(stampWorkspace(table, e), stampAfter(prev?.updatedAt, ts))
      if (!assertWritable(table, [wsOf(row), wsOf(prev)])) return
      stamped.push(row)
      prevs.push(prev)
    }
    await t.bulkPut(stamped)
    for (const e of stamped) await putOutbox(table, e, ownerId)
    for (let i = 0; i < stamped.length; i++) {
      await recordAll(table, stamped[i].id, prevs[i], stamped[i] as unknown as AnyRow, meta, ts, ownerId, batch)
    }
  })
  kickSync()
}

/** Apply a partial patch, then enqueue the resulting FULL row snapshot. */
export async function localPatch(table: SyncTable, id: string, patch: Record<string, unknown>, meta?: WriteMeta): Promise<void> {
  const t = DEXIE[table]
  const norm = nullifyPatch(patch)
  const ts = now()
  const batch = historyId()   // İşlem Kaydı: bu çağrının satırları tek grup
  const ownerId = await currentOwnerId()
  await db.transaction('rw', t, db._outbox, db.transactionHistory, db.activityLog, async () => {
    const prev = await t.get(id) as AnyRow
    if (!assertWritable(table, [wsOf(prev), patchWs(norm)])) return
    await t.update(id, stampTime(norm, stampAfter(prev?.updatedAt, ts)))
    const full = await t.get(id)
    if (full) await putOutbox(table, full, ownerId)
    if (full) await recordAll(table, id, prev, full as unknown as AnyRow, meta, ts, ownerId, batch)
  })
  kickSync()
}

/** Patch many rows (cascade soft-deletes), enqueuing each resulting snapshot. */
export async function localPatchMany(table: SyncTable, ids: string[], patch: Record<string, unknown>, meta?: WriteMeta): Promise<void> {
  if (ids.length === 0) return
  const t = DEXIE[table]
  const norm = nullifyPatch(patch)
  const ts = now()
  const batch = historyId()   // İşlem Kaydı: bu çağrının satırları tek grup
  const ownerId = await currentOwnerId()
  await db.transaction('rw', t, db._outbox, db.transactionHistory, db.activityLog, async () => {
    // Satır başına damga (her satırın son damgası farklı olabilir)
    const before = await t.where('id').anyOf(ids).toArray() as Array<{ id: string; updatedAt?: unknown }>
    if (before.length && !assertWritable(table, [...before.map(wsOf), patchWs(norm)])) return
    const prevById = new Map(before.map(r => [r.id, r as unknown as AnyRow]))
    for (const r of before) await t.update(r.id, stampTime(norm, stampAfter(r.updatedAt, ts)))
    const rows = await t.where('id').anyOf(ids).toArray()
    for (const r of rows) await putOutbox(table, r, ownerId)
    // Satır başına bir geçmiş satırı
    for (const r of rows) {
      await recordAll(table, r.id, prevById.get(r.id), r as unknown as AnyRow, meta, ts, ownerId, batch)
    }
  })
  kickSync()
}

/** Soft delete (tombstone) — durable via the outbox, syncs as an UPDATE. */
export async function softDelete(table: SyncTable, id: string, meta?: WriteMeta): Promise<void> {
  await localPatch(table, id, { deleted_at: now() }, meta)
}

export async function softDeleteMany(table: SyncTable, ids: string[], meta?: WriteMeta): Promise<void> {
  await localPatchMany(table, ids, { deleted_at: now() }, meta)
}

/* ── Atomic multi-table batch (C5) ─────────────────────────────────────────
   Cross-table operations (e.g. deleting an account and its transactions) must
   not half-commit: a crash between two separate writes leaves orphaned rows.
   localBatch applies every op — entity writes AND their outbox entries — inside
   ONE IndexedDB transaction spanning all involved tables, so it is all-or-
   nothing locally; the durable outbox then carries the whole set to the cloud.
   Uses only raw Dexie ops (same proven pattern as localPatchMany) — no nested
   async-helper awaits, which would risk leaking the transaction zone. */
export type BatchOp =
  | { kind: 'upsert'; table: SyncTable; entity: { id: string } }
  | { kind: 'patch'; table: SyncTable; id: string; patch: Record<string, unknown> }
  | { kind: 'patchMany'; table: SyncTable; ids: string[]; patch: Record<string, unknown> }

export async function localBatch(ops: BatchOp[], meta?: WriteMeta): Promise<void> {
  if (ops.length === 0) return
  // Dexie needs every table named up front; de-dupe the involved tables.
  // transactionHistory HER ZAMAN listeye girer (basit tutulur; yalnız
  // `transactions`a dokunan bir toplu işlemde yazılır — bkz. recordHistory).
  const involved = new Set<EntityTable<Row, 'id'>>([
    db._outbox as unknown as EntityTable<Row, 'id'>,
    db.transactionHistory as unknown as EntityTable<Row, 'id'>,
    db.activityLog as unknown as EntityTable<Row, 'id'>,
  ])
  for (const op of ops) involved.add(DEXIE[op.table])

  const ownerId = await currentOwnerId()   // capture before the tx (see currentOwnerId)
  const ts = now()
  const batch = historyId()   // İşlem Kaydı: bu çağrının satırları tek grup
  await db.transaction('rw', [...involved], async () => {
    // Salt okuma kilidi (0028) HİÇBİR yazmadan önce, tüm işlemler için: tek
    // bir işlem bile salt okuma alanına dokunuyorsa toplu işlemin tamamı
    // reddedilir (ör. alanlar arası transferin karşı bacağı). Küme boşsa —
    // paylaşımsız kullanıcıların tamamı — ek okuma yapılmaz.
    if (getReadOnlyWorkspaceIds().length > 0) {
      for (const op of ops) {
        const t = DEXIE[op.table]
        let ok = true
        if (op.kind === 'upsert') {
          ok = assertWritable(op.table, [wsOf(stampWorkspace(op.table, op.entity)), wsOf(await t.get(op.entity.id))])
        } else if (op.kind === 'patch') {
          ok = assertWritable(op.table, [wsOf(await t.get(op.id)), patchWs(op.patch)])
        } else if (op.ids.length) {
          const before = await t.where('id').anyOf(op.ids).toArray()
          ok = assertWritable(op.table, [...before.map(wsOf), patchWs(op.patch)])
        }
        if (!ok) return
      }
    }
    for (const op of ops) {
      const t = DEXIE[op.table]
      if (op.kind === 'upsert') {
        const prev = await t.get(op.entity.id) as AnyRow
        const stamped = stampTime(stampWorkspace(op.table, op.entity), stampAfter(prev?.updatedAt, ts))
        await t.put(stamped)
        await putOutbox(op.table, stamped, ownerId)
        await recordAll(op.table, op.entity.id, prev, stamped as unknown as AnyRow, meta, ts, ownerId, batch)
      } else if (op.kind === 'patch') {
        const prev = await t.get(op.id) as AnyRow
        await t.update(op.id, stampTime(nullifyPatch(op.patch), stampAfter(prev?.updatedAt, ts)))
        const full = await t.get(op.id)
        if (full) await putOutbox(op.table, full, ownerId)
        if (full) await recordAll(op.table, op.id, prev, full as unknown as AnyRow, meta, ts, ownerId, batch)
      } else {
        if (op.ids.length === 0) continue
        const norm = nullifyPatch(op.patch)
        const before = await t.where('id').anyOf(op.ids).toArray() as Array<{ id: string; updatedAt?: unknown }>
        const prevById = new Map(before.map(r => [r.id, r as unknown as AnyRow]))
        for (const r of before) await t.update(r.id, stampTime(norm, stampAfter(r.updatedAt, ts)))
        const rows = await t.where('id').anyOf(op.ids).toArray()
        for (const r of rows) await putOutbox(op.table, r, ownerId)
        // Satır başına bir geçmiş satırı
        for (const r of rows) {
          await recordAll(op.table, r.id, prevById.get(r.id), r as unknown as AnyRow, meta, ts, ownerId, batch)
        }
      }
    }
  })
  kickSync()
}

/* ── Background flusher (C1) ────────────────────────────────────────────── */

export const MAX_SYNC_ATTEMPTS = 12 // ~ back-to-back retries before an entry is dead-lettered (repair.ts de kullanır)
const MAX_ATTEMPTS = MAX_SYNC_ATTEMPTS
let flushing = false
let rerun = false
let kickTimer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let failStreak = 0

// "updatedAt" sütunu henüz olmayan tablolar (0016 öncesi) — bkz. flushOutbox.
const tablesWithoutUpdatedAt = new Set<string>()

function isMissingUpdatedAtColumn(error: { code?: string; message: string }): boolean {
  return error.code === 'PGRST204' && error.message.includes('updatedAt')
}

// Bulutta henüz HİÇ olmayan tablolar (migration'ı uygulanmamış yeni tablo, ör.
// transaction_rules / 0025). Kod migration'dan önce yayına girerse yazma
// "tablo yok" alır: bu bir veri hatası değil, sunucu eksiği. Girdi deneme
// sayacı ARTMADAN kuyrukta kalır (dead-letter'a düşüp senkron uyarısı
// çıkarmaz, diğer tabloların akışını da durdurmaz); tablo bu oturum için
// işaretlenir ve sonraki açılışta yeniden denenir. Veri yerelde çalışmaya
// devam eder. PGRST205 = PostgREST şema önbelleğinde tablo yok; 42P01 =
// Postgres "relation does not exist".
const tablesMissingInCloud = new Set<string>()

/** Ağ kesintisi / sunucu hatası: kaydın kendisinde sorun yok, deneme bütçesinden
 *  düşülmez. Eskiden internetsiz ~7 dakika tüm kuyruğu dead-letter'a atıyor ve
 *  bağlantı gelince eşitleme kendiliğinden sürmüyordu. */
export function isTransientError(error: { code?: string; message?: string }, status?: number): boolean {
  if (status !== undefined && (status === 0 || status >= 500 || status === 408 || status === 429)) return true
  if (error.code) return false // PostgREST/Postgres kodu: gerçek (kalıcı olabilir) hata
  return /fetch|network|load failed|timeout|timed out|abort|offline|ECONN|ENOTFOUND/i.test(error.message ?? '')
}

function isMissingTable(error: { code?: string; message: string }): boolean {
  return error.code === 'PGRST205' || error.code === '42P01'
}

/** Son ACK zamanı (`table:id` → ms). Çekiş sürerken push'u biten satır, o
 *  çekişin bulut kümesinde yoktur ama kuyruktan da çıkmıştır; reconcilingPull
 *  bunu "bulutta yok" sanıp yanlış uyarı vermesin diye tutulur. */
const ackedAt = new Map<string, number>()

/* ── Sunucunun sessizce reddettiği yazma (veri denetimi #1) ───────────────
   keep_newer_row (0016) eski damgalı bir yazmayı HATA VERMEDEN reddeder: satır
   buluttaki daha yeni sürümde kalır. Eskiden istemci bunu başarı sanıp girdiyi
   siliyordu; çekiş de bekleyen yazma yüzünden o satırı atlayıp imleci ileri
   taşıdığından bulut sürümü bir daha gelmiyordu. Cihaz eski veriyi gösteriyor,
   sonraki bir düzenleme de satırın tamamını yeni damgayla gönderip öbür
   cihazın değişikliğini siliyordu. Artık push dönen satırı ister; damga
   gönderilenden farklıysa bulut sürümü yerele yazılır. */

type CloudRow = Record<string, unknown> & { id: string }

/** Sunucunun sakladığı satır, gönderdiğimiz sürümden farklıysa onu döndürür.
 *  Damgalar Date.parse ile kıyaslanır (timestamptz "+00:00" biçiminde döner).
 *  Bilgi yoksa (satır dönmedi, damga yok) null: eski davranış, girdi silinir.
 *  `newer`: buluttaki damga bizimkinden yeni, yani yazma reddedildi. Değilse
 *  sunucu yalnız damgayı düzeltmiştir (0039: bozuk/ileri tarihli damga) —
 *  satır yine de bulut sürümüyle eşitlenir ama kullanıcıya bildirilmez. */
export function keptCloudVersion(
  payload: Record<string, unknown>, data: unknown,
): { row: CloudRow; newer: boolean } | null {
  const row = (Array.isArray(data) ? data[0] : data) as CloudRow | null | undefined
  if (!row || typeof row !== 'object' || row.id !== payload.id) return null
  const sent = payload.updatedAt
  const kept = row.updatedAt
  if (typeof sent !== 'string' || typeof kept !== 'string') return null
  const s = Date.parse(sent)
  const k = Date.parse(kept)
  if (!Number.isFinite(s) || !Number.isFinite(k)) return sent === kept ? null : { row, newer: false }
  return s === k ? null : { row, newer: k > s }
}

/** Bulut sürümünü yerele yazar ve girdiyi kuyruktan siler — yalnız push
 *  ettiğimiz sürüm hâlâ kuyruktaysa (arada yapılan taze düzenleme korunur,
 *  sıradaki push onu daha yeni damgayla gönderir). */
async function adoptCloudVersion(table: SyncTable, e: OutboxEntry, row: CloudRow): Promise<boolean> {
  const t = DEXIE[table]
  return db.transaction('rw', t, db._outbox, async () => {
    const cur = await db._outbox.get(e.id)
    if (cur && (cur as OutboxRow).seq !== (e as OutboxRow).seq) return false
    await t.put(row as unknown as Row)
    if (cur) await db._outbox.delete(e.id)
    return true
  })
}

/** Bulut sürümü yerele yazılan tablolar için dinleyici (DataProvider ilgili
 *  store'u yeniden yükler; motor store'ları tanımaz). */
let cloudVersionListener: ((table: SyncTable) => void) | null = null
export function onCloudVersionAdopted(fn: ((table: SyncTable) => void) | null): void {
  cloudVersionListener = fn
}

/** Debounced, fire-and-forget trigger to drain the outbox. */
export function kickSync(): void {
  if (typeof window === 'undefined') return
  if (kickTimer) return
  kickTimer = setTimeout(() => { kickTimer = null; void flushOutbox() }, 200)
}

/** Drain the outbox to Supabase. Entries are removed only on a successful ACK;
 *  failures are kept, counted, and retried with exponential backoff. */
export async function flushOutbox(): Promise<void> {
  if (flushing) { rerun = true; return }
  flushing = true
  try {
    do {
      rerun = false
      const entries = await db._outbox.orderBy('enqueuedAt').toArray()
      if (entries.length === 0) { failStreak = 0; break }

      const userId = await getUserId()
      if (!userId) break // not signed in — keep entries durable for a later session

      let failed = 0
      const adopted = new Map<SyncTable, { rejected: number }>()
      for (const e of entries) {
        // Cross-tenant guard (shared-device leak): an entry created by a
        // DIFFERENT user's session must NEVER be replayed into the current
        // account — flush re-stamps user_id from the current session, so
        // pushing it would write user A's mutation into user B's data. Drop it.
        // LEGACY entries predating owner-tagging have ownerId null/undefined:
        // preserve the old behavior (stamp with current uid) so in-flight
        // writes are not lost on upgrade.
        const owner = (e as OutboxRow).ownerId
        if (owner != null && owner !== userId) {
          await db._outbox.delete(e.id)
          continue
        }

        // Dead-letter: a poison payload (permanent 4xx) must not retry forever
        // and block the whole outbox. Past MAX_ATTEMPTS we keep the row durable
        // (for inspection/manual fix) but stop auto-retrying it.
        if (e.attempts >= MAX_ATTEMPTS) continue
        // Tablosu bulutta olmayan girdi bu oturumda tekrar denenmez
        if (tablesMissingInCloud.has(e.table)) continue

        // Boş string kimlik referansları ('' → null) push sınırında temizlenir:
        // '' geçerli bir uuid değildir ve satırı kalıcı olarak dead-letter'a
        // düşürür. Burada (enqueue'da değil) yapılır ki kuyrukta ZATEN takılı
        // olan eski satırlar da kendiliğinden düzelsin — bkz. sync/sanitize.ts.
        const payload: Record<string, unknown> = sanitizeIdRefs({ ...e.snapshot, user_id: userId })
        if (tablesWithoutUpdatedAt.has(e.table)) delete payload.updatedAt
        // `.select()`: sunucunun SAKLADIĞI satır döner — keep_newer_row eski
        // damgalı yazmayı reddettiyse buluttaki daha yeni sürüm (bkz. keptCloudVersion).
        const push = () => supabase.from(e.table).upsert(payload, { onConflict: 'id' }).select()
        let { data, error, status } = await push()
        // Geçiş güvenliği: 0016 uygulanmadan bu istemci yayına girdiyse tabloda
        // "updatedAt" sütunu yoktur ve PostgREST tüm yazmayı reddeder (PGRST204).
        // Alan atılıp aynı yazma tekrarlanır; tablo bu oturum için işaretlenir.
        if (error && isMissingUpdatedAtColumn(error)) {
          tablesWithoutUpdatedAt.add(e.table)
          delete payload.updatedAt
          ;({ data, error, status } = await push())
        }

        // Sürüm kapısı: push AĞ üzerinden sürerken kullanıcı aynı kaydı
        // düzenlemiş olabilir. Girdi kimliği sabittir (`table:id`), dolayısıyla
        // o düzenleme AYNI girdinin üzerine yazar. Koşulsuz `delete(e.id)` bu
        // TAZE girdiyi silerdi: düzenleme kuyruktan yok olur, buluta hiç gitmez
        // ve bir sonraki reconcilingPull eski bulut değerini yerele de geri
        // yazar (sessiz veri kaybı). Bu yüzden hem ACK hem hata güncellemesi
        // yalnızca PUSH ETTİĞİMİZ sürüm hâlâ kuyruktaysa uygulanır.
        // Bkz. engine.test.ts — "push sırasında düzenleme".
        // Legacy girdilerde `seq` yoktur; ikisi de undefined → eşit sayılır ve
        // eski (koşulsuz silme) davranışı korunur — yükseltmede kayıp olmaz.
        if (error && isMissingTable(error)) {
          if (!tablesMissingInCloud.has(e.table)) {
            console.warn(`[sync:missing-table] ${e.table} bulutta yok (migration uygulanmamış) — yazmalar yerelde bekliyor`)
          }
          tablesMissingInCloud.add(e.table)
          continue
        }

        const current = await db._outbox.get(e.id)
        const stale = current !== undefined && (current as OutboxRow).seq !== (e as OutboxRow).seq

        if (error) {
          failed++
          if (isTransientError(error, status)) {
            // Bağlantı yok: sayaç artmaz, geri çekilip (backoff) tekrar denenir.
            if (!stale) await db._outbox.update(e.id, { lastError: error.message, updatedAt: now() })
            continue
          }
          const attempts = e.attempts + 1
          if (attempts >= MAX_ATTEMPTS) {
            console.error(`[sync:dead-letter] ${e.table}/${e.entityId} giving up after ${attempts} attempts:`, error.message)
          }
          // Taze girdinin sayacını eski isteğin hatasıyla kirletme — yeni
          // yükün kendi deneme bütçesi olmalı.
          if (!stale) {
            await db._outbox.update(e.id, { attempts, lastError: error.message, updatedAt: now() })
          }
        } else if (!stale) {
          const kept = isSyncTable(e.table) ? keptCloudVersion(payload, data) : null
          if (kept && await adoptCloudVersion(e.table as SyncTable, e, kept.row)) {
            const a = adopted.get(e.table as SyncTable) ?? { rejected: 0 }
            if (kept.newer) a.rejected++
            adopted.set(e.table as SyncTable, a)
          } else if (!kept) {
            await db._outbox.delete(e.id)  // ACK
          } else {
            rerun = true                   // arada taze düzenleme geldi: o gönderilecek
          }
          ackedAt.set(`${e.table}:${e.entityId}`, Date.now())
        } else {
          // Taze düzenleme kuyrukta kalır; kickSync/rerun onu bu turda ya da
          // hemen ardından gönderir (upsert idempotent, tekrar zararsız).
          rerun = true
        }
      }

      if (adopted.size > 0) reportAdopted(adopted)
      if (failed > 0) { failStreak++; scheduleRetry(); break }
      failStreak = 0
    } while (rerun)
  } catch (err) {
    console.error('[sync:flush]', err)
    scheduleRetry()
  } finally {
    flushing = false
    void refreshSyncStatus()
  }
}

function reportAdopted(adopted: Map<SyncTable, { rejected: number }>): void {
  const rejected = [...adopted.values()].reduce((sum, a) => sum + a.rejected, 0)
  if (rejected > 0) {
    useSyncStatusStore.getState().notify(
      `${rejected} kayıt başka bir cihazda daha yeni düzenlenmişti; bu cihazdaki eski düzenleme yerine o sürüm alındı.`,
    )
  }
  for (const table of adopted.keys()) {
    try { cloudVersionListener?.(table) } catch (err) { console.error('[sync:adopt]', err) }
  }
}

function scheduleRetry(): void {
  if (retryTimer) return
  const delay = Math.min(60_000, 1_000 * 2 ** Math.min(failStreak, 6))
  retryTimer = setTimeout(() => { retryTimer = null; void flushOutbox() }, delay)
}

/** Number of unsynced mutations still queued (for status surfaces). */
export async function pendingCount(): Promise<number> {
  return db._outbox.count()
}

/** Publish outbox health to the UI store (SyncStatusBanner). Best-effort. */
async function refreshSyncStatus(): Promise<void> {
  try {
    // Tablosu bulutta olmayan (migration bekleyen) girdiler sayılmaz: veri
    // yerelde güvende, kullanıcının yapabileceği bir şey yok — bant çıkmasın.
    const entries = (await db._outbox.toArray()).filter(e => !tablesMissingInCloud.has(e.table))
    const stuck = entries.filter(e => e.attempts >= MAX_ATTEMPTS)
    useSyncStatusStore.getState().report({
      pending: entries.length,
      stuck: stuck.length,
      lastError: stuck[0]?.lastError ?? entries.find(e => e.lastError)?.lastError ?? null,
    })
  } catch {
    // durum rozeti kritik değil — sync'in kendisini asla bloklamasın
  }
}

/** Give dead-lettered entries a fresh attempt budget and drain the outbox.
 *  Called on every app start (a permanent 4xx cause — schema drift, a stale
 *  CHECK constraint — may have been fixed since) and from the banner's
 *  "Yeniden dene" button. `lastError` is kept until the next attempt so the
 *  UI can still show WHY the entry was stuck. */
export async function retryDeadLetters(): Promise<void> {
  const entries = await db._outbox.toArray()
  const stuck = entries.filter(e => e.attempts >= MAX_ATTEMPTS)
  for (const e of stuck) {
    await db._outbox.update(e.id, { attempts: 0, updatedAt: now() })
  }
  failStreak = 0
  await flushOutbox()
}

/* ── Hesap değişimi koruması ──────────────────────────────────────────────
   IndexedDB oturuma değil ORIGIN'e bağlıdır: aynı tarayıcıda farklı bir
   hesapla giriş yapılırsa önceki kullanıcının satırları yerelde kalır.
   reconcilingPull bu satırları "bulutta yok" diye YENİ hesaba itmeye çalışır —
   ID bulutta eski sahibindeyse push sonsuza dek RLS'e takılır, değilse yabancı
   veri yeni hesaba SIZAR (cross-tenant leak). Çözüm: kullanıcı değişimi tespit
   edilince yerel entity tabloları temizlenir (yeni kullanıcının verisi zaten
   bulutta; ilk pull geri getirir) ve başka sahibin outbox girdileri düşürülür. */

const LAST_UID_KEY = 'fintrack.lastSyncUserId'

export async function guardUserSwitch(): Promise<void> {
  if (typeof window === 'undefined') return
  const uid = await getUserId()
  if (!uid) return // oturum yokken karar verme — marker'a dokunma

  let prev: string | null = null
  try { prev = localStorage.getItem(LAST_UID_KEY) } catch { /* storage kapalı */ }

  if (prev && prev !== uid) {
    console.warn('[sync:user-switch] farklı hesap girişi — önceki hesabın yerel kalıntıları temizleniyor')
    for (const t of Object.values(DEXIE)) await t.clear()
    resetPullCursors()
    const entries = (await db._outbox.toArray()) as OutboxRow[]
    for (const e of entries) {
      if (e.ownerId !== uid) await db._outbox.delete(e.id)
    }
    // Dexie yetmez: kullanıcı verisi localStorage'da da yaşıyor. En kötüsü
    // `fintrack.brandDomain.v1` — anahtarları önceki kullanıcının İŞLEM
    // AÇIKLAMALARI (alıcı/kişi/klinik adları). Bu katman eskiden temizliği
    // clearLocalData'ya devrediyordu, ama o yalnızca açık çıkışta ve
    // login sayfasının `ft_last_uid` işaretçisi varken çalışıyor — /register
    // üzerinden gelen ilk kullanıcı o işaretçiyi hiç yazmadığı için akış
    // buraya "temiz Dexie + kirli localStorage" olarak düşüyordu.
    // (Güvenlik denetimi 2026-08-29, bulgu F3.)
    // LAST_UID_KEY aşağıda YENİDEN yazılıyor — sıra korunmalı.
    clearBrowserStorage()
    // Üyelik listesi bellekte de önbelleklenir (workspace-context) ve store
    // oluşturulurken ÖNCEKİ kullanıcının listesiyle dolmuştur. Silinmezse ilk
    // syncSharing o alanları "geri alındı" sanıp yeni kullanıcıya yersiz bir
    // "artık sizinle paylaşılmıyor" bildirimi gösterir; çevrimdışıysa çekiş
    // filtresi de eski kullanıcının alanlarını sorar.
    setMemberWorkspaceIds([])
    setReadOnlyWorkspaceIds([])
  }

  try { localStorage.setItem(LAST_UID_KEY, uid) } catch { /* storage kapalı */ }
}

/** Wire up automatic draining: flush now + whenever connectivity returns. */
export function startAutoSync(): void {
  if (typeof window === 'undefined') return
  // Bağlantı gelince takılı kalmış girdiler de yeniden denenir.
  window.addEventListener('online', () => { void retryDeadLetters() })
  void retryDeadLetters()
}

/* ── Paylaşılan alanın yerel verisini temizleme (0021) ───────────────────
   Üyeliği kalkan (çıkarıldım / ayrıldım / alan silindi) bir alanın satırları
   buluttaki kümeden kaybolur. reconcilingPull bulutta olmayan yerel satırı
   silmez, buluta GERİ İTER — bu satırlar için itme RLS'e takılır, kuyruk
   tıkanır ve veri ekranda kalırdı. Bu yüzden erişimi kalkan alanın yerel
   satırları ve bekleyen yazmaları bilinçli olarak silinir. Yalnız üyelik
   listesi buluttan EKSİKSİZ okunduğunda çağrılır (workspace.store). */
export async function purgeWorkspacesLocal(workspaceIds: string[]): Promise<number> {
  if (!workspaceIds.length) return 0
  const ids = new Set(workspaceIds)
  let removed = 0
  const tables = Object.keys(DEXIE) as SyncTable[]
  await db.transaction('rw', [...tables.map(t => DEXIE[t]), db._outbox], async () => {
    for (const table of tables) {
      const t = DEXIE[table]
      const rows = await t.toArray()
      const doomed = rows
        .filter(r => ids.has(String(table === 'workspaces' ? r.id : (r as { workspaceId?: string }).workspaceId)))
        .map(r => r.id)
      if (doomed.length) { await t.bulkDelete(doomed); removed += doomed.length }
    }
    resetPullCursors()
    const pending = await db._outbox.toArray()
    const stale = pending.filter(e => {
      const snap = e.snapshot as { id?: string; workspaceId?: string }
      return ids.has(String(e.table === 'workspaces' ? snap.id : snap.workspaceId))
    })
    if (stale.length) await db._outbox.bulkDelete(stale.map(e => e.id))
  })
  return removed
}

/* ── Salt okumaya düşen alanın bekleyen yazmaları (0028) ─────────────────
   Editörken çevrimdışı yapılmış ama rol salt okumaya çekildikten sonra hâlâ
   kuyrukta duran yazmalar sunucuda kalıcı olarak reddedilir (42501) ve
   dead-letter'da senkron uyarısı olarak takılı kalırdı. Bunlar düşürülür;
   yerel satırları da silinir ki sıradaki çekiş bulut sürümünü geri getirsin
   (bulutta hiç olmayan yerel ekleme de böylece kaybolur — o alana yazma
   yetkisi yok). Yalnız üyelik listesi buluttan EKSİKSİZ okunduğunda çağrılır
   (workspace.store syncSharing). Düşürülen yazma sayısını döner. */
export async function dropReadOnlyPending(workspaceIds: string[]): Promise<number> {
  if (!workspaceIds.length) return 0
  const ids = new Set(workspaceIds)
  const pending = (await db._outbox.toArray()).filter(e =>
    e.table !== 'workspaces' && ids.has(String((e.snapshot as { workspaceId?: string }).workspaceId)))
  if (pending.length === 0) return 0
  const tables = [...new Set(pending.map(e => e.table))].filter(isSyncTable)
  await db.transaction('rw', [...tables.map(t => DEXIE[t]), db._outbox], async () => {
    for (const e of pending) {
      if (isSyncTable(e.table)) await DEXIE[e.table].delete(e.entityId)
      await db._outbox.delete(e.id)
    }
  })
  // Silinen yerel satırlar bulut sürümüyle geri gelsin: sıradaki çekiş tam olur
  resetPullCursors()
  void refreshSyncStatus()
  return pending.length
}

/* ── Reconciling pull (C2) + pagination (C6) ───────────────────────────── */

const PAGE = 1000

/* ── Artımlı çekiş imleci (0037) ─────────────────────────────────────────
   Her tablo için "buluttan en son hangi synced_at'e kadar okundu" bilgisi.
   Sonraki çekiş yalnız ondan yeni satırları ister (birkaç dakikalık örtüşmeyle:
   damgası erken alınıp geç commit edilen satır kaçmasın). Tam çekiş yine
   yapılır: imleç yoksa, yerel tablo boşsa, kapsam (kullanıcı, paylaşılan ve
   salt okuma alanları) değiştiyse ve günde bir kez — "bulutta olmayan yerel
   satırı yeniden kuyruğa alma" denetimi yalnız tam çekişte yapılabilir.
   synced_at sütunu yoksa (migration uygulanmadı) bu oturumda hep tam çekilir. */
const CURSOR_KEY = 'fintrack.pullCursor.v1'
const FULL_PULL_EVERY_MS = 24 * 60 * 60 * 1000
const CURSOR_OVERLAP_MS = 5 * 60 * 1000
type PullCursor = { scope: string; at: string | null; fullAt: number }
let syncedAtUnavailable = false

function cursorScope(userId: string): string {
  return [userId, [...getMemberWorkspaceIds()].sort().join(','), [...getReadOnlyWorkspaceIds()].sort().join(',')].join('|')
}

function readCursors(): Record<string, PullCursor> {
  try {
    const v = JSON.parse(localStorage.getItem(CURSOR_KEY) ?? '{}')
    return v && typeof v === 'object' ? v as Record<string, PullCursor> : {}
  } catch { return {} }
}

function writeCursor(table: SyncTable, c: PullCursor | null): void {
  try {
    const all = readCursors()
    if (c) all[table] = c
    else delete all[table]
    localStorage.setItem(CURSOR_KEY, JSON.stringify(all))
  } catch { /* storage kapalı: her çekiş tam olur */ }
}

/** Bütün imleçleri siler — yerel satırlar çekiş dışında silindiğinde (alan
 *  temizliği, kullanıcı değişimi) sıradaki çekiş tam olsun. */
export function resetPullCursors(): void {
  syncedAtUnavailable = false
  try { localStorage.removeItem(CURSOR_KEY) } catch { /* yok say */ }
}

function maxSyncedAt(rows: Record<string, unknown>[], prev: string | null): string | null {
  let best = prev
  let bestMs = prev ? Date.parse(prev) : -Infinity
  for (const r of rows) {
    const v = r.synced_at
    if (typeof v !== 'string') continue
    const ms = Date.parse(v)
    if (Number.isFinite(ms) && ms > bestMs) { best = v; bestMs = ms }
  }
  return best
}

function isMissingColumn(error: { code?: string; message: string }): boolean {
  return error.code === '42703' || /synced_at/.test(error.message)
}

// Tombstones ARE fetched (no deleted_at filter): a remote deletion must arrive
// as a positive `deleted_at` row, never be inferred from absence — absence can
// also mean "this row's push failed", and treating that as a deletion is how
// unsynced data used to get destroyed (GOLD_BRACELET incident, 2026-07).
async function fetchAllRows(
  table: SyncTable,
  userId: string,
  since: string | null = null,
): Promise<{ rows: Record<string, unknown>[]; complete: boolean; noCursorColumn?: boolean }> {
  const acc: Record<string, unknown>[] = []
  let lastId: string | null = null
  for (;;) {
    // Defense-in-depth: scope the read to the current user. RLS already
    // enforces this server-side; the explicit filter is belt-and-suspenders
    // against a future RLS misconfiguration and is a no-op when RLS is correct.
    // Paylaşım (0021): üyesi olduğum alanların satırları da (sahipleri alan
    // sahibidir) — yalnız BİLİNEN üyeliklerle, RLS tek başına bırakılmaz.
    let query = supabase.from(table).select('*')
    const shared = getMemberWorkspaceIds()
    query = shared.length
      ? query.or(`user_id.eq.${userId},${table === 'workspaces' ? 'id' : 'workspaceId'}.in.(${shared.map(id => `"${id}"`).join(',')})`)
      : query.eq('user_id', userId)
    // Anahtar tabanlı sayfalama (id > son okunan): ofset/range'de sayfalar
    // arasında başka cihaz satır eklerse sıra kayar ve bir satır İKİ sayfanın
    // arasında kalıp hiç okunmazdı (denetim #23). Burada çekiş başında var olan
    // hiçbir satır atlanamaz.
    if (since !== null) query = query.gt('synced_at', since)
    if (lastId !== null) query = query.gt('id', lastId)
    const { data, error } = await query.order('id', { ascending: true }).limit(PAGE)
    if (error) {
      if (since !== null && isMissingColumn(error)) return { rows: acc, complete: false, noCursorColumn: true }
      // Tablo bulutta yok (migration bekliyor): çekiş eksik sayılır, yerel
      // satırlar aynen kullanılır; yazmalar da kuyrukta sayaçsız bekler.
      if (isMissingTable(error)) tablesMissingInCloud.add(table)
      else console.error(`[sync:pull:${table}]`, error)
      return { rows: acc, complete: false }
    }
    const batch = (data ?? []) as Record<string, unknown>[]
    acc.push(...batch)
    if (batch.length < PAGE) break
    lastId = batch[batch.length - 1].id as string
  }
  return { rows: acc, complete: true }
}

/* Son çekiş YETKİLİ miydi (tablo başına)? Yetkili = bulut kümesi eksiksiz
   okundu ya da oturum yok (yalnız yerel mod). Eksik/başarısız çekişte
   reconcilingPull yerel satırları döndürür; yerel boşsa (çıkıştan sonra Dexie
   temizdir) sonuç "hiç kayıt yok" DEMEK DEĞİLDİR. Boş sonuca bakıp varsayılan
   üreten akışlar (varsayılan çalışma alanı, varsayılan kategoriler) buna bakar —
   eskiden ağ hatasında buluttaki "Genel"in yanına ikinci bir varsayılan alan ve
   çift kategoriler doğuyordu. */
const pullAuthoritative = new Map<SyncTable, boolean>()

/** Buluttaki satır bir silme mi ve bekleyen (silme olmayan) yerel yazmadan
 *  daha mı yeni? Yerel yazmanın zamanı: snapshot'taki updatedAt damgası
 *  (stampTime), yoksa girdinin kuyruğa giriş zamanı. Tarihler Date.parse ile
 *  kıyaslanır — Postgres timestamptz "+00:00" ve mikrosaniye biçiminde döner. */
function deletionIsNewer(cloudRow: Record<string, unknown>, pending: OutboxEntry): boolean {
  const deletedAt = cloudRow.deleted_at as string | null | undefined
  if (!deletedAt || pending.snapshot.deleted_at) return false
  const localAt = (pending.snapshot.updatedAt as string | undefined) ?? pending.updatedAt
  const d = Date.parse(deletedAt)
  const l = Date.parse(localAt)
  return Number.isFinite(d) && Number.isFinite(l) && d > l
}

/** Yerel satır bu çekişin bulut kopyasından daha güncel mi? Ya çekiş
 *  başladıktan SONRA push'u ACK'lendi (bulut kopyası o push'tan önce okunmuş
 *  olabilir) ya da `updatedAt` damgası bulut satırınınkinden yeni. */
function isLocalNewer(
  table: SyncTable, cloudRow: Record<string, unknown>, localRow: Record<string, unknown>, fetchStartedAt: number,
): boolean {
  if ((ackedAt.get(`${table}:${localRow.id as string}`) ?? 0) >= fetchStartedAt) return true
  const l = Date.parse(localRow.updatedAt as string)
  const c = Date.parse(cloudRow.updatedAt as string)
  return Number.isFinite(l) && Number.isFinite(c) && l > c
}

/* ── Yerel-önce açılış ───────────────────────────────────────────────────
   Uygulama açılırken ekran buluttan tam çekişi beklemesin diye store'lar önce
   bu cihazdaki (Dexie) veriyle doldurulur; ardından olağan uzlaştıran çekiş
   arkada koşar ve store'ları tazeler (bkz. DataProvider). Bu kipteki çekiş
   buluta HİÇ gitmez ve YETKİLİ SAYILMAZ: boş yerel kümeye bakıp varsayılan
   üreten akışlar (varsayılan kategori/çalışma alanı) ve tek seferlik geçişler
   bu turda çalışmaz, gerçek çekişi bekler. */
let localOnlyDepth = 0

export async function withLocalOnlyPulls<T>(fn: () => Promise<T>): Promise<T> {
  localOnlyDepth++
  try { return await fn() } finally { localOnlyDepth-- }
}

export function isLocalOnlyPull(): boolean {
  return localOnlyDepth > 0
}

/** Bulut satırı yereldekiyle birebir aynı mı? Bulutun taşıdığı her alan
 *  yerelde aynı değerdeyse yeniden yazmak gereksiz (her açılışta binlerce
 *  satır IndexedDB'ye baştan yazılıyordu). Dizi/nesne alanları JSON ile
 *  karşılaştırılır; tek bir fark satırı yazdırır. */
function sameAsLocal(cloudRow: Record<string, unknown>, localRow: Record<string, unknown> | undefined): boolean {
  if (!localRow) return false
  for (const [k, v] of Object.entries(cloudRow)) {
    const l = localRow[k]
    if (v === l) continue
    if ((v === null || v === undefined) && (l === null || l === undefined)) continue
    if (v !== null && l !== null && typeof v === 'object' && typeof l === 'object' && JSON.stringify(v) === JSON.stringify(l)) continue
    return false
  }
  return true
}

export function lastPullWasAuthoritative(table: SyncTable): boolean {
  return pullAuthoritative.get(table) ?? false
}

/**
 * Fetch the full cloud set (paginated, tombstones included) and reconcile it
 * into Dexie without destroying local state:
 *   • cloud rows upsert into Dexie, EXCEPT rows with a pending outbox entry
 *     (a local mutation not yet pushed must win),
 *   • remote deletions arrive as tombstone rows (`deleted_at` set) and are
 *     upserted like any other update — they vanish from the UI via isLive,
 *   • a local row ABSENT from a complete cloud set is NEVER deleted: absence
 *     means its push failed or never ran, so it is RE-ENQUEUED for push
 *     instead. (Deletion-by-absence destroyed exactly the rows that most
 *     needed protecting — the not-yet-synced ones.)
 *   • with no signed-in user the pull is skipped entirely: an anon/expired-
 *     session query returns an EMPTY set with HTTP 200 (RLS filters silently),
 *     which is indistinguishable from "user has no data".
 * On a partial/failed fetch nothing is touched — we return the current local
 * live rows so the UI keeps working offline.
 *
 * Returns the merged live rows for the store to hold in memory.
 */
export async function reconcilingPull<T>(table: SyncTable): Promise<T[]> {
  const t = DEXIE[table]

  // `workspaces` is the partition axis itself — never filtered by workspace.
  const scoped = (rows: Row[]): Row[] => table === 'workspaces' ? rows : rows.filter(rowInActiveWorkspace)

  // Önceki başarılı çekişin bayrağı taşınmasın: bu çekiş ya da birleştirme
  // yarıda patlarsa tablo yetkisiz kalır.
  pullAuthoritative.set(table, false)

  if (localOnlyDepth > 0) return scoped((await t.toArray()).filter(isLive)) as unknown as T[]

  const userId = await getUserId()
  if (!userId) {
    pullAuthoritative.set(table, true)   // yalnız yerel mod — yerel küme tek gerçek
    return scoped((await t.toArray()).filter(isLive)) as unknown as T[]
  }

  const fetchStartedAt = Date.now()
  const scope = cursorScope(userId)
  const cursor = readCursors()[table]
  const delta = !syncedAtUnavailable
    && !!cursor && cursor.scope === scope && cursor.at !== null
    && fetchStartedAt - cursor.fullAt < FULL_PULL_EVERY_MS
    && (await t.count()) > 0
  const since = delta ? new Date(Date.parse(cursor!.at!) - CURSOR_OVERLAP_MS).toISOString() : null

  let fetched = await fetchAllRows(table, userId, since)
  if (fetched.noCursorColumn) {
    syncedAtUnavailable = true
    fetched = await fetchAllRows(table, userId)
  }
  const { rows: cloudRows, complete } = fetched
  const isDelta = delta && !fetched.noCursorColumn

  if (!complete) {
    return scoped((await t.toArray()).filter(isLive)) as unknown as T[]
  }

  const cloudIds = new Set(cloudRows.map(r => r.id as string))
  const ownerId: string | null = userId   // outbox owner tag (captured pre-tx)
  let requeued = 0
  let deletionsWon = 0

  await db.transaction('rw', t, db._outbox, async () => {
    // pending MUST be read inside this tx: localUpsert commits entity+outbox
    // atomically, so a row created while the pull was in flight either isn't
    // in localRows yet, or its outbox entry is visible here. Reading pending
    // BEFORE the tx left a window where a just-created row appeared local-only
    // and got re-enqueued/overwritten incorrectly.
    const pendingEntries = await db._outbox.where('table').equals(table).toArray()
    const pending = new Map(pendingEntries.map(e => [e.entityId, e]))
    const localRows = await t.toArray()
    const localById = new Map(localRows.map(r => [r.id as string, r as unknown as Record<string, unknown>]))
    const toPut: Row[] = []
    for (const row of cloudRows) {
      const p = pending.get(row.id as string)
      if (p) {
        // Bekleyen yerel yazma genelde kazanır (henüz gönderilmedi). İSTİSNA
        // (denetim #21): başka cihazda silinmiş bir kaydın bu cihazdaki DAHA
        // ESKİ bir düzenlemesi silmeyi geri almamalı — "…silinmişken
        // düzenlenmiş" kayıt buluta dirilirdi. Zaman damgası karşılaştırılır:
        // silme yerel yazmadan yeniyse silme kazanır ve yerel yazma düşer.
        // Yerel yazma yeniyse (ör. bu cihazda "Geri al") korunur.
        if (deletionIsNewer(row, p)) {
          await t.put(row as unknown as { id: string })
          await db._outbox.delete(p.id)
          deletionsWon++
        }
        continue                                          // don't clobber unsynced local write
      }
      // Çekiş sürerken push'u ACK'lenen (outbox girdisi artık yok) ya da bulut
      // sürümünden daha yeni yerel satır, çekişin bayat kopyasıyla EZİLMEZ —
      // yoksa sonraki localPatch bayat satırı okuyup eski tutarı buluta geri
      // gönderirdi (düzenleme kaybı). Yerel satır olduğu gibi kalır/döner.
      const lr = localById.get(row.id as string)
      if (lr && isLocalNewer(table, row as unknown as Record<string, unknown>, lr, fetchStartedAt)) continue
      if (sameAsLocal(row, lr)) continue                  // değişmemiş — yeniden yazılmaz
      toPut.push(row as unknown as Row)
    }
    if (toPut.length) await t.bulkPut(toPut as unknown as { id: string }[])
    // Artımlı çekişte bulut kümesinin tamamı elimizde değil: "bulutta yok"
    // kararı verilemez, yeniden kuyruğa alma günlük tam çekişte yapılır.
    if (isDelta) return
    const readOnly = table === 'workspaces' ? [] : getReadOnlyWorkspaceIds()
    for (const lr of localRows) {
      // Salt okuma alanının (0028) satırı buluta itilemez — sunucu reddeder ve
      // kuyruk tıkanırdı. Bu satırlar yalnız buluttan gelir; yoksa kuyruğa alınmaz.
      if (blockedWorkspace([lr.workspaceId], readOnly) !== null) continue
      // Çekiş sürerken push'u biten satır bulutta artık var; bu kümede yok diye kuyruğa alınmaz
      if (!cloudIds.has(lr.id) && !pending.has(lr.id) && (ackedAt.get(`${table}:${lr.id}`) ?? 0) < fetchStartedAt) {
        await putOutbox(table, lr, ownerId)              // push failed/never ran — retry it
        requeued++
      }
    }
  })

  pullAuthoritative.set(table, true)
  writeCursor(table, {
    scope,
    at: maxSyncedAt(cloudRows, isDelta ? cursor!.at : null),
    fullAt: isDelta ? cursor!.fullAt : fetchStartedAt,
  })

  if (deletionsWon > 0) {
    useSyncStatusStore.getState().notify(
      `${deletionsWon} kayıt (${table}) başka bir cihazda silinmişti; bu cihazdaki daha eski düzenlemesi uygulanmadı.`,
    )
  }

  if (requeued > 0) {
    console.warn(`[sync:requeue] ${table}: ${requeued} local row(s) missing from cloud — re-enqueued for push`)
    // Görünürlük şartı: motorun kendi başına buluta veri geri yüklemesi
    // kullanıcıya bildirilir. Bu sessiz kaldığında, bu cihazda/oturumda ne
    // varsa (eski oturum kalıntıları dahil) fark edilmeden canlı veriye
    // karışabiliyor (Temmuz 2026 vakası).
    useSyncStatusStore.getState().notify(
      `${requeued} yerel kayıt (${table}) bulutta yoktu ve buluta geri yüklendi. ` +
      'Bu kayıtları sen oluşturmadıysan verilerini kontrol et.',
    )
    kickSync()
  }

  return scoped((await t.toArray()).filter(isLive)) as unknown as T[]
}
