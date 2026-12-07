'use client'

import { useEffect, useState } from 'react'
import { Icon, IC } from '@/components/layout/sidebar/icons'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

/* ── Ayarlar bölüm gezintisi ─────────────────────────────────────────────
   Ayarlar sayfası uzun; her kart bir `<section id>` içinde durur. Bu liste tek
   kaynak: sayfa bölümleri bu kimliklerle işaretler, kenar çubuğu (iki varyant
   da) /settings açıkken ana menünün yerine bu listeyi bir "katman" olarak
   gösterir, mobilde de sayfanın başında yatay çipler olarak çıkar. */

export const SETTINGS_SECTIONS = [
  { id: 'uygulama',          label: 'Uygulama',          icon: IC.info },
  { id: 'hesap',             label: 'Hesap',             icon: IC.user },
  { id: 'gizlilik',          label: 'Gizlilik',          icon: IC.lock },
  { id: 'bildirimler',       label: 'Bildirimler',       icon: IC.bell },
  { id: 'gorunum',           label: 'Görünüm',           icon: IC.swatch },
  { id: 'islem-kurallari',   label: 'İşlem Kuralları',   icon: IC.bolt },
  { id: 'fon-stopaji',       label: 'Fon Stopajı',       icon: IC.receipt },
  { id: 'calisma-alanlari',  label: 'Çalışma Alanları',  icon: IC.family },
  { id: 'veri-yonetimi',     label: 'Veri Yönetimi',     icon: IC.database },
  { id: 'yedekleme',         label: 'Yedekleme',         icon: IC.cloud },
  { id: 'islem-kaydi',       label: 'İşlem Kaydı',       icon: IC.history },
  { id: 'hata-kayitlari',    label: 'Hata Kayıtları',    icon: IC.warning },
  { id: 'demo-sifirlama',    label: 'Demo & Sıfırlama',  icon: IC.beaker },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

/** Okuma çizgisi: yapışkan başlığın hemen altı. Sabit bir sayı değil, çünkü
 *  başlığın yüksekliği ekrana göre değişiyor — mobilde bölüm şeridi de onun
 *  içinde duruyor (masaüstü ~65px, telefon ~141px). Pay, bölümlerin
 *  scroll-mt'sinden biraz büyük: bir bölüme atlayınca o bölüm etkin sayılmalı. */
function spyLine(): number {
  const header = document.querySelector('header')
  const byHeader = (header ? header.getBoundingClientRect().bottom : 0) + 28
  // Atlanan bölüm scroll-mt kadar aşağıda durur; çizgi ondan yukarıda kalırsa
  // bir önceki bölüm etkin görünür (başlık kısalınca oldu: mobil "+ İşlem"
  // düğmesi kalkınca ~20px).
  const first = document.getElementById(SETTINGS_SECTIONS[0].id)
  const margin = first ? parseFloat(getComputedStyle(first).scrollMarginTop) || 0 : 0
  return Math.max(byHeader, margin + 8)
}

/** Pencere kaydırmasına göre o an okunan bölüm. Sayfanın sonuna gelindiyse son
 *  bölüm (kısa son kartlar hiçbir zaman çizgiye ulaşamaz). */
export function useActiveSettingsSection(): SettingsSectionId {
  const [active, setActive] = useState<SettingsSectionId>(SETTINGS_SECTIONS[0].id)

  useEffect(() => {
    let frame = 0
    const compute = () => {
      frame = 0
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      if (atBottom) {
        // Altta birden fazla kısa bölüm görünür olabilir; hash ile seçileni koru.
        const hash = window.location.hash.slice(1)
        const last = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id
        setActive(SETTINGS_SECTIONS.some(s => s.id === hash) && isVisible(hash) ? hash as SettingsSectionId : last)
        return
      }
      const line = spyLine()
      let current: SettingsSectionId = SETTINGS_SECTIONS[0].id
      for (const s of SETTINGS_SECTIONS) {
        const el = document.getElementById(s.id)
        if (el && el.getBoundingClientRect().top <= line) current = s.id
      }
      setActive(current)
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(compute) }
    compute()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    window.addEventListener('hashchange', onScroll)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('hashchange', onScroll)
    }
  }, [])

  return active
}

function isVisible(id: string) {
  const el = document.getElementById(id)
  if (!el) return false
  const r = el.getBoundingClientRect()
  return r.top < window.innerHeight && r.bottom > 0
}

/** Bölüme yumuşak kaydırır ve adresi günceller (paylaşılabilir/yenilenebilir). */
export function scrollToSettingsSection(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  history.replaceState(null, '', `#${id}`)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

interface Props {
  /** Satır sınıfı — kenar çubuğu varyantının kendi görünümü */
  rowCls: (active: boolean) => string
  iconSize?: number
  iconActive?: string
}

/** Kenar çubuğu katmanındaki dikey bölüm listesi. */
export function SettingsSectionList({ rowCls, iconSize = 17, iconActive = 'text-primary' }: Props) {
  const active = useActiveSettingsSection()
  return (
    <>
      {SETTINGS_SECTIONS.map(s => {
        const on = s.id === active
        return (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={e => { e.preventDefault(); scrollToSettingsSection(s.id) }}
            aria-current={on ? 'location' : undefined}
            className={rowCls(on)}
          >
            <Icon d={s.icon} size={iconSize} className={on ? iconActive : ''} />
            <span className="flex-1 truncate">{s.label}</span>
          </a>
        )
      })}
    </>
  )
}

/* ── Mobil bölüm gezintisi ───────────────────────────────────────────────────
   Kenar çubuğu (ve onun Ayarlar katmanı) lg altında yok. Eskiden sayfanın
   başında yatay bir çip şeridi vardı: 11 bölüm 393px'lik ekranda 1355px'lik bir
   şerit demek — aradığın bölümü bulmak için şeridi yana kaydırmak, sonra da
   sayfayı kaydırınca şeridi tamamen kaybetmek gerekiyordu.

   Yerine: yapışkan başlığın içinde duran tek satır. O an okunan bölümü yazar
   (kaydırma takibi aynı), dokununca bölüm listesini alttan açar. Liste
   kaydırmayla birlikte hep elinin altında kalır. */
export function SettingsSectionBar() {
  const active = useActiveSettingsSection()
  const [open, setOpen] = useState(false)
  const current = SETTINGS_SECTIONS.find(s => s.id === active) ?? SETTINGS_SECTIONS[0]

  const go = (id: SettingsSectionId) => { setOpen(false); scrollToSettingsSection(id) }

  return (
    <div className="lg:hidden print:hidden px-4 pb-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="w-full h-11 flex items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground active:bg-accent transition-colors"
      >
        <Icon d={current.icon} size={16} className="text-primary" />
        <span className="flex-1 text-left truncate">{current.label}</span>
        <span className="text-xs font-semibold text-muted-foreground">Bölümler</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted-foreground" aria-hidden>
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-auto bottom-0 left-0 translate-x-0 translate-y-0 w-full max-w-none sm:max-w-none rounded-b-none rounded-t-2xl p-4 pb-[calc(1rem+var(--safe-bottom))] gap-2 max-h-[80dvh] overflow-y-auto">
          <DialogTitle className="px-1 pr-10 text-sm font-semibold">Ayarlar bölümleri</DialogTitle>
          <nav aria-label="Ayarlar bölümleri" className="flex flex-col">
            {SETTINGS_SECTIONS.map(s => {
              const on = s.id === active
              return (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  onClick={e => { e.preventDefault(); go(s.id) }}
                  aria-current={on ? 'location' : undefined}
                  className={[
                    'flex items-center gap-3 min-h-12 px-3 rounded-xl text-sm transition-colors',
                    on ? 'bg-primary/10 font-semibold text-foreground' : 'font-medium text-muted-foreground active:bg-accent',
                  ].join(' ')}
                >
                  <Icon d={s.icon} size={18} className={on ? 'text-primary' : ''} />
                  <span className="flex-1 truncate">{s.label}</span>
                </a>
              )
            })}
          </nav>
        </DialogContent>
      </Dialog>
    </div>
  )
}
