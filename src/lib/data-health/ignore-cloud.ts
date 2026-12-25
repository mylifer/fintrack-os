/* ── "Sorun değil" kararları: cihaz ↔ bulut ─────────────────────────────────
   Karar önce cihaza yazılır (dismiss.ts; çevrimdışı da çalışır), sonra
   public.health_ignored'a (0042). Birleştirme satır satırdır: aynı bulgu için
   en son verilen karar kazanır. Tablo yoksa, çevrimdışıysa ya da giriş yoksa
   her şey sessizce cihazda kalır. iPhone uygulaması aynı tabloyu okur. */

export interface Decision { on: boolean; at: string }
export type Decisions = Record<string, Decision>
export interface CloudDecision { id: string; ignored: boolean; updatedAt: string }

/** Bulut eşitlemesinden önce verilmiş kararların damgası: buluttaki her açık karar bunu yener. */
export const LEGACY_AT = '1970-01-01T00:00:00.000Z'

const TABLE = 'health_ignored'
const PAGE = 1000
const MAX_ID = 400
const ms = (iso: string) => Date.parse(iso) || 0

/** Cihazdaki ve buluttaki kararları birleştirir (saf). `push`: buluta gidecek kimlikler. */
export function mergeDecisions(local: Decisions, cloud: readonly CloudDecision[]): { merged: Decisions; push: string[] } {
  const merged: Decisions = { ...local }
  const inCloud = new Map(cloud.map(r => [r.id, r]))
  for (const r of cloud) {
    const l = local[r.id]
    if (!l || ms(r.updatedAt) > ms(l.at)) merged[r.id] = { on: r.ignored, at: r.updatedAt }
  }
  const push = Object.keys(local).filter(id => {
    const c = inCloud.get(id)
    return id.length <= MAX_ID && (!c || ms(local[id].at) > ms(c.updatedAt))
  })
  return { merged, push }
}

// Supabase istemcisi yalnız bulutla konuşulurken yüklenir (testler yapılandırmasız çalışsın)
async function client() {
  const [{ supabase }, { getUserId }] = await Promise.all([import('@/lib/supabase'), import('@/lib/auth')])
  return { supabase, uid: await getUserId() }
}

export async function currentUserId(): Promise<string | undefined> {
  try { return (await client()).uid } catch { return undefined }
}

/** Buluttaki bütün kararlar; okunamazsa null (eksik liste asla dönmez). */
export async function pullDecisions(): Promise<{ uid: string; rows: CloudDecision[] } | null> {
  try {
    const { supabase, uid } = await client()
    if (!uid) return null
    const rows: CloudDecision[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from(TABLE).select('id, ignored, updatedAt').order('id').range(from, from + PAGE - 1)
      if (error) return null
      rows.push(...((data ?? []) as CloudDecision[]))
      if ((data ?? []).length < PAGE) return { uid, rows }
    }
  } catch {
    return null
  }
}

export async function pushDecisions(uid: string, ids: readonly string[], all: Decisions): Promise<void> {
  try {
    const { supabase } = await client()
    for (let i = 0; i < ids.length; i += 500) {
      const rows = ids.slice(i, i + 500).map(id => ({ user_id: uid, id, ignored: all[id].on, updatedAt: all[id].at }))
      const { error } = await supabase.from(TABLE).upsert(rows, { onConflict: 'user_id,id' })
      if (error) return // sonraki eşitlemede yeniden denenir
    }
  } catch { /* çevrimdışı: sonraki eşitlemede */ }
}
