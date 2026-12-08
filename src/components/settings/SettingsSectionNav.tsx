'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Icon, IC } from '@/components/layout/sidebar/icons'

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

/* ── Telefonda Ayarlar ────────────────────────────────────────────────────────
   Telefonda 13 bölüm alt alta çok uzun bir sayfaydı (kullanıcı geri bildirimi,
   Ara 2026). Artık önce bölüm listesi gelir; dokununca yalnız o bölüm açılır.
   Seçim adres çubuğundaki #bölüm'dedir: telefonun geri tuşu listeye döner,
   /settings#veri-yonetimi gibi bağlantılar doğrudan o bölümü açar. */
function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const readHash = () => window.location.hash.slice(1)

/** Adresteki geçerli bölüm kimliği; yoksa null. */
export function useHashSection(): SettingsSectionId | null {
  const hash = useSyncExternalStore(subscribeHash, readHash, () => '')
  return SETTINGS_SECTIONS.some(s => s.id === hash) ? hash as SettingsSectionId : null
}

export function openSettingsSection(id: SettingsSectionId) {
  window.location.hash = id
  window.scrollTo(0, 0)
}

export function closeSettingsSection() {
  history.replaceState(null, '', window.location.pathname)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  window.scrollTo(0, 0)
}

/** Telefonda bölüm listesi (Ayarlar'ın giriş ekranı). */
export function SettingsMobileIndex() {
  return (
    <nav aria-label="Ayarlar bölümleri" data-testid="settings-index" className="lg:hidden rounded-2xl border border-border bg-card divide-y divide-border overflow-hidden">
      {SETTINGS_SECTIONS.map(s => (
        <a
          key={s.id}
          href={`#${s.id}`}
          onClick={e => { e.preventDefault(); openSettingsSection(s.id) }}
          className="flex items-center gap-3 min-h-12 px-4 text-sm font-medium text-foreground active:bg-accent transition-colors"
        >
          <Icon d={s.icon} size={18} className="text-muted-foreground" />
          <span className="flex-1 truncate">{s.label}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted-foreground/60" aria-hidden>
            <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      ))}
    </nav>
  )
}

/** Telefonda açık bölümün üstündeki geri satırı (yapışkan başlığın içinde). */
export function SettingsBackBar({ id }: { id: SettingsSectionId }) {
  const current = SETTINGS_SECTIONS.find(s => s.id === id)!
  return (
    <div className="lg:hidden print:hidden px-4 pb-3">
      <button
        type="button"
        onClick={closeSettingsSection}
        data-testid="settings-back"
        className="w-full h-11 flex items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground active:bg-accent transition-colors"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted-foreground" aria-hidden>
          <path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-muted-foreground">Tüm ayarlar</span>
        <span className="text-muted-foreground/50">/</span>
        <Icon d={current.icon} size={16} className="text-primary" />
        <span className="flex-1 text-left truncate">{current.label}</span>
      </button>
    </div>
  )
}
