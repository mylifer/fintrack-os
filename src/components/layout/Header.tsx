'use client'

import type { ReactNode } from 'react'
import { useWorkspaceStore, selectActiveReadOnly } from '@/store'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { PrivacyToggle } from '@/components/layout/PrivacyToggle'
import { DataHealthPill } from '@/components/layout/DataHealthPill'

interface HeaderProps {
  title: string
  action?: {
    label: string
    onClick: () => void
    /** Kayıt eklemeyen düğme (ör. deneme): "+" yok, salt okumada da görünür */
    plain?: boolean
  }
  /** Başlık satırının ALTINDA, aynı yapışkan şeridin içinde duran alan
   *  (ör. Ayarlar'ın mobil bölüm gezintisi). Yapışkanlığı Header'dan
   *  devraldığı için sayfanın kendi sabit sayı hesabı gerekmez. */
  below?: ReactNode
}

export function Header({ title, action, below }: HeaderProps) {
  // Salt okuma alanında (0028) ekleme düğmeleri gösterilmez — yalnız ipucu;
  // kilit yerel yazma katmanında (sync/engine) ve sunucuda.
  const readOnly  = useWorkspaceStore(selectActiveReadOnly)

  return (
    <header className="flex flex-col border-b border-border bg-background sticky top-[var(--safe-top)] z-30">
      <div className="flex items-center justify-between px-6 py-5">
        <h1 className="text-base font-semibold text-foreground">{title}</h1>

        <div className="flex items-center gap-2 print:hidden">
          {/* Gizlilik ve bildirim mobilde üst çubukta (MobileTopBar): Header'ı
              olmayan sayfalarda da görünsünler ve telefonda aynı düğme iki kez
              çıkmasın. Masaüstünde yeri burası. */}
          <div className="hidden lg:flex items-center gap-2">
            {/* Veri sağlığı işareti: sorun yokken görünmez */}
            <DataHealthPill />
            <PrivacyToggle className="w-9 h-9 rounded-xl" />
            <NotificationBell />
          </div>
          {/* h-11 (44px) dokunmatikte; masaüstünde eski h-9 yoğunluğu korunur. */}
          {action && (action.plain || !readOnly) && (
            <button
              onClick={action.onClick}
              className="flex items-center gap-1.5 px-4 h-11 lg:h-9 rounded-xl whitespace-nowrap bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
            >
              {!action.plain && <span className="text-base leading-none">+</span>}
              {action.label}
            </button>
          )}
        </div>
      </div>
      {below}
    </header>
  )
}
