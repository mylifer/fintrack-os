'use client'

import { useCallback, useRef } from 'react'

/* Kenar çubuğunda kayan hover vurgusu (kullanıcı seçimi B, Ara 2026; Mobbin
   müşteri listesindeki efekt). Her satırın kendi hover zemini yerine TEK bir
   yuvarlak kutu fare altındaki satıra yaylı bir geçişle kayar; menüden çıkınca
   söner.

   Kullanım: `const [nav, box] = useSlidingHover()`; kapsayıcıya `nav`,
   içindeki boş bir <div>'e `box` ref callback'i verilir; vurgulanacak satırlar `data-slide-row` taşır. Kapsayıcı
   `relative isolate` olmalı: kutu `-z-10` ile satır yazılarının ALTINDA çizilir.

   Konum React state'i olmadan doğrudan DOM'a yazılır (her fare hareketinde
   render gereksiz). Kutu kapsayıcının içeriğine göre konumlanır, kaydırınca
   satırla birlikte kayar. Yalnız fare: dokunmatikte hover yok. "Hareketi
   azalt" açıksa kutu kaymadan yerine geçer. */

const SLIDE = 'transform 320ms cubic-bezier(0.34,1.45,0.64,1), width 320ms cubic-bezier(0.34,1.45,0.64,1), height 320ms cubic-bezier(0.34,1.45,0.64,1), opacity 150ms ease-out'
const FADE = 'opacity 150ms ease-out'

export function useSlidingHover() {
  const box = useRef<HTMLDivElement | null>(null)
  const cleanup = useRef<(() => void) | null>(null)

  const highlight = useCallback((el: HTMLDivElement | null) => { box.current = el }, [])

  const container = useCallback((nav: HTMLElement | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!nav) return

    let shown = false
    let current: HTMLElement | null = null
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')

    const place = (row: HTMLElement) => {
      const hl = box.current
      if (!hl) return
      const n = nav.getBoundingClientRect(), r = row.getBoundingClientRect()
      const x = r.left - n.left + nav.scrollLeft, y = r.top - n.top + nav.scrollTop
      // İlk beliriş kaymasız: kutu yerinde açılır, sonraki satırlara kayar
      hl.style.transition = shown && !reduce.matches ? SLIDE : FADE
      hl.style.transform = `translate(${x}px, ${y}px)`
      hl.style.width = `${r.width}px`
      hl.style.height = `${r.height}px`
      hl.style.opacity = '1'
      shown = true
      current = row
    }
    const hide = () => {
      const hl = box.current
      if (hl) { hl.style.transition = FADE; hl.style.opacity = '0' }
      shown = false
      current = null
    }

    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const row = (e.target as Element | null)?.closest<HTMLElement>('[data-slide-row]')
      if (!row || !nav.contains(row)) { if (shown) hide(); return }
      if (row !== current) place(row)
    }
    const onLeave = (e: PointerEvent) => { if (e.pointerType === 'mouse') hide() }
    // Satır boyu değişirse (kenar çubuğu daralıp genişlerken) kutu ona uysun
    const ro = new ResizeObserver(() => { if (current) place(current) })
    ro.observe(nav)

    nav.addEventListener('pointerover', onOver)
    nav.addEventListener('pointerleave', onLeave)
    cleanup.current = () => {
      nav.removeEventListener('pointerover', onOver)
      nav.removeEventListener('pointerleave', onLeave)
      ro.disconnect()
    }
  }, [])

  return [container, highlight] as const
}
