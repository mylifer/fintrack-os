'use client'

import { type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogClose,
} from '@/components/ui/dialog'
import { XIcon } from 'lucide-react'

interface ModalProps {
  open:     boolean
  onClose:  () => void
  title?:   string
  children: ReactNode
  size?:    'sm' | 'md' | 'lg'
}

// Masaüstünde dar pencere sıkışık görünüyordu: geniş ekranda bir kademe daha açılır.
const sizeClass = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-xl lg:max-w-2xl',
  lg: 'sm:max-w-2xl lg:max-w-4xl',
}

export function Modal({ open, onClose, title, children, size = 'md' }: ModalProps) {
  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn('gap-0 p-0 max-h-[90vh] flex flex-col', sizeClass[size])}
      >
        {title && (
          <DialogHeader className="flex-row items-center justify-between px-6 py-5 border-b border-border/30 flex-shrink-0">
            <DialogTitle className="text-base font-semibold text-foreground">
              {title}
            </DialogTitle>
            {/* onClick verilmez: DialogClose zaten onOpenChange(false) → onClose
                çağırır; ikisi birden onClose'u iki kez tetikliyordu. */}
            <DialogClose
              className="w-8 h-8 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              aria-label="Kapat"
            >
              <XIcon className="size-4" />
            </DialogClose>
          </DialogHeader>
        )}
        {/* overflow-y:auto tek başına x eksenini de kaydırılabilir yapar; telefonda
            pencere içeriği sağa sola yüzmesin (kullanıcı, Ara 2026). */}
        <div className="p-6 overflow-y-auto overflow-x-hidden overscroll-contain min-h-0 flex-1">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  )
}
