import type { ActivityLogEntry } from '@/types'
import { UNLOGGED_TABLES } from '@/lib/sync/activity'

/* ────────────────────────────────────────────────────────────────────────
   İşlem Kaydı — GERİ ALMA planı (SAF)

   Bir eylem grubu (`batchId`) geri alınırken her kayıt için tek bir yerel
   yazma üretilir:
   • Grup kaydı OLUŞTURDUYSA → kayıt silinir (`deleted_at` damgası).
   • Düzenleme / silme / geri yükleme → değişen alanlar ESKİ değerlerine
     döner. Silme de bir alan değişikliğidir (`deleted_at: null → zaman`), o
     yüzden aynı yol silinen kaydı geri getirir.

   Çakışma: kaydın şu anki `updatedAt`'i, eylemden hemen sonraki damgadan
   (`rowUpdatedAt`) farklıysa kayıt o eylemden SONRA yine değişmiştir. Plan
   bunu `conflicts` olarak döndürür; arayüz kullanıcıya sorar.

   Alan denetimi: paylaşılan alanın kaydını düzenleyen üyeler de yazabilir.
   Satırın çalışma alanı kaydın ŞU ANKİ alanıyla aynı değilse geri alınmaz;
   yoksa uydurma bir satır sahibin kişisel kaydını değiştirebilir ya da
   paylaşılan alana taşıyabilirdi (güvenlik denetimi 26 Ara 2026, G1).

   Yazma kısmı (localBatch + store yenileme) ActivityLogCard'da; bu dosya
   test edilebilsin diye Dexie/React'ten bağımsızdır.
──────────────────────────────────────────────────────────────────────── */

export type UndoOp = { table: string; id: string; patch: Record<string, unknown> }

export interface UndoPlan {
  ops: UndoOp[]
  /** Eylemden sonra yeniden değişmiş kayıtlar (okunur adlarıyla) */
  conflicts: string[]
  /** Yerelde bulunamayan / zaten aynı durumda olan kayıt sayısı */
  skipped: number
  /** Grup geri alınamıyor: kırpılmış değer ya da desteklenmeyen tablo */
  blocked: string | null
}

/** Geri almada asla yazılmayan alanlar: kimlik, sahiplik ve sürüm damgası.
 *  Uygulama bunları kayda yazmaz; satırda varsa dışarıdan eklenmiştir. */
const NEVER_RESTORED: ReadonlySet<string> = new Set(['id', 'user_id', 'updatedAt'])

const keyOf = (e: { entity: string; entityId: string }) => `${e.entity}:${e.entityId}`

const canon = (v: unknown): string => {
  if (v === undefined || v === null) return 'null'
  try { return JSON.stringify(v) ?? 'null' } catch { return String(v) }
}

/** Aynı grupta bir alan birden fazla kez değiştiyse zincirin BAŞINDAKİ eski
 *  değer: başka bir satırın "yeni" değeri OLMAYAN eski değer. */
function chainStart(pairs: [unknown, unknown][]): unknown {
  if (pairs.length === 1) return pairs[0][0]
  for (let i = 0; i < pairs.length; i++) {
    const prev = canon(pairs[i][0])
    if (!pairs.some(([, next], j) => j !== i && canon(next) === prev)) return pairs[i][0]
  }
  return pairs[0][0]
}

/** Aynı an mı: başka cihazdan (iPhone, buluttan çekilen satır) gelen damga
 *  "+00:00", buradaki "Z" ile bitebilir; ikisi de aynı sürümdür. */
function sameInstant(a: unknown, b: string): boolean {
  if (a === b) return true
  return typeof a === 'string' && Date.parse(a) === Date.parse(b)
}

/** `current`: kaydın ŞU ANKİ yerel satırı (`table:id` → satır). */
export function planUndo(
  entries: ActivityLogEntry[],
  current: Map<string, Record<string, unknown> | undefined>,
  at: string,
): UndoPlan {
  const plan: UndoPlan = { ops: [], conflicts: [], skipped: 0, blocked: null }
  if (entries.some(e => e.partial)) {
    plan.blocked = 'Bu eylemde çok büyük bir değer (ör. fiş görseli) kırpılarak kaydedildi; geri alınamaz.'
    return plan
  }
  if (entries.some(e => UNLOGGED_TABLES.has(e.entity))) {
    plan.blocked = 'Bu kayıt türü geri alınamaz.'
    return plan
  }

  // `workspaceId` taşımayan satır (eski kayıt) buluttan yalnız sahibine gelir.
  if (entries.some(e => {
    const row = current.get(keyOf(e))
    return !!row && !!e.workspaceId && (row.workspaceId ?? null) !== e.workspaceId
  })) {
    plan.blocked = 'Bu kayıt artık başka bir çalışma alanında; buradan geri alınamaz.'
    return plan
  }

  // Borca bağlı işlem (veri denetimi #5): borcun ödenen tutarı bu grupta
  // DEĞİLSE (eski kayıtlarda ödeme ile borç ayrı gruplardı) işlemi tek başına
  // geri almak borcu bozuk bırakır → otomatik geri alınmaz, elle kontrol edilir.
  const debtsInGroup = new Set(entries.filter(e => e.entity === 'debts').map(e => e.entityId))
  const loose = new Set<string>()
  for (const e of entries) {
    if (e.entity !== 'transactions') continue
    const ids = new Set<unknown>([current.get(keyOf(e))?.debtId])
    const pair = e.changes?.debtId as [unknown, unknown] | undefined
    if (pair) { ids.add(pair[0]); ids.add(pair[1]) }
    for (const id of ids) {
      if (typeof id === 'string' && id && !debtsInGroup.has(id)) loose.add(e.label ?? 'Adsız kayıt')
    }
  }
  if (loose.size > 0) {
    plan.blocked = `Bu eylem bir borç ödemesi içeriyor (${[...loose].join(', ')}); borcun ödenen tutarı ayrı kaydedildiği `
      + 'için otomatik geri alınamaz. Elle kontrol et: işlemi İşlemler sayfasından sil ya da düzenle, borç birlikte düzelir.'
    return plan
  }

  const groups = new Map<string, ActivityLogEntry[]>()
  for (const e of entries) {
    const k = keyOf(e)
    groups.set(k, [...(groups.get(k) ?? []), e])
  }

  for (const [k, group] of groups) {
    const { entity: table, entityId: id } = group[0]
    const row = current.get(k)
    if (!row) { plan.skipped++; continue }

    // Çakışma: grubun en son damgası ile kaydın şu anki damgası
    const stamps = group.map(e => e.rowUpdatedAt).filter((s): s is string => !!s).sort()
    const lastStamp = stamps[stamps.length - 1]
    if (lastStamp && !sameInstant(row.updatedAt, lastStamp)) {
      plan.conflicts.push(group.find(e => e.label)?.label ?? 'Adsız kayıt')
    }

    if (group.some(e => e.action === 'create')) {
      if (row.deleted_at) { plan.skipped++; continue }
      plan.ops.push({ table, id, patch: { deleted_at: at } })
      continue
    }

    const fields = new Map<string, [unknown, unknown][]>()
    for (const e of group) {
      for (const [f, pair] of Object.entries(e.changes ?? {})) {
        fields.set(f, [...(fields.get(f) ?? []), pair as [unknown, unknown]])
      }
    }
    const patch: Record<string, unknown> = {}
    for (const [f, pairs] of fields) {
      if (NEVER_RESTORED.has(f)) continue
      const target = chainStart(pairs)
      if (canon(row[f]) === canon(target)) continue
      patch[f] = target ?? null
    }
    if (Object.keys(patch).length === 0) { plan.skipped++; continue }
    plan.ops.push({ table, id, patch })
  }
  return plan
}

/** Bir grup başka bir grubun geri alınmasıyla geri alındı mı? */
export function undoneBatches(entries: ActivityLogEntry[]): Set<string> {
  const out = new Set<string>()
  for (const e of entries) if (e.undoOf) out.add(e.undoOf)
  return out
}
