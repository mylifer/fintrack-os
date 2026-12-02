'use client'

import { useCallback, useSyncExternalStore } from 'react'

/* ── Sade kenar çubuğunun tarayıcıya özgü tercihleri ────────────────────────
   Favoriler ve daraltma durumu bu tarayıcıda (localStorage) tutulur. Sunucuda
   ve ilk karede "yok" sayılır; hidrasyondan sonra kayıtlı değer okunur.
   Erişim engelliyse (özel mod vb.) tercihler yalnızca bu oturumda geçerlidir. */

const FAV_KEY = 'fintrack-sidebar-favorites'
const MINI_KEY = 'fintrack-sidebar-collapsed'

/** 'account:<id>' ya da 'budget:<id>' */
export type FavoriteKey = `${'account' | 'budget'}:${string}`

const listeners = new Set<() => void>()
const memory = new Map<string, string | null>()

function read(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null
  try {
    const v = window.localStorage.getItem(key)
    memory.set(key, v)
    return v
  } catch {
    return null
  }
}

function write(key: string, value: string) {
  memory.set(key, value)
  try {
    window.localStorage.setItem(key, value)
  } catch (err) {
    console.error('[sidebar-prefs:persist]', err)
  }
  listeners.forEach(l => l())
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  const onStorage = (e: StorageEvent) => {
    if (e.key === FAV_KEY || e.key === MINI_KEY) {
      memory.delete(e.key)
      cb()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

const serverNull = () => null

/** Kayıtlı favoriler; hiç kaydedilmemişse `null` (çağıran varsayılanı seçer). */
export function useFavorites() {
  const raw = useSyncExternalStore(subscribe, () => read(FAV_KEY), serverNull)

  let favorites: FavoriteKey[] | null = null
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw)
      favorites = Array.isArray(parsed) ? parsed.filter((x): x is FavoriteKey => typeof x === 'string') : []
    } catch {
      favorites = []
    }
  }

  const setFavorites = useCallback((next: FavoriteKey[]) => {
    write(FAV_KEY, JSON.stringify(next))
  }, [])

  return { favorites, setFavorites }
}

export function useCollapsed() {
  const raw = useSyncExternalStore(subscribe, () => read(MINI_KEY), serverNull)
  const collapsed = raw === '1'
  const setCollapsed = useCallback((v: boolean) => write(MINI_KEY, v ? '1' : '0'), [])
  return { collapsed, setCollapsed }
}
