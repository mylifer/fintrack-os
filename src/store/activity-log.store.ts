'use client'

import { db } from '@/lib/db'
import { supabase } from '@/lib/supabase'
import { getUserId } from '@/lib/auth'
import { isLive } from '@/lib/sync/tombstone'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import type { ActivityLogEntry } from '@/types'

/* ────────────────────────────────────────────────────────────────────────
   İşlem Kaydı — OKUMA yolu (talep üzerine)

   transaction-history.store.ts ile aynı gerekçe: kayıt her yazmayla büyür,
   açılışta belleğe YÜKLENMEZ. Yalnız Ayarlar → İşlem Kaydı açıldığında son
   90 gün okunur. Yazma yolu: sync engine (recordActivity).
──────────────────────────────────────────────────────────────────────── */

export const ACTIVITY_RETENTION_DAYS = 90
/** Buluttan tek seferde okunan azami satır (panel en yeniden geriye gider). */
const CLOUD_LIMIT = 1000

const cutoffIso = (days = ACTIVITY_RETENTION_DAYS): string =>
  new Date(Date.now() - days * 86_400_000).toISOString()

/** 90 günden eski YEREL satırları siler. Buluttakilere dokunmaz (başka
 *  cihazların kaydı); panel zaten yalnız son 90 günü okur. Sessizdir. */
export async function pruneActivityLog(): Promise<number> {
  try {
    return await db.activityLog.where('at').below(cutoffIso()).delete()
  } catch (err) {
    console.error('[activity-log:prune]', err)
    return 0
  }
}

/** Son 90 günün kaydı — en yenisi başta, aktif çalışma alanına göre süzülmüş.
 *  Bulut hatası / çevrimdışı / tablo henüz yok (0030 uygulanmamış) →
 *  sessizce yalnız yerel satırlarla devam edilir. */
export async function loadActivityLog(): Promise<ActivityLogEntry[]> {
  const since = cutoffIso()
  await pruneActivityLog()

  const byId = new Map<string, ActivityLogEntry>()
  for (const row of await db.activityLog.where('at').aboveOrEqual(since).toArray()) {
    byId.set(row.id, row)
  }

  try {
    const userId = await getUserId()
    if (userId) {
      const { data, error } = await supabase
        .from('activity_log')
        .select('*')
        .gte('at', since)
        .order('at', { ascending: false })
        .limit(CLOUD_LIMIT)
      if (error) throw error
      const cloud = ((data ?? []) as Array<ActivityLogEntry & { user_id?: string }>)
        .map(({ user_id, ...row }) => { void user_id; return row as ActivityLogEntry })
      if (cloud.length) {
        await db.activityLog.bulkPut(cloud)
        for (const row of cloud) byId.set(row.id, row)
      }
    }
  } catch (err) {
    console.error('[activity-log:load]', err)
  }

  return [...byId.values()]
    .filter(isLive)
    .filter(rowInActiveWorkspace)
    .sort((a, b) => b.at.localeCompare(a.at))
}
