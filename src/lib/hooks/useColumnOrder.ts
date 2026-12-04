'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'

/* ── Hesap detayı sütun sırası ───────────────────────────────────────────────
   Kullanıcı sütun başlığını sürükleyip bırakarak sırayı değiştirir. Sıra her
   liste stili için ayrı ve bu tarayıcıda hatırlanır. Kayıtlı sıra varsayılanla
   uzlaştırılır: bilinmeyen sütun atılır, yeni eklenen sütun varsayılandaki yerine girer. */

const EVENT = 'fintrack:columnOrder'
const keyOf = (scope: string) => `fintrack:columnOrder:${scope}`

export function reconcileOrder<T extends string>(stored: readonly string[], defaults: readonly T[]): T[] {
  const known = new Set<string>(defaults)
  const seen = new Set<string>()
  const out: T[] = []
  for (const id of stored) {
    if (known.has(id) && !seen.has(id)) { out.push(id as T); seen.add(id) }
  }
  // Kayıtta olmayan (sonradan eklenmiş) sütun, varsayılandaki yerine — kendinden
  // önce gelen en yakın sütunun hemen arkasına — yerleşir.
  defaults.forEach((id, i) => {
    if (seen.has(id)) return
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(defaults[j])
      if (k >= 0) { at = k + 1; break }
    }
    out.splice(at, 0, id)
    seen.add(id)
  })
  return out
}

/** `from` sütununu `to` sütununun önüne (`after` ise arkasına) taşır. */
export function moveColumn<T extends string>(order: readonly T[], from: T, to: T, after: boolean): T[] {
  if (from === to) return [...order]
  const rest = order.filter(id => id !== from)
  const i = rest.indexOf(to)
  if (i < 0) return [...order]
  rest.splice(after ? i + 1 : i, 0, from)
  return rest
}

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}

export function useColumnOrder<T extends string>(scope: string, defaults: readonly T[]): [T[], (next: T[] | null) => void] {
  // Ham metin üzerinden abone olunur: useSyncExternalStore her çağrıda aynı
  // değeri görmeli, yeni dizi üretmek sonsuz render'a yol açar.
  const raw = useSyncExternalStore(
    subscribe,
    () => { try { return window.localStorage.getItem(keyOf(scope)) ?? '' } catch { return '' } },
    () => '',
  )
  const order = useMemo(() => {
    let stored: string[] = []
    try { const v = raw ? JSON.parse(raw) : []; if (Array.isArray(v)) stored = v.filter((x): x is string => typeof x === 'string') } catch { /* bozuk kayıt: varsayılan */ }
    return reconcileOrder(stored, defaults)
  }, [raw, defaults])
  const set = useCallback((next: T[] | null) => {
    try {
      if (next) window.localStorage.setItem(keyOf(scope), JSON.stringify(next))
      else window.localStorage.removeItem(keyOf(scope))
    } catch { /* gizli pencere: yalnız bu oturum */ }
    window.dispatchEvent(new Event(EVENT))
  }, [scope])
  return [order, set]
}
