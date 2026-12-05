'use client'

import { useEffect, useRef, type RefObject } from 'react'

/* ── Esc ile kapanma: Radix dışındaki kendi katmanlarımız ───────────────────
   Kural (AGENTS.md): her pencere, panel, açılır menü Esc ile kapanır.
   Radix Dialog / AlertDialog / Popover / Select bunu zaten yapar (ortak
   DialogContent Esc'i engellemez). Kendi yazdığımız katmanlar bu kancayı
   kullanır:

     useEscapeKey(open, () => setOpen(false), panelRef)

   • Tek bir dinleyici ve yığın: iç içe açık katmanlarda yalnız EN ÜSTTEKİ
     kapanır (en son açılan).
   • Dinleyici window'da, yakalama evresinde — Radix'in document dinleyicisinden
     ÖNCE çalışır. Böylece Radix penceresinin İÇİNDEKİ kendi açılır menümüz
     (ör. kategori penceresindeki ikon seçici) önce kendisi kapanır, pencere
     açık kalır.
   • Katmanımızın ÜSTÜNDE açık bir Radix katmanı varsa (ör. panelden açılan
     onay penceresi, açık bir seçim listesi) dokunulmaz: Esc onu kapatır.
   • Karar verilince event.preventDefault(): aynı tuş başka bir şeyi kapatmaz. */

interface Entry { ref?: RefObject<HTMLElement | null>; close: () => void }

const stack: Entry[] = []
let listening = false

const RADIX_LAYERS = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[data-radix-popper-content-wrapper]',
].join(',')

/** Katmanın üstünde (onu içermeyen) açık bir Radix katmanı var mı? */
function radixLayerAbove(el: HTMLElement | null | undefined): boolean {
  for (const layer of document.querySelectorAll(RADIX_LAYERS)) {
    if (el && (layer === el || layer.contains(el) || el.contains(layer))) continue
    return true
  }
  return false
}

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
  const top = stack.at(-1)
  if (!top || radixLayerAbove(top.ref?.current)) return
  e.preventDefault()
  top.close()
}

export function useEscapeKey(
  active: boolean,
  onEscape: () => void,
  ref?: RefObject<HTMLElement | null>,
): void {
  // Her render'da güncel kapatma işlevi; yığındaki yer açılış sırasına göre kalır
  const latest = useRef(onEscape)
  useEffect(() => { latest.current = onEscape })

  useEffect(() => {
    if (!active) return
    const entry: Entry = { ref, close: () => latest.current() }
    stack.push(entry)
    if (!listening) { window.addEventListener('keydown', onKey, true); listening = true }
    return () => {
      const i = stack.indexOf(entry)
      if (i >= 0) stack.splice(i, 1)
      if (stack.length === 0 && listening) { window.removeEventListener('keydown', onKey, true); listening = false }
    }
  }, [active, ref])
}
