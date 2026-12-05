'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { SIDEBAR_FAV_H_COOKIE } from '@/lib/sidebar-fav-height'

/* ── Sade kenar çubuğunun tarayıcıya özgü tercihleri ────────────────────────
   Favoriler ve daraltma durumu bu tarayıcıda (localStorage) tutulur. Sunucuda
   ve ilk karede "yok" sayılır; hidrasyondan sonra kayıtlı değer okunur.
   Erişim engelliyse (özel mod vb.) tercihler yalnızca bu oturumda geçerlidir. */

const FAV_KEY = 'fintrack-sidebar-favorites'
const MINI_KEY = 'fintrack-sidebar-collapsed'
const ACC_ORDER_KEY = 'fintrack-sidebar-account-order'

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
    if (e.key === FAV_KEY || e.key === MINI_KEY || e.key === ACC_ORDER_KEY) {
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

/** Favoriler bloğunun ölçülen boyunu hem sayfaya (--sb-fav-h) hem çereze
 *  yazar; bir sonraki açılışta sunucu yeri baştan bu boyda ayırır. */
let lastFavH: string | null = null
export function rememberFavoritesHeight(h: number) {
  const v = String(Math.round(h))
  if (v === lastFavH) return
  lastFavH = v
  document.documentElement.style.setProperty('--sb-fav-h', `${v}px`)
  document.cookie = `${SIDEBAR_FAV_H_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`
}

/** Hesaplar panelindeki elle verilmiş sıra (hesap id'leri). Hiç sürüklenmemişse
 *  `null`: hesaplar mağazadaki sırayla gelir. Listede olmayan (yeni) hesaplar
 *  kayıtlı sıranın sonuna, kendi aralarında mağaza sırasıyla eklenir. */
export function useAccountOrder() {
  const raw = useSyncExternalStore(subscribe, () => read(ACC_ORDER_KEY), serverNull)
  let order: string[] | null = null
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw)
      order = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : null
    } catch {
      order = null
    }
  }
  const setOrder = useCallback((next: string[]) => {
    write(ACC_ORDER_KEY, JSON.stringify(next))
  }, [])
  return { order, setOrder }
}

/** Kayıtlı sırayı uygular (bkz. useAccountOrder). */
export function applyOrder<T extends { id: string }>(items: readonly T[], order: readonly string[] | null): T[] {
  if (!order || order.length === 0) return [...items]
  const rank = new Map(order.map((id, i) => [id, i]))
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const ra = rank.get(a.item.id), rb = rank.get(b.item.id)
      if (ra !== undefined && rb !== undefined) return ra - rb
      if (ra !== undefined) return -1
      if (rb !== undefined) return 1
      return a.i - b.i
    })
    .map(x => x.item)
}

/** `from` öğesini `to`nun önüne ya da arkasına taşır. */
export function moveId(ids: readonly string[], from: string, to: string, after: boolean): string[] {
  if (from === to) return [...ids]
  const rest = ids.filter(id => id !== from)
  const at = rest.indexOf(to)
  if (at < 0) return [...ids]
  rest.splice(after ? at + 1 : at, 0, from)
  return rest
}

