'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/* ── Yumuşak yükseklik ────────────────────────────────────────────────────────
   İçeriğin boyu değişince (iskelet → gerçek veri, liste dolunca) kutu bir anda
   zıplamaz; eski boyundan yenisine kayarak geçer, altındaki kartlar da onunla
   birlikte akar.

   İki katman: dış kutu (canlandırılan yükseklik) > iç kutu (doğal boy,
   ResizeObserver ile izlenir). ResizeObserver çizimden ÖNCE haber verir; yeni
   boyun tek bir karesi bile görünmeden canlandırma eski boydan başlar.
   Canlandırma sürerken içerik kırpılır, bitince kırpma kalkar (ör. grafik
   ipucu kartın dışına taşabilsin). Hareket azaltma tercihinde kapalı.

   `className` iç kutuya gider; `gap-[inherit]` ile bir Card'ın satır aralığı
   korunabilir. */

const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const DURATION = 360

export function SmoothHeight({ children, className = '' }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const wrap = outer.current
    const content = inner.current
    if (!wrap || !content) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    let shown = content.getBoundingClientRect().height
    let anim: Animation | null = null

    const ro = new ResizeObserver(() => {
      const next = content.getBoundingClientRect().height
      if (Math.abs(next - shown) < 1) return
      // Sürmekte olan bir geçiş varsa o anki boyundan devam edilir.
      const from = anim ? wrap.getBoundingClientRect().height : shown
      anim?.cancel()
      shown = next
      wrap.style.overflow = 'clip'
      const a = wrap.animate(
        [{ height: `${from}px` }, { height: `${next}px` }],
        { duration: DURATION, easing: EASING },
      )
      anim = a
      a.onfinish = () => {
        if (anim !== a) return
        anim = null
        wrap.style.overflow = ''
      }
    })
    ro.observe(content)
    return () => { ro.disconnect(); anim?.cancel() }
  }, [])

  return (
    <div ref={outer} className="gap-[inherit]">
      <div ref={inner} className={className}>{children}</div>
    </div>
  )
}
