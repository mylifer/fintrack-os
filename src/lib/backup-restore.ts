import { db } from './db'
import { cloudReplaceAll, replaceOutboxTables, OUTBOX_RESTORED_TABLES, type BackupData } from './backup-sync'
import { resetPullCursors } from './sync/engine'
import { getMemberWorkspaceIds } from './workspace-context'
import type { OutboxEntry } from '@/types'

/* ── Yedekten geri yükleme sırası (veri denetimi #2, #3) ─────────────────────
   Önce BULUT, sonra yerel. Eskiden önce cihaz yazılıyor (gönderim kuyruğu da
   siliniyordu), bulut çağrısı düşerse cihazdaki eski kopya "geri alma" diye
   hem yerele hem buluta yeniden yazılıyordu. Kuyruk geri konmadığı için
   bekleyen düzenlemeler buluta hiç gitmiyor, yeni damgalı geri alma da bu
   cihaza henüz gelmemiş iOS kayıtlarını bulutta silinmiş işaretliyordu; ekran
   yine de "verileriniz korundu" diyordu.

   Şimdi:
   • Çevrimdışıyken başlamaz.
   • restore_user_backup tek işlemdir: hata verirse bulut değişmemiştir ve
     cihaza da henüz dokunulmamıştır — geri alınacak bir şey yok, kuyruk yerinde.
   • Bulut tamamlanınca cihaz tek IndexedDB işleminde yazılır.
   • Üyesi olduğum paylaşılan alanların satırları ve bekleyen yazmaları yedekte
     yoktur (readSnapshot onları bilerek dışarıda bırakır) ve RPC de onlara
     dokunmaz; yerelde de silinmez (#3).
   • Çekiş imleçleri sıfırlanır: sıradaki çekiş tam olur, bulutla birebir eşitlenir. */

export type RestoreOutcome =
  | { status: 'offline' }
  | { status: 'cloud-failed'; error: unknown }
  | { status: 'local-failed'; error: unknown }
  | { status: 'done'; outboxTablesFailed: boolean }

type Keyed = { id: string; workspaceId?: string | null }

/** Kayıt üyesi olduğum (sahibi olmadığım) paylaşılan bir alanda mı? */
function inSharedWorkspace(shared: Set<string>, r: { workspaceId?: string | null }): boolean {
  return !!r.workspaceId && shared.has(r.workspaceId)
}

/** Bekleyen yazma paylaşılan alana mı ait? (alanın kendisi workspaceId taşımaz) */
function outboxInSharedWorkspace(shared: Set<string>, e: OutboxEntry): boolean {
  if (e.table === 'workspaces') return shared.has(e.entityId)
  return inSharedWorkspace(shared, e.snapshot as { workspaceId?: string | null })
}

/**
 * Geri yüklenen veriyi cihaza yazar (tek IndexedDB işlemi; hata verirse hiçbir
 * şey değişmez). Kendi kayıtlarımın yerini yedektekiler alır; bekleyen
 * yazmaları silinir (geri yükleme yetkili değiştirmedir, eski yazmalar bulutun
 * üstüne yeniden gönderilmemeli — H2). İSTİSNALAR: RPC'nin kapsamı dışındaki
 * tablolar (OUTBOX_RESTORED_TABLES, replaceOutboxTables değiştirir) ve üyesi
 * olduğum paylaşılan alanların satırları ile bekleyen yazmaları.
 */
export async function writeRestoredLocal(data: BackupData): Promise<void> {
  const pairs: Array<[EntityTableLike, Keyed[]]> = [
    [db.accounts, data.accounts],
    [db.transactions, data.transactions],
    [db.categories, data.categories],
    [db.budgets, data.budgets],
    [db.debts, data.debts],
    [db.investmentTransactions, data.investmentTransactions],
    [db.people, data.people],
    [db.recurringTransactions, data.recurringTransactions],
  ] as unknown as Array<[EntityTableLike, Keyed[]]>

  await db.transaction('rw',
    [db.accounts, db.transactions, db.categories, db.budgets, db.debts, db.investmentTransactions, db.people,
      db.recurringTransactions, db.workspaces, db._outbox],
    async () => {
      const shared = new Set(getMemberWorkspaceIds())

      // Çalışma alanları yalnız yedek onları taşıyorsa değiştirilir (RPC ile
      // aynı kural); üyesi olduğum paylaşılan alanlar yedekte yoktur ve kalır.
      if (data.workspaces?.length) {
        const owned = (await db.workspaces.toArray()).filter(w => !shared.has(w.id)).map(w => w.id)
        await db.workspaces.bulkDelete(owned)
        await db.workspaces.bulkPut(data.workspaces)
      }

      for (const [t] of pairs) {
        if (shared.size === 0) { await t.clear(); continue }
        const mine = (await t.toArray()).filter(r => !inSharedWorkspace(shared, r)).map(r => r.id)
        await t.bulkDelete(mine)
      }

      const keepTables = new Set<string>(OUTBOX_RESTORED_TABLES)
      const drop = (await db._outbox.toArray())
        .filter(e => !keepTables.has(e.table) && !outboxInSharedWorkspace(shared, e))
        .map(e => e.id)
      await db._outbox.bulkDelete(drop)

      // bulkPut: paylaşılan alanda kalan bir satırla aynı kimlikli kayıt
      // (elle düzenlenmiş yedek) bulut tamamlandıktan sonra yerel yazmayı
      // ConstraintError ile düşürmesin.
      for (const [t, rows] of pairs) if (rows.length) await t.bulkPut(rows)
    },
  )
}

type EntityTableLike = {
  clear(): Promise<void>
  toArray(): Promise<Keyed[]>
  bulkDelete(ids: string[]): Promise<void>
  bulkPut(rows: Keyed[]): Promise<unknown>
}

/** Bulut önce, cihaz sonra. Çağıran oturumu (userId) ve güvenlik yedeğini
 *  önceden hazırlar; store'ları sonuçtan sonra yeniden yükler. */
export async function restoreFromBackup(
  data: BackupData,
  userId: string,
  onPhase?: (phase: 'cloud' | 'local') => void,
): Promise<RestoreOutcome> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' }

  onPhase?.('cloud')
  try {
    await cloudReplaceAll(data, userId)
  } catch (error) {
    // RPC tek işlem: bulut değişmedi, cihaza dokunulmadı. Geri alma YOK —
    // eskiden burada cihazın kopyası buluta yeniden yazılıyordu.
    return { status: 'cloud-failed', error }
  }

  onPhase?.('local')
  try {
    await writeRestoredLocal(data)
  } catch (error) {
    // Bulut geri yüklendi ama cihaz yazılamadı: tam çekiş cihazı buluta
    // eşitler (bekleyen eski yazmaları sunucu yeni damgalı geri yükleme
    // yüzünden reddeder, motor bulut sürümünü alır).
    resetPullCursors()
    return { status: 'local-failed', error }
  }
  resetPullCursors()

  // RPC'nin bilmediği tablolar outbox üzerinden; burada hata geri yüklemeyi
  // geri almaz ama görünür olur.
  let outboxTablesFailed = false
  await replaceOutboxTables(data).catch(e => {
    console.error('[backup:outbox-tables]', e)
    outboxTablesFailed = true
  })
  return { status: 'done', outboxTablesFailed }
}
