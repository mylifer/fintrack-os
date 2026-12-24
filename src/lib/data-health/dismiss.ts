'use client'

import { useSyncExternalStore } from 'react'
import { LEGACY_AT, currentUserId, mergeDecisions, pullDecisions, pushDecisions, type Decisions } from './ignore-cloud'
import { STORAGE_CLEARED_EVENT } from '@/lib/storage-cleared'

/* Veri sağlığı işaretinde kullanıcının "başlıkta gösterme" dediği bulgular.
   Cihaza özel bir görünüm tercihi (kayıtlara dokunmaz): localStorage'da
   bulgu kimlikleri (`check:key`) tutulur. Gizlenmiş bulgu taramada yine
   görünür; yalnız başlıktaki sayıya girmez. Yeni bulgu çıkınca işaret geri
   gelir. Kaybolan bulguların kimlikleri her gizlemede ayıklanır. */

const STORAGE = 'fintrack:health-dismissed'
const MAX_IDS = 500
const EMPTY: readonly string[] = []

let cache: readonly string[] | null = null
const listeners = new Set<() => void>()

function read(): readonly string[] {
  if (cache) return cache
  try {
    const raw = typeof window === 'undefined' ? null : localStorage.getItem(STORAGE)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    cache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : EMPTY
  } catch {
    cache = EMPTY
  }
  return cache
}

function write(next: readonly string[]) {
  cache = next.slice(-MAX_IDS)
  try { localStorage.setItem(STORAGE, JSON.stringify(cache)) } catch { /* özel mod: yalnız bu oturumda */ }
  for (const l of listeners) l()
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

/** Verilen bulguları gizler; listede artık olmayan eski kimlikler atılır. */
export function dismissHealthFindings(ids: readonly string[]) {
  write([...new Set(ids)])
}

/** Gizlenenleri yeniden gösterir. */
export function clearHealthDismissed() {
  write(EMPTY)
}

export function useHealthDismissed(): readonly string[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY)
}

/** Bellekteki kopyaları atar; sonraki okuma depodan gelir. */
export function _resetHealthDismissCache() {
  cache = null
  decisions = null
  regroupCache = null
  ignoreCache = null
}

/* ── Kalıcı kararlar: "Sorun değil" ve "Taksit değil" ───────────────────
   "Sorun değil": kullanıcının bulgu bulgu "bu sorun değil" dediği kayıtlar
   (`check:key`, bkz. scan.ts findingId). Başlıktaki toptan gizlemeden farkı:
   kalıcıdır; bulgu listelerden, "Onar"dan ve başlıktaki sayıdan çıkar.
   "Taksit değil": taksit olmadığı söylenen kart + işyeri ikilileri
   (`regroupIgnoreKey`), kararlarda `taksit-degil:` önekiyle durur.

   Kayıtlara dokunmaz. Karar cihaza yazılır ve bulutla eşitlenir
   (ignore-cloud.ts): bir cihazda gizlenen öbüründe de gizlidir. "Yeniden
   göster" de bir karardır (`on: false`), silinmez; yoksa öbür cihaz eskisini
   geri yazardı. */

const DECISIONS_STORAGE = 'fintrack:health-decisions'
// Eşitlemeden önceki kayıtlar (yalnız okunur; kararlara bir kez taşınır)
const IGNORE_STORAGE = 'fintrack:health-ignored'
const REGROUP_STORAGE = 'fintrack:regroup-ignored'
const REGROUP_PREFIX = 'taksit-degil:'

let decisions: Decisions | null = null
let regroupCache: readonly string[] | null = null
let ignoreCache: readonly string[] | null = null

function readList(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function readDecisions(): Decisions {
  if (decisions) return decisions
  if (typeof window === 'undefined') return {}
  const out: Decisions = {}
  for (const id of readList(IGNORE_STORAGE)) out[id] = { on: true, at: LEGACY_AT }
  for (const key of readList(REGROUP_STORAGE)) out[REGROUP_PREFIX + key] = { on: true, at: LEGACY_AT }
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DECISIONS_STORAGE) ?? 'null')
    if (parsed && typeof parsed === 'object') {
      for (const [id, d] of Object.entries(parsed as Decisions)) {
        if (typeof d?.on === 'boolean' && typeof d.at === 'string') out[id] = { on: d.on, at: d.at }
      }
    }
  } catch { /* bozuk kayıt: eski listelerle devam */ }
  return (decisions = out)
}

function writeDecisions(next: Decisions) {
  decisions = next
  regroupCache = null
  ignoreCache = null
  try { localStorage.setItem(DECISIONS_STORAGE, JSON.stringify(next)) } catch { /* yalnız bu oturumda */ }
  for (const l of listeners) l()
}

const activeIds = () => Object.entries(readDecisions()).filter(([, d]) => d.on).map(([id]) => id)
const readRegroup = () => (regroupCache ??= activeIds().filter(id => id.startsWith(REGROUP_PREFIX)).map(id => id.slice(REGROUP_PREFIX.length)))
const readIgnored = () => (ignoreCache ??= activeIds().filter(id => !id.startsWith(REGROUP_PREFIX)))

/** Yeni karar öncekinden her zaman yenidir: önceki karar saati ileri bir cihazda
 *  verildiyse damgası onun 1 ms sonrası olur, yoksa birleştirmede eskisi kazanırdı. */
function decide(ids: readonly string[], on: boolean) {
  const prev = readDecisions(), now = Date.now()
  const at = (id: string) => new Date(Math.max(now, (Date.parse(prev[id]?.at ?? '') || 0) + 1)).toISOString()
  writeDecisions({ ...prev, ...Object.fromEntries(ids.map(id => [id, { on, at: at(id) }])) })
  void syncHealthDecisions()
}

/** "Tüm verileri sil": buluttakiler silindi, cihazdakiler geri yazılmasın. */
export function clearHealthDecisions() {
  try {
    localStorage.removeItem(IGNORE_STORAGE)
    localStorage.removeItem(REGROUP_STORAGE)
  } catch { /* yok say */ }
  writeDecisions({})
}

let syncing: Promise<void> | null = null
let again = false
/** Tarayıcı deposu kaç kez temizlendi (çıkış, hesap değişimi) */
let cleared = 0

// Depo temizlenince bellekteki kopya da gider: önceki hesabın kararları yeni
// hesabın buluttaki listesine yazılmasın. Süren eşitleme de sonucunu yazmaz.
if (typeof window !== 'undefined') window.addEventListener?.(STORAGE_CLEARED_EVENT, () => {
  cleared++
  _resetHealthDismissCache()
  for (const l of listeners) l()
})

/** Kararları bulutla eşitler. Eşitleme sürerken verilen karar bir tur daha döndürür. */
export function syncHealthDecisions(): Promise<void> {
  if (syncing) { again = true; return syncing }
  syncing = (async () => {
    do {
      again = false
      const epoch = cleared
      const cloud = await pullDecisions()
      if (!cloud) return
      // Beklerken çıkış yapıldıysa ya da kullanıcı değiştiyse hiçbir şey yazılmaz
      if (await currentUserId() !== cloud.uid || epoch !== cleared) return
      const local = readDecisions()
      const { merged, push } = mergeDecisions(local, cloud.rows)
      if (JSON.stringify(merged) !== JSON.stringify(local)) writeDecisions(merged)
      if (push.length) await pushDecisions(cloud.uid, push, merged)
    } while (again)
  })().finally(() => { syncing = null })
  return syncing
}

export function ignoreRegroup(key: string) {
  decide([REGROUP_PREFIX + key], true)
}

export function clearRegroupIgnored() {
  decide(readRegroup().map(key => REGROUP_PREFIX + key), false)
}

export function useRegroupIgnored(): readonly string[] {
  return useSyncExternalStore(subscribe, readRegroup, () => EMPTY)
}

/** Bulgu kimliği: kontrol + kontrol içindeki anahtar. */
export const healthId = (check: string, key: string) => `${check}:${key}`

/** Bulguları "sorun değil" diye kalıcı gizler. */
export function ignoreFindings(ids: readonly string[]) {
  decide(ids, true)
}

/** Verilen bulguları yeniden gösterir. */
export function unignoreFindings(ids: readonly string[]) {
  decide(ids, false)
}

export function useHealthIgnored(): readonly string[] {
  return useSyncExternalStore(subscribe, readIgnored, () => EMPTY)
}
