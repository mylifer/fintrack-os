'use client'

import { useEffect } from 'react'
import dynamic from 'next/dynamic'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useCommandPalette } from './useCommandPalette'

/* ── Genel arama / komut paleti (Ctrl+K · ⌘K) ────────────────────────────
   (main) layout'una bir kez takılır. Kabuk (kısayol + pencere) her sayfada
   durur; arama gövdesi (PaletteBody: store'lar, globalSearch, ikonlar) ilk
   açılışta yüklenir — kapalıyken hiçbir sayfanın açılış paketinde değil. */

const PaletteBody = dynamic(() => import('./PaletteBody'), { ssr: false })

export function CommandPalette() {
  const open    = useCommandPalette(s => s.open)
  const setOpen = useCommandPalette(s => s.setOpen)

  // Genel kısayol: Ctrl+K / ⌘K aç-kapa. Yazı alanındayken de çalışır
  // (tarayıcının Ctrl+K'sı adres çubuğu aramasıdır; burada bilinçli eziliyor).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        useCommandPalette.getState().toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/50 print:hidden data-open:animate-in data-open:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={[
            'fixed z-[60] inset-x-0 top-0 mx-auto w-full sm:top-[12vh] sm:max-w-xl print:hidden',
            'flex flex-col max-h-[85dvh] sm:max-h-[70vh]',
            'bg-background border border-border shadow-xl rounded-b-2xl sm:rounded-2xl outline-none overflow-hidden',
            'data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-4 duration-150',
          ].join(' ')}
        >
          <DialogPrimitive.Title className="sr-only">Genel arama</DialogPrimitive.Title>
          {open && <PaletteBody onClose={() => setOpen(false)} />}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

