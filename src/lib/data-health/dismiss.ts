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
  regroupCache = null
  ignoreCache = null
}

/* ── "Taksit değil" (Tek çekim girilmiş taksitler) ──────────────────────
   Kullanıcının taksit olmadığını söylediği kart + işyeri ikilileri
   (`regroupIgnoreKey`). Aday listesinden ve başlıktaki sayıdan kalıcı
   olarak çıkar; cihaza özeldir, kayıtlara dokunmaz. */

const REGROUP_STORAGE = 'fintrack:regroup-ignored'
let regroupCache: readonly string[] | null = null

function readRegroup(): readonly string[] {
  if (regroupCache) return regroupCache
  try {
    const raw = typeof window === 'undefined' ? null : localStorage.getItem(REGROUP_STORAGE)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    regroupCache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : EMPTY
  } catch {
    regroupCache = EMPTY
  }
  return regroupCache
}

function writeRegroup(next: readonly string[]) {
  regroupCache = next.slice(-MAX_IDS)
  try { localStorage.setItem(REGROUP_STORAGE, JSON.stringify(regroupCache)) } catch { /* yalnız bu oturumda */ }
  for (const l of listeners) l()
}

export function ignoreRegroup(key: string) {
  writeRegroup([...new Set([...readRegroup(), key])])
}

export function clearRegroupIgnored() {
  writeRegroup(EMPTY)
}

export function useRegroupIgnored(): readonly string[] {
  return useSyncExternalStore(subscribe, readRegroup, () => EMPTY)
}

/* ── "Sorun değil" (tek tek bulgu) ──────────────────────────────────────
   Kullanıcının bulgu bulgu "bu sorun değil" dediği kayıtlar (`check:key`,
   bkz. scan.ts findingId). Başlıktaki toptan gizlemeden farkı: kalıcıdır —
   bulgu Veri sağlığı listelerinden, "Onar"dan ve başlıktaki sayıdan çıkar,
   yeniden çıkmaz. Kayıtlara dokunmaz; cihaza özeldir. Kaybolan bulguların
   kimlikleri silinmez: tarama alan değişince eksik görünebilir (Tüm alanlar). */

const IGNORE_STORAGE = 'fintrack:health-ignored'
const MAX_IGNORED = 2000
let ignoreCache: readonly string[] | null = null

function readIgnored(): readonly string[] {
  if (ignoreCache) return ignoreCache
  try {
    const raw = typeof window === 'undefined' ? null : localStorage.getItem(IGNORE_STORAGE)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    ignoreCache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : EMPTY
  } catch {
    ignoreCache = EMPTY
  }
  return ignoreCache
}

function writeIgnored(next: readonly string[]) {
  ignoreCache = next.slice(-MAX_IGNORED)
  try { localStorage.setItem(IGNORE_STORAGE, JSON.stringify(ignoreCache)) } catch { /* yalnız bu oturumda */ }
  for (const l of listeners) l()
}

/** Bulgu kimliği: kontrol + kontrol içindeki anahtar. */
export const healthId = (check: string, key: string) => `${check}:${key}`

/** Bulguları "sorun değil" diye kalıcı gizler. */
export function ignoreFindings(ids: readonly string[]) {
  writeIgnored([...new Set([...readIgnored(), ...ids])])
}

/** Verilen bulguları yeniden gösterir. */
export function unignoreFindings(ids: readonly string[]) {
  const drop = new Set(ids)
  writeIgnored(readIgnored().filter(id => !drop.has(id)))
}

export function useHealthIgnored(): readonly string[] {
  return useSyncExternalStore(subscribe, readIgnored, () => EMPTY)
}
