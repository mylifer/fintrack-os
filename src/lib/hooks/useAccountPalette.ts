'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { usePrivacyStore } from '@/store/privacy.store'
import { getBankBrand, resolveAccountIcon } from '@/components/accounts/AccountAvatar'
import { buildPalette, extractDominant } from '@/lib/colors/palette'

/* ── Hesabın renk paleti (banka logosundan) ─────────────────────────────────
   Hesap detayındaki widget'lar bu paletle boyanır. Logo, avatarın gösterdiği
   görselin AYNISIDIR (resolveAccountIcon): kendi ikonu → uygulamayla gelen
   banka logosu → banka favicon'u.

   Maliyet: logo bir kez 48×48'lik görünmez bir tuvale çizilir ve pikselleri
   sayılır (milisaniyeler). Sonuç bellekte ve localStorage'da logonun adresine
   göre saklanır; aynı logo bir daha okunmaz. İkon değişince ya da yeni banka
   eklenince adres değişir → palet kendiliğinden yeniden çıkarılır.

   Görsel okunamazsa (başka siteden gelen ve izin vermeyen favicon, bozuk
   adres) ya da logoda renk yoksa palet bankanın bilinen renginden, o da
   yoksa hesabın renginden üretilir. */

const VERSION = 1
const LS_PREFIX = `fintrack-palette-v${VERSION}:`
const SIZE = 48

const cache = new Map<string, string[]>()
const pending = new Set<string>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(l => l())
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }

/** Uzun data: adreslerini kısa anahtara çevir (localStorage anahtarı için). */
function keyOf(src: string): string {
  if (src.length <= 200) return src
  let h = 5381
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0
  return `h${(h >>> 0).toString(36)}:${src.length}`
}

function readStored(key: string): string[] | null {
  try {
    const v = localStorage.getItem(LS_PREFIX + key)
    const arr = v ? JSON.parse(v) : null
    return Array.isArray(arr) && arr.every(x => typeof x === 'string') ? arr : null
  } catch { return null }
}

function extractFrom(src: string): Promise<string[]> {
  return new Promise(resolve => {
    const img = new Image()
    // Başka siteden gelen görsel izin vermezse tuval "kirlenir" ve okunamaz;
    // getImageData hata atar → boş liste (yedek renklere düşülür).
    if (!src.startsWith('data:') && !src.startsWith('/')) img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = SIZE; c.height = SIZE
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve([])
        ctx.drawImage(img, 0, 0, SIZE, SIZE)
        resolve(extractDominant(ctx.getImageData(0, 0, SIZE, SIZE).data))
      } catch { resolve([]) }
    }
    img.onerror = () => resolve([])
    img.src = src
  })
}

function load(key: string, src: string) {
  if (cache.has(key) || pending.has(key)) return
  const stored = readStored(key)
  if (stored) { cache.set(key, stored); notify(); return }
  pending.add(key)
  extractFrom(src).then(colors => {
    pending.delete(key)
    cache.set(key, colors)
    try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(colors)) } catch { /* dolu: yalnız bellekte */ }
    notify()
  })
}

/** Hesabın widget paleti: ilk renk ana renk, sonrakiler sırayla yardımcılar. */
export function useAccountPalette(
  account: { name: string; color: string; icon?: string }, count = 6,
): string[] {
  const onlineLogos = usePrivacyStore(s => s.onlineLogos)
  const src = resolveAccountIcon(account, onlineLogos).src
  const key = src ? keyOf(src) : null

  useEffect(() => { if (key && src) load(key, src) }, [key, src])

  const extracted = useSyncExternalStore(
    subscribe,
    () => (key ? cache.get(key) : undefined),
    () => undefined,
  )

  const brandColor = getBankBrand(account.name)?.color
  return useMemo(() => {
    const seeds = extracted && extracted.length > 0
      ? extracted
      : [brandColor, account.color].filter((c): c is string => !!c)
    return buildPalette(seeds, count)
  }, [extracted, brandColor, account.color, count])
}
