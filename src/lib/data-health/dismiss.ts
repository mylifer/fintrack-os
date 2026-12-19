'use client'

import { useSyncExternalStore } from 'react'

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

/** Testler için önbelleği sıfırlar. */
export function _resetHealthDismissCache() {
  cache = null
}
