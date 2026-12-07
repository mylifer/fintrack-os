'use client'

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

/* Grafik tooltip'ini sayfanın en üstüne (document.body) taşır.

   Yatırımlar'daki fiyat grafiği `overflow-hidden` bir kartın, kapanan
   pozisyonlarda ayrıca yatay kaydırmalı bir tablonun içinde. Tooltip grafikten
   uzun olduğu için alttan kesiliyordu (kullanıcı, Ara 2026). Kesen kapsayıcıları
   tek tek açmak kartların köşelerini ve kaydırmayı bozardı; bunun yerine kutu
   kapsayıcıların dışında, pencereye göre sabit konumla çizilir.

   Konum recharts'ın imleç koordinatından (grafiğe göre) ve grafik kutusunun
   pencere konumundan HESAPLANIR — recharts'ın kendi yerleşimine bağlı değil,
   bu yüzden useLayoutEffect yeterli (useKeepInViewport'taki sorun burada yok).
   Kutu imlecin sağında açılır, sığmazsa solunda; dikeyde imlece ortalanır ve
   pencere içinde tutulur. */
const GAP = 14
const EDGE = 8

export function PortalTooltip({ anchor, x, y, children }: {
  anchor: RefObject<HTMLElement | null>
  x: number
  y: number
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = box.current
    const a = anchor.current
    if (!el || !a) return
    const place = () => {
      const r = a.getBoundingClientRect()
      const w = el.offsetWidth, h = el.offsetHeight
      const cx = r.left + x, cy = r.top + y
      let left = cx + GAP
      if (left + w > window.innerWidth - EDGE) left = cx - GAP - w
      left = Math.max(EDGE, left)
      const top = Math.min(Math.max(EDGE, cy - h / 2), window.innerHeight - EDGE - h)
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(EDGE, top))}px)`
      el.style.visibility = 'visible'
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  })

  if (typeof document === 'undefined') return null
  return createPortal(
    <div
      ref={box}
      data-testid="portal-tooltip"
      style={{ position: 'fixed', left: 0, top: 0, zIndex: 70, pointerEvents: 'none', visibility: 'hidden' }}
    >
      {children}
    </div>,
    document.body,
  )
}
