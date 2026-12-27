import { IC } from './icons'

/* ── Ortak navigasyon şeması ──────────────────────────────────────────────
   Sıra, eski düz listeyle birebir aynı; yalnızca dört başlık altında
   gruplandı. Her iki görünüm varyantı da bu tek kaynaktan okur. */

export interface NavItem {
  href: string
  label: string
  icon: string
  /** Açılır alt liste — hesap veya bütçe satırlarını basar */
  expand?: 'accounts' | 'budgets'
  /** 'due': vadesi gelen tekrarlayan sayısı · 'payments': gecikmiş ya da
   *  bugün son günü olan kart/borç ödemesi sayısı */
  badge?: 'due' | 'payments' | 'drafts' | 'health'
  /** Bir önceki öğenin alt sayfası: girintili, ikonsuz gösterilir */
  sub?: boolean
  /** Açılır panelde, başlığın hemen altındaki ilk satır: bölümün kendi ana
   *  sayfası. Başlık tıklanmaz; ana sayfaya bu satırla dönülür. */
  panelLabel?: string
  /** Mobil alt menüde kısa ad (beş sekme 390 px'e sığsın) */
  mobileLabel?: string
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Genel',
    items: [
      { href: '/dashboard',    label: 'Ana Sayfa',   icon: IC.home },
      { href: '/accounts',     label: 'Hesaplar',    icon: IC.accounts, expand: 'accounts', panelLabel: 'Tüm Hesaplar' },
      { href: '/transactions', label: 'İşlemler',    icon: IC.tx, panelLabel: 'Tüm İşlemler' },
      { href: '/transactions/recent', label: 'Son Eklenenler', icon: IC.tx, sub: true },
      { href: '/ekstre-yukle', label: 'Ekstre Yükle', icon: IC.upload, panelLabel: 'Yeni Ekstre' },
      { href: '/ekstre-yukle/taslaklar', label: 'Yarım Kalanlar', icon: IC.upload, sub: true, badge: 'drafts' },
      { href: '/ekstre-yukle/yuklenenler', label: 'Yüklenenler', icon: IC.upload, sub: true },
      { href: '/categories',   label: 'Kategoriler', icon: IC.categories },
      { href: '/tags',         label: 'Etiketler',   icon: IC.tags },
      { href: '/kisiler',      label: 'Kişiler',     icon: IC.family },
    ],
  },
  {
    title: 'Analiz',
    items: [
      { href: '/investments', label: 'Yatırımlar',    icon: IC.investments },
      { href: '/reports',     label: 'Raporlar',      icon: IC.reports },
      { href: '/statistics',  label: 'İstatistikler', icon: IC.stats },
      { href: '/forecast',    label: 'Tahmin',        icon: IC.forecast },
    ],
  },
  {
    title: 'Planlama',
    items: [
      { href: '/budgets',       label: 'Bütçeler',      icon: IC.budgets, expand: 'budgets', panelLabel: 'Tüm Bütçeler', mobileLabel: 'Bütçe' },
      { href: '/goals',         label: 'Hedefler',      icon: IC.goals },
      { href: '/trips',         label: 'Seyahatler',    icon: IC.trips },
      { href: '/debts',         label: 'Borçlar',       icon: IC.debts },
      { href: '/payments',      label: 'Ödeme Takibi',  icon: IC.payments, badge: 'payments', mobileLabel: 'Ödemeler' },
      { href: '/recurring',     label: 'Tekrarlayan',   icon: IC.recurring, badge: 'due' },
      { href: '/subscriptions', label: 'Abonelikler',   icon: IC.subscriptions },
    ],
  },
]

/** Ayarlar kenar çubuğunda alt şeritte durur; mobil "Diğer" sayfası ve komut
 *  paleti de onu listelesin diye burada tanımlı (tek kaynak). */
export const SETTINGS_ITEM: NavItem = { href: '/settings', label: 'Ayarlar', icon: IC.settings, badge: 'health' }

/** Mobil alt menüde doğrudan duran sayfalar; kalanlar "Menü" sayfasında.
 *  Kullanıcının telefonda en çok yaptığı üç iş (Ara 2026): durum kontrolü,
 *  işlemlere bakmak, bütçe ve ödemeler. Hesaplar ana sayfadaki kart
 *  şeridinden ve Menü'den açılır. */
export const MOBILE_PRIMARY_HREFS = ['/dashboard', '/transactions', '/budgets', '/payments'] as const

/** Grup başlığıyla birlikte düz liste (Ayarlar sonda) — arama/palet için. */
export const ALL_NAV_ITEMS: (NavItem & { group: string })[] = [
  ...NAV_GROUPS.flatMap(g => g.items.map(i => ({ ...i, group: g.title }))),
  { ...SETTINGS_ITEM, group: 'Sistem' },
]

/** Aktif sayfa eşleşmesi: tam yol ya da alt yol (detay sayfaları). */
export function isNavActive(pathname: string, href: string): boolean {
  if (pathname === href || pathname.startsWith(href + '/')) return true
  return (NAV_ALIASES[href] ?? []).some(a => pathname === a || pathname.startsWith(a + '/'))
}

/** Menü öğesinin kendi adresi dışında aktif sayıldığı yollar: Kişiler'in
 *  detay sayfaları eski adreslerinde (/alicilar/[id], /aile-uyeleri/[id]). */
const NAV_ALIASES: Record<string, string[]> = {
  '/kisiler': ['/alicilar', '/aile-uyeleri'],
}

/** Yola en özgül eşleşen öğenin href'i ("/ekstre-yukle/taslaklar" açıkken
 *  üst öğe "/ekstre-yukle" değil, alt öğe aktif sayılır). */
export function activeNavHref(pathname: string): string | null {
  let best: string | null = null
  for (const { href } of ALL_NAV_ITEMS) {
    if (isNavActive(pathname, href) && (!best || href.length > best.length)) best = href
  }
  return best
}
