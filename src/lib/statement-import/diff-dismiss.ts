'use client'

import { useCallback, useSyncExternalStore } from 'react'

/* Fark açıklamasında kullanıcının "Bu değil" dediği olası nedenler. Cihaza
   özel bir görünüm tercihi (kayıtlara dokunmaz): localStorage'da hesap +
   ekstre tarihi anahtarıyla tutulur. Yeni ekstre gelince anahtar değişir,
   eski tercihler en eskiden silinir. */

const STORAGE = 'fintrack:diff-dismissed'
const MAX_KEYS = 40
const EMPTY: readonly string[] = []

type Data = Record<string, string[]>
let cache: Data | null = null
const listeners = new Set<() => void>()

function read(): Data {
  if (cache) return cache
  try {
    const raw = typeof window === 'undefined' ? null : localStorage.getItem(STORAGE)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Data) : {}
  } catch {
    cache = {}
  }
  return cache
}

function write(next: Data) {
  const keys = Object.keys(next)
  if (keys.length > MAX_KEYS) for (const k of keys.slice(0, keys.length - MAX_KEYS)) delete next[k]
  cache = next
  try { localStorage.setItem(STORAGE, JSON.stringify(next)) } catch { /* özel mod: yalnız bu oturumda */ }
  for (const l of listeners) l()
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

export function diffDismissKey(accountId: string, kind: string, date: string) {
  return `${accountId}|${kind}|${date}`
}

/** Bu ekstre için gizlenen neden kimlikleri ve değiştirme işlevleri. `key`
 *  null ise gizleme kapalıdır (onay ekranı). */
export function useDismissedCauses(key: string | null) {
  const ids = useSyncExternalStore(
    subscribe,
    () => (key ? read()[key] ?? EMPTY : EMPTY),
    () => EMPTY,
  )
  const dismiss = useCallback((id: string) => {
    if (!key) return
    const cur = read()
    const list = cur[key] ?? []
    if (list.includes(id)) return
    const next = { ...cur }
    delete next[key] // en yeni sona: eski anahtarlar önce silinir
    next[key] = [...list, id]
    write(next)
  }, [key])
  const restore = useCallback(() => {
    if (!key) return
    const next = { ...read() }
    delete next[key]
    write(next)
  }, [key])
  return { ids, dismiss, restore }
}
