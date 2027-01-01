'use client'

import Link from 'next/link'
import { WorkspaceSwitcher } from '@/components/layout/WorkspaceSwitcher'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { PrivacyToggle } from '@/components/layout/PrivacyToggle'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useEscapeKey } from '@/lib/hooks/useEscapeKey'
import { openCommandPalette, shortcutLabel } from '@/components/layout/command-palette/useCommandPalette'
import { resolveBudgetCategories } from '@/lib/utils/calculations'
import { formatCompact, formatWhole } from '@/lib/utils/currency'
import {
  House, WalletCards, ArrowLeftRight, Upload, Tag, Hash, TrendingUp, ChartColumn, ChartPie,
  ChartSpline, PiggyBank, Target, Plane, HandCoins, CalendarCheck, Repeat, Layers,
  Users, Settings, LogOut, Search, PanelLeft, ChevronRight, Star, Circle, X,
  History, FilePen, FileCheck, FileUp, List, LayoutGrid, ArrowUpRight, ArrowDownRight, Minus, GripVertical,
  type LucideIcon,
} from 'lucide-react'
import { NAV_GROUPS, activeNavHref, type NavItem } from './nav'
import { useSidebarData } from './useSidebarData'
import { NetWorthTrend } from './NetWorthTrend'
import type { Account } from '@/types'
import { useSlidingHover } from './useSlidingHover'
import { useCollapsed, rememberFavoritesHeight, useFavorites, useAccountOrder, applyOrder, moveId, type FavoriteKey } from './useSidebarPrefs'
import { useAccountStore } from '@/store/accounts.store'
import { useBudgetStore } from '@/store/budgets.store'

/* ── Varyant: SADE ────────────────────────────────────────────────────────
   Beyaz zemin, ince çizgili gri ikonlar, koyu metin. Seçili satır yalnızca
   açık gri bir zeminle ayrılır (aksan rengi yok). İlk grup başlıksız durur,
   ardından "Favoriler" ve diğer gruplar sade gri başlıklarla gelir.
   Panel simgesi kenar çubuğunu yalnızca ikonlara daraltır.
   Alt menüsü olan satırlar (Hesaplar, Bütçeler, alt sayfası olanlar) aşağı
   doğru açılmaz: kenar çubuğunun yanında ikinci bir sütun açılır (Ayarlar
   sütunu gibi içeriği iter). */

const row = 'flex items-center gap-3 w-full rounded-[9px] text-[14px] font-medium transition-colors duration-100 overflow-hidden whitespace-nowrap'
/* Satır dolgusu iki durumda da AYNI: ikon her zaman aynı x'te durur, kenar
   çubuğu daralırken yalnız genişlik küçülür ve yazı kırpılarak söner.
   (Eskiden daralınca satır ortalanıyordu → ikonlar yana kayıyordu.) */
const rowPad = 'px-2.5 h-9'
/* Kenar çubuğu ve yan panel AYNI süre ve eğriyle hareket eder; farklı
   süreler içeriğin önce bir yöne sonra öbür yöne itilmesine (sekme) yol açıyordu. */
const EASE = 'duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
/** Daralmış kenar çubuğunun genişliği: ikonların merkezi (12 + 10 + 9 = 31 px) tam ortada. */
const RAIL_W = 'w-[62px]'
const rowState = (active: boolean, slide = false) =>
  active ? 'bg-secondary text-foreground'
    // Menü satırlarında hover zemini kayan kutu çizer (useSlidingHover); satırın
    // kendi zemini olursa ikisi üst üste biner.
    : slide ? 'text-foreground/85 hover:text-foreground'
    : 'text-foreground/85 hover:text-foreground hover:bg-secondary/60'

const sectionTitle = 'px-2.5 pt-5 pb-1.5 text-[13px] font-medium text-muted-foreground'

/* Sade görünümün ikon seti: Lucide, 1.5 çizgi kalınlığı. Diğer varyantlar
   Heroicons (icons.tsx) kullanmaya devam eder. */
const NAV_ICONS: Record<string, LucideIcon> = {
  '/dashboard': House,
  '/accounts': WalletCards,
  '/transactions': ArrowLeftRight,
  '/ekstre-yukle': Upload,
  '/categories': Tag,
  '/tags': Hash,
  '/investments': TrendingUp,
  '/reports': ChartColumn,
  '/statistics': ChartPie,
  '/forecast': ChartSpline,
  '/budgets': PiggyBank,
  '/goals': Target,
  '/trips': Plane,
  '/debts': HandCoins,
  '/payments': CalendarCheck,
  '/recurring': Repeat,
  '/subscriptions': Layers,
  '/kisiler': Users,
}

/** Panelde listelenen alt sayfaların ikonları (ilk satır: bölümün ana sayfası). */
const SUB_ICONS: Record<string, LucideIcon> = {
  '/accounts': LayoutGrid,
  '/transactions': List,
  '/ekstre-yukle': FileUp,
  '/budgets': LayoutGrid,
  '/transactions/recent': History,
  '/ekstre-yukle/taslaklar': FilePen,
  '/ekstre-yukle/yuklenenler': FileCheck,
}

function Ico({ as: C, className = '' }: { as: LucideIcon; className?: string }) {
  return <C size={18} strokeWidth={1.5} className={`flex-shrink-0 text-muted-foreground ${className}`} aria-hidden />
}

type FavRow = {
  key: FavoriteKey
  href: string
  label: string
  account?: Account
  cat?: { icon: string; color: string }
}

function Badge({ n, tone, title }: { n: number; tone: 'warn' | 'danger'; title?: string }) {
  return (
    <span
      title={title}
      className={[
        'min-w-[18px] h-[18px] px-1.5 rounded-full text-xs font-semibold tabular-nums leading-none flex items-center justify-center flex-shrink-0',
        tone === 'danger' ? 'bg-destructive/15 text-destructive' : 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
      ].join(' ')}
    >
      {n}
    </span>
  )
}

// Hesabın bu ayki değişimi: ok yönü artış/azalış, tutar mutlak değer. Fareyle
// üstüne gelince yerini favori yıldızına bırakır.
function MonthChange({ value, currency }: { value: number; currency: Account['currency'] }) {
  const up = value > 0
  const flat = value === 0
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight
  return (
    <span
      title={flat ? 'Bu ay değişim yok' : `Bu ay ${up ? 'arttı' : 'azaldı'}: ${formatWhole(Math.abs(value), currency)}`}
      className={`flex flex-shrink-0 items-center gap-0.5 rounded-md text-xs font-semibold tabular-nums transition-opacity group-hover:opacity-0 ${
        flat ? 'px-1 text-muted-foreground/60'
          : up ? 'px-1.5 py-0.5 bg-green-500/10 text-green-600 dark:text-green-400'
          : 'px-1.5 py-0.5 bg-destructive/10 text-destructive'
      }`}
    >
      <Icon size={13} strokeWidth={2.2} aria-hidden />
      {!flat && formatWhole(Math.abs(value), currency)}
    </span>
  )
}

/* Hesaplar panelinin üstündeki özet kutusu: listede görünen bakiyelerin TL
   karşılığı toplamı, altında varlık ve borç. */
function AccountsSummary({ total, assets, debt }: { total: number; assets: number; debt: number }) {
  return (
    <div className="mx-1 mb-2 rounded-2xl border border-border bg-card px-3.5 py-3">
      <p className="text-xs font-medium text-muted-foreground">Hesaplarda toplam</p>
      <p className={`mt-0.5 text-xl tracking-tight tabular-nums text-foreground ${total < 0 ? 'font-bold' : 'font-semibold'}`}>{formatWhole(total, 'TRY')}</p>
      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
        <span>Varlık<b className="mt-0.5 block text-[13px] font-semibold tabular-nums text-foreground">{formatWhole(assets, 'TRY')}</b></span>
        <span>Borç<b className="mt-0.5 block text-[13px] font-bold tabular-nums text-foreground">{formatWhole(debt, 'TRY')}</b></span>
      </div>
    </div>
  )
}

function StarButton({ on, onToggle, label, hoverOnly = false }: { on: boolean; onToggle: () => void; label: string; hoverOnly?: boolean }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={on ? 'Favorilerden çıkar' : 'Favorilere ekle'}
      aria-label={`${label}: ${on ? 'Favorilerden çıkar' : 'Favorilere ekle'}`}
      aria-pressed={on}
      className={[
        'absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center transition-opacity',
        'hover:bg-background focus-visible:opacity-100',
        on ? `${hoverOnly ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'} text-amber-500 hover:text-amber-600` : 'opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground',
      ].join(' ')}
    >
      <Star size={14} strokeWidth={1.6} fill={on ? 'currentColor' : 'none'} aria-hidden />
    </button>
  )
}

const noopSubscribe = () => () => {}

/** Nav şemasında bir öğenin hemen ardından gelen `sub` öğelerin href'leri. */
function childrenOfHref(href: string): string[] {
  for (const g of NAV_GROUPS) {
    const i = g.items.findIndex(x => x.href === href)
    if (i < 0) continue
    const out: string[] = []
    for (const it of g.items.slice(i + 1)) { if (!it.sub) break; out.push(it.href) }
    return out
  }
  return []
}

export function SidebarPanel() {
  // Kısayol ipucu platforma bağlı (Mac'te ⌘K); sunucuda ve ilk karede "Ctrl K".
  const shortcut = useSyncExternalStore(noopSubscribe, shortcutLabel, () => 'Ctrl K')
  const {
    pathname, accounts, accountMonthChange, accountsSummary, budgets, allCategories, dueCount, paymentAlertCount, draftCount, healthCount,
    totalWealth, animTotalWealth, trendAmount, trendPct, valuationNote,
    isOnAccounts, isOnBudgets,
    handleSignOut,
  } = useSidebarData()

  /* ── Yan panel ──
     `flyout`: açık bölümün href'i. `shown`: panelde çizilen bölüm; kapanırken
     içerik boşalmasın diye animasyon bitene kadar son bölüm tutulur. */
  const [flyout, setFlyout] = useState<string | null>(null)
  const [slideNav, slideBox] = useSlidingHover()
  const [shown, setShown] = useState<string | null>(null)
  if (flyout && flyout !== shown) setShown(flyout)

  // Panelin ait olduğu bölüm: o bölümün sayfalarında gezinirken panel açık
  // kalır, bölüm dışına çıkınca kapanır (render sırasında; effect bir kare geç kalır).
  const inFlyoutSection = (href: string, path: string) => {
    const item = NAV_GROUPS.flatMap(g => g.items).find(i => i.href === href)
    if (!item) return false
    const hrefs = [item.href, ...(childrenOfHref(item.href))]
    return hrefs.some(h => path === h || path.startsWith(h + '/'))
  }
  const [prevPath, setPrevPath] = useState(pathname)
  if (prevPath !== pathname) {
    setPrevPath(pathname)
    if (flyout && !inFlyoutSection(flyout, pathname)) setFlyout(null)
  }

  // Üstünde açık bir pencere varsa Esc önce onu kapatır
  useEscapeKey(!!flyout, () => setFlyout(null))
  /* Supabase deseni: yan panel açıkken ana menü ikonlara daralır (panel
     içeriğe yer açar). Kullanıcının kendi daraltma tercihi ayrıca saklanır;
     panel kapanınca menü o tercihe döner. */
  const { collapsed, setCollapsed } = useCollapsed()
  const rail = collapsed || !!flyout

  /* Supabase deseni: daralmış menünün üstüne fare gelince menü yazılarıyla
     açılır ve yan panelin ÜSTÜNE biner (sayfayı itmez); fare çekilince yine
     daralır. Yerleşimdeki genişlik daralmış kalır, yalnız görünen katman
     genişler. Kısa giriş gecikmesi: imleç menünün üstünden geçip panele
     giderken menü boşuna açılıp kapanmasın. Yalnız fare için (dokunmada yok). */
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onRailEnter = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !rail) return
    if (peekTimer.current) clearTimeout(peekTimer.current)
    peekTimer.current = setTimeout(() => setPeek(true), 120)
  }
  const onRailLeave = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current)
    setPeek(false)
  }
  useEffect(() => () => { if (peekTimer.current) clearTimeout(peekTimer.current) }, [])
  const peeking = rail && peek
  const mini = rail && !peek
  const expandRail = () => { setPeek(false); setFlyout(null); setCollapsed(false) }

  /* Daralma/genişleme sırasında hiçbir şey sökülüp takılmaz (yükseklik ve
     konum sabit); yazılar yerinde söner, rozet yerine küçük nokta belirir. */
  const fade = `transition-opacity ease-out ${mini ? 'opacity-0 duration-150' : 'opacity-100 duration-200 delay-75'}`
  const appear = `transition-opacity duration-200 ${mini ? 'opacity-100' : 'opacity-0'}`
  const miniDot = (show: boolean) => show && (
    <span className={`absolute top-1.5 left-[25px] w-1.5 h-1.5 rounded-full bg-orange-500 ${appear}`} aria-hidden />
  )
  // Grup başlığı ve daralmış haldeki ayraç aynı kutuda: yükseklik değişmez.
  const groupTitle = (text: string) => (
    <div className="relative h-11 flex items-end px-2.5 pb-1.5">
      <span className={`text-[13px] font-medium text-muted-foreground whitespace-nowrap ${fade}`}>{text}</span>
      <span className={`absolute left-2 right-2 top-1/2 h-px bg-border ${appear}`} aria-hidden />
    </div>
  )
  const { favorites: savedFavs, setFavorites } = useFavorites()

  // Hesaplar panelinde elle verilen sıra (sürükle-bırak, bu tarayıcıda kalır)
  const { order: accOrder, setOrder: setAccOrder } = useAccountOrder()
  const orderedAccounts = useMemo(() => applyOrder(accounts, accOrder), [accounts, accOrder])
  const [dragAcc, setDragAcc] = useState<string | null>(null)
  const [overAcc, setOverAcc] = useState<{ id: string; after: boolean } | null>(null)
  const endAccDrag = () => { setDragAcc(null); setOverAcc(null) }

  const activeHref = activeNavHref(pathname)

  // Hiç favori seçilmemişse ilk üç hesap gösterilir; yıldızla değiştirilebilir.
  const favKeys: FavoriteKey[] = savedFavs ?? accounts.slice(0, 3).map(a => `account:${a.id}` as const)
  // Favorilerdeki hesaplar da sürükleme sırasını izler: hesapların durduğu
  // yerler korunur, yalnız hesaplar kendi aralarında yeniden dizilir
  // (bütçe favorileri yerinde kalır).
  const accRank = new Map(accounts.map((a, i) => [a.id, i]))
  const favAccSorted = favKeys.filter(k => k.startsWith('account:'))
    .sort((a, b) => (accRank.get(a.slice(8)) ?? 1e9) - (accRank.get(b.slice(8)) ?? 1e9))
  let favAccAt = 0
  const shownFavKeys = favKeys.map(k => (k.startsWith('account:') ? favAccSorted[favAccAt++] : k))
  const isFav = (k: FavoriteKey) => favKeys.includes(k)
  const toggleFav = (k: FavoriteKey) =>
    setFavorites(isFav(k) ? favKeys.filter(x => x !== k) : [...favKeys, k])

  const favRows = shownFavKeys.flatMap((k): FavRow[] => {
    const [type, id] = k.split(':') as ['account' | 'budget', string]
    if (type === 'account') {
      const account = accounts.find(a => a.id === id)
      return account ? [{ key: k, href: `/accounts/${id}`, label: account.name, account }] : []
    }
    const budget = budgets.find(b => b.id === id)
    if (!budget) return []
    const { cats, label } = resolveBudgetCategories(budget, allCategories)
    return [{ key: k, href: `/budgets/${id}`, label, cat: cats[0] }]
  })

  // Favoriler hesap/bütçe verisi gelince çizilir. O ana kadar yerleri son
  // ölçülen boyda (--sb-fav-h, sayfa çizilmeden önce yazılır) boş tutulur:
  // altındaki gruplar aşağı kaymaz. Hazır olunca gerçek boy yeniden ölçülür.
  const accountsReady = useAccountStore(st => st.ready)
  const budgetsReady = useBudgetStore(st => st.ready)
  const favsReady = accountsReady && budgetsReady
  useEffect(() => { if (favsReady && favRows.length === 0) rememberFavoritesHeight(0) }, [favsReady, favRows.length])
  const measureFavs = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(() => rememberFavoritesHeight(el.getBoundingClientRect().height))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  function badgeFor(item: NavItem) {
    if (item.badge === 'due' && dueCount > 0) return <Badge n={dueCount} tone="warn" title="Vadesi gelen tekrarlayan işlem" />
    if (item.badge === 'payments' && paymentAlertCount > 0) return <Badge n={paymentAlertCount} tone="danger" title="Gecikmiş ya da son günü bugün olan ödeme" />
    if (item.badge === 'drafts' && draftCount > 0) return <Badge n={draftCount} tone="warn" title="Onaylanmamış ekstre" />
    return null
  }

  function hasBadge(item: NavItem) {
    return (item.badge === 'due' && dueCount > 0)
      || (item.badge === 'payments' && paymentAlertCount > 0)
      || (item.badge === 'drafts' && draftCount > 0)
  }

  function navLink(item: NavItem, active: boolean) {
    return (
      <Link
        key={item.href}
        href={item.href}
        title={mini ? item.label : undefined}
        aria-label={mini ? item.label : undefined}
        aria-current={active ? 'page' : undefined}
        data-slide-row
        className={`${row} ${rowPad} ${rowState(active, true)} relative`}
      >
        <Ico as={NAV_ICONS[item.href] ?? Circle} />
        <span className={`flex-1 min-w-0 truncate ${fade}`}>{item.label}</span>
        <span className={`flex-shrink-0 ${fade}`}>{badgeFor(item)}</span>
        {miniDot(hasBadge(item))}
      </Link>
    )
  }

  // Bir öğenin alt sayfaları: nav şemasında hemen ardından gelen `sub` öğeler.
  const childrenOf: Record<string, NavItem[]> = {}
  for (const g of NAV_GROUPS) {
    let parent: NavItem | null = null
    for (const it of g.items) {
      if (it.sub) { if (parent) (childrenOf[parent.href] ??= []).push(it) }
      else parent = it
    }
  }
  const opensPanel = (item: NavItem) => !!item.expand || !!childrenOf[item.href]
  const inSection = (href: string) => !!activeHref && (activeHref === href || activeHref.startsWith(href + '/'))
  const sectionActive = (item: NavItem) =>
    item.expand === 'accounts' ? isOnAccounts : item.expand === 'budgets' ? isOnBudgets : inSection(item.href)

  /* Paneli olan satır (Supabase'deki gibi) bölümün genel sayfasına gider ve
     yan paneli açar. Panel bir menü kopyası değil: en üstünde bölümün adı
     tıklanmayan bir BAŞLIK olarak durur, altında yalnız bölümün içeriği
     (hesaplar, bütçeler, alt sayfalar) listelenir. Panel X, Esc ya da bölüm
     dışına çıkınca kapanır. */
  function panelRow(item: NavItem) {
    const open = flyout === item.href
    const active = open || (!flyout && sectionActive(item))
    const childBadge = (childrenOf[item.href] ?? []).find(hasBadge)
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={e => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
          setFlyout(item.href)
        }}
        aria-expanded={open}
        aria-controls="sidebar-flyout"
        title={mini ? item.label : undefined}
        aria-label={mini ? item.label : undefined}
        data-slide-row
        className={`${row} ${rowPad} ${rowState(active, true)} relative`}
      >
        <Ico as={NAV_ICONS[item.href] ?? Circle} />
        <span className={`flex-1 min-w-0 truncate text-left ${fade}`}>{item.label}</span>
        {childBadge && <span className={`flex-shrink-0 ${fade}`}>{badgeFor(childBadge)}</span>}
        <ChevronRight
          size={15}
          strokeWidth={1.5}
          className={`flex-shrink-0 text-muted-foreground ${fade}`}
          aria-hidden
        />
        {miniDot(!!childBadge)}
      </Link>
    )
  }

  const close = () => setFlyout(null)

  // Ayarlar sütunuyla aynı satır dili: seçili satır aksanlı hap.
  const flyLink = (active: boolean) =>
    `flex items-center gap-2.5 w-full h-9 px-2.5 rounded-lg text-[13px] transition-colors duration-100 ${
      active ? 'bg-primary/10 text-foreground font-semibold' : 'text-muted-foreground font-medium hover:text-foreground hover:bg-secondary/60'
    }`

  function flyoutBody(href: string) {
    const item = NAV_GROUPS.flatMap(g => g.items).find(i => i.href === href)
    if (!item) return null

    // Bölümün ana sayfası her panelde ilk satır: alt sayfadayken geri dönüş yolu.
    const home = item.panelLabel && (
      <Link href={item.href} aria-current={pathname === item.href ? 'page' : undefined} className={flyLink(pathname === item.href)}>
        <Ico as={SUB_ICONS[item.href] ?? Circle} />
        <span className="flex-1 min-w-0 truncate">{item.panelLabel}</span>
      </Link>
    )

    if (item.expand === 'accounts') {
      /* Ferah liste: geniş panel (w-72), 32 px logo, iki satır (ad / bakiye),
         sağda aylık değişim hapı. Üstte toplam özeti. */
      return (
        <>
          {home && <div className="mb-3">{home}</div>}
          {accounts.length > 0 && <AccountsSummary {...accountsSummary} />}
          {accounts.length > 0 && (
            <div className={`${sectionTitle} flex justify-between`}>
              <span>Hesaplarım</span>
              <span className="tabular-nums">{accounts.length}</span>
            </div>
          )}
          {accounts.length === 0 && <p className="px-2.5 py-2 text-sm text-muted-foreground">Henüz hesap yok.</p>}
          {orderedAccounts.map(account => {
            const key = `account:${account.id}` as const
            const mark = overAcc && overAcc.id === account.id && dragAcc && dragAcc !== account.id ? (overAcc.after ? 'bottom' : 'top') : null
            return (
              <div
                key={account.id}
                className={`group relative ${dragAcc === account.id ? 'opacity-40' : ''}`}
                data-testid="sidebar-account"
                draggable
                title="Sıralamak için sürükle"
                onDragStart={e => { setDragAcc(account.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', account.id) }}
                onDragOver={e => {
                  if (!dragAcc) return
                  e.preventDefault()
                  const r = e.currentTarget.getBoundingClientRect()
                  const after = e.clientY > r.top + r.height / 2
                  if (overAcc?.id !== account.id || overAcc.after !== after) setOverAcc({ id: account.id, after })
                }}
                onDrop={e => {
                  e.preventDefault()
                  if (dragAcc && overAcc) setAccOrder(moveId(orderedAccounts.map(a => a.id), dragAcc, overAcc.id, overAcc.after))
                  endAccDrag()
                }}
                onDragEnd={endAccDrag}
              >
                {mark && <span aria-hidden className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-foreground ${mark === 'top' ? '-top-px' : '-bottom-px'}`} />}
                <GripVertical aria-hidden className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 size-3 text-muted-foreground opacity-0 group-hover:opacity-60 transition-opacity" />
                <Link draggable={false} href={`/accounts/${account.id}`} className={`${flyLink(pathname === `/accounts/${account.id}`)} h-auto min-h-[52px] gap-3 rounded-xl py-2.5 px-3`}>
                  <AccountAvatar account={account} size="sm" />
                  {/* Ad üstte, bakiye altında (iki satır). Eksi bakiye kırmızı değil:
                      kalın mürekkep. Sağda bu ayki değişim (geçen ay sonuna göre). */}
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-sm leading-tight text-foreground">{account.name}</span>
                    <span className={`mt-1 block truncate text-[13px] leading-tight tabular-nums ${account.balance < 0 ? 'font-bold text-foreground' : 'font-medium text-muted-foreground'}`}>
                      {formatWhole(account.balance, account.currency)}
                    </span>
                  </span>
                  <MonthChange value={accountMonthChange.get(account.id) ?? 0} currency={account.currency} />
                </Link>
                <StarButton on={isFav(key)} onToggle={() => toggleFav(key)} label={account.name} hoverOnly />
              </div>
            )
          })}
        </>
      )
    }

    if (item.expand === 'budgets') {
      return (
        <>
          {home}
          {budgets.length > 0 && <div className={sectionTitle}>Aylık bütçeler</div>}
          {budgets.length === 0 && <p className="px-2.5 py-2 text-sm text-muted-foreground">Henüz bütçe yok.</p>}
          {budgets.map(budget => {
            const { cats, label } = resolveBudgetCategories(budget, allCategories)
            const key = `budget:${budget.id}` as const
            return (
              <div key={budget.id} className="group relative">
                <Link href={`/budgets/${budget.id}`} className={`${flyLink(pathname === `/budgets/${budget.id}`)} pr-8`}>
                  {cats.length > 0 && (
                    <span className="flex items-center gap-0.5 flex-shrink-0">
                      {cats.slice(0, 3).map(c => <CategoryIcon key={c.id} icon={c.icon} color={c.color} size={12} />)}
                    </span>
                  )}
                  <span className="flex-1 min-w-0 truncate">{label}</span>
                </Link>
                <StarButton on={isFav(key)} onToggle={() => toggleFav(key)} label={label} />
              </div>
            )
          })}
        </>
      )
    }

    return (
      <>
        {home}
        {(childrenOf[item.href] ?? []).map(child => (
          <Link key={child.href} href={child.href} aria-current={activeHref === child.href ? 'page' : undefined} className={flyLink(activeHref === child.href)}>
            <Ico as={SUB_ICONS[child.href] ?? Circle} />
            <span className="flex-1 min-w-0 truncate">{child.label}</span>
            {badgeFor(child)}
          </Link>
        ))}
      </>
    )
  }

  const shownItem = shown ? NAV_GROUPS.flatMap(g => g.items).find(i => i.href === shown) : null

  return (
    <>
    {/* Dış kutu yerleşimdeki yeri tutar (daralmışken 62 px); içteki katman
        fareyle açıldığında yan panelin üstüne taşar. */}
    <aside
      onPointerEnter={onRailEnter}
      onPointerLeave={onRailLeave}
      className={[
        'hidden lg:block print:hidden h-screen sticky top-0 shrink-0 z-40',
        `transition-[width] ${EASE} motion-reduce:transition-none`,
        rail ? RAIL_W : 'w-64',
      ].join(' ')}
    >
    <div
      className={[
        'absolute inset-y-0 left-0 flex flex-col bg-sidebar border-r border-border overflow-x-clip',
        `transition-[width,box-shadow] ${EASE} motion-reduce:transition-none`,
        mini ? RAIL_W : 'w-64',
        peeking ? 'shadow-2xl shadow-black/25' : '',
      ].join(' ')}
    >
      {/* ── Başlık: çalışma alanı + daraltma ──
         Logo iki durumda da aynı yerde. Daralmışken logonun üstüne şeffaf bir
         "genişlet" düğmesi biner; daraltma düğmesi yerinde söner. */}
      <div className="relative flex-shrink-0 h-[72px] px-3 pt-5 pb-3 flex items-start">
        <div className="flex-1 min-w-0 pr-9">
          <WorkspaceSwitcher brand />
        </div>
        {mini && (
          <button
            type="button"
            onClick={expandRail}
            title="Kenar çubuğunu genişlet"
            aria-label="Kenar çubuğunu genişlet"
            className="absolute left-3 top-5 w-[38px] h-8 rounded-lg"
          />
        )}
        <button
          type="button"
          onClick={() => (peeking ? expandRail() : setCollapsed(true))}
          tabIndex={mini ? -1 : 0}
          aria-hidden={mini}
          title={peeking ? 'Kenar çubuğunu açık tut' : 'Kenar çubuğunu daralt'}
          aria-label={peeking ? 'Kenar çubuğunu açık tut' : 'Kenar çubuğunu daralt'}
          className={`absolute right-3 top-5 w-8 h-8 rounded-[8px] flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors ${fade} ${mini ? 'pointer-events-none' : ''}`}
        >
          <PanelLeft size={18} strokeWidth={1.5} aria-hidden />
        </button>
      </div>

      {/* ── Arama ── */}
      <div className="flex-shrink-0 pb-2 px-3">
        <button
          type="button"
          onClick={openCommandPalette}
          title={mini ? `Ara (${shortcut})` : undefined}
          aria-label={mini ? 'Ara…' : undefined}
          aria-keyshortcuts="Control+K Meta+K"
          className={`${row} ${rowPad} ${rowState(false)} !text-muted-foreground`}
        >
          <Ico as={Search} />
          <span className={`flex-1 text-left ${fade}`}>Ara…</span>
          <kbd className={`font-sans text-xs text-muted-foreground/80 ${fade}`}>{shortcut}</kbd>
        </button>
      </div>

      {/* ── Menü ── */}
      {/* Daralmışken kaydırma çubuğu gizli (fare tekerleği yine kaydırır) */}
      <nav ref={slideNav} className={`relative isolate flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-3 flex flex-col px-3 ${rail ? '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}`}>
        {/* Kayan hover kutusu (kullanıcı seçimi B): satırların altında, fareyle kayar */}
        <div ref={slideBox} aria-hidden data-testid="sidebar-slide" className="pointer-events-none absolute left-0 top-0 -z-10 rounded-[9px] bg-secondary/60 opacity-0" />
        {NAV_GROUPS.map((group, gi) => (
          <div key={group.title} className="flex flex-col gap-px">
            {gi > 0 && groupTitle(group.title)}

            {group.items.map(item => {
              if (item.sub) return null
              if (opensPanel(item)) return panelRow(item)
              return navLink(item, activeHref === item.href)
            })}

            {/* Favoriler ilk grubun hemen ardından */}
            {/* Yüklenirken: favori satırlarına benzeyen nefes alan iskelet. Kutu son
                ölçülen boyda (--sb-fav-h); satırlar o boya sığdığı kadar görünür,
                gerçek satırlar gelince aynı yere oturur. */}
            {gi === 0 && !favsReady && (
              <div aria-hidden className="h-[var(--sb-fav-h,0px)] shrink-0 overflow-hidden flex flex-col gap-px [&>*]:shrink-0">
                {groupTitle('Favoriler')}
                {[62, 48, 70, 54, 66, 44, 58, 50].map((w, i) => (
                  <div key={i} className={`${row} ${rowPad} shrink-0`}>
                    <span className="skel-breathe w-[18px] h-[18px] rounded-full bg-foreground/[0.09] flex-shrink-0" style={{ animationDuration: '1.6s', animationDelay: `${i * 120}ms` }} />
                    <span className={`skel-breathe h-2.5 rounded-full bg-foreground/[0.09] ${fade}`} style={{ width: `${w}%`, animationDuration: '1.6s', animationDelay: `${i * 120}ms` }} />
                  </div>
                ))}
              </div>
            )}
            {gi === 0 && favsReady && favRows.length > 0 && (
              <div ref={measureFavs} className="flex flex-col gap-px">
                {groupTitle('Favoriler')}
                {favRows.map(f => {
                  const active = pathname === f.href
                  return (
                    <div key={f.key} className="group relative">
                      <Link
                        href={f.href}
                        title={mini ? f.label : undefined}
                        aria-label={mini ? f.label : undefined}
                        aria-current={active ? 'page' : undefined}
                        data-slide-row
                        className={`${row} ${rowPad} ${rowState(active, true)} pr-8`}
                      >
                        <span className="w-[18px] h-[18px] flex items-center justify-center flex-shrink-0">
                          {f.account
                            ? <AccountAvatar account={f.account} size="xs" />
                            : f.cat
                              ? <CategoryIcon icon={f.cat.icon} color={f.cat.color} size={10} />
                              : <Ico as={PiggyBank} />}
                        </span>
                        <span className={`flex-1 min-w-0 truncate ${fade}`}>{f.label}</span>
                      </Link>
                      {!mini && <span className={fade}><StarButton on hoverOnly onToggle={() => toggleFav(f.key)} label={f.label} /></span>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ))}
      </nav>

      {/* ── Alt şerit: net varlık, ayarlar, tema, gizlilik, çıkış ──
         Şerit alttan hizalı: Ayarlar ve Çıkış her iki durumda da aynı yerde.
         Üstlerindeki bloklar (net varlık; daralmışken tema/gizlilik) yükseklikleri
         yumuşakça açılıp kapanarak yer değiştirir. */}
      <div className="flex-shrink-0 border-t border-border pt-3 pb-4 flex flex-col px-3">
        <div className={`grid transition-[grid-template-rows] ${EASE} ${mini ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}>
          <div className="min-h-0 overflow-hidden">
            <Link href="/dashboard" tabIndex={mini ? -1 : 0} className={`mb-1 px-2.5 pb-1 flex flex-col gap-0.5 rounded-[8px] whitespace-nowrap ${fade}`} title={valuationNote ? `Toplam net varlık (borçlar düşülmüş). ${valuationNote}; toplama katılmadı.` : 'Toplam net varlık (borçlar düşülmüş)'}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-muted-foreground">Net varlık</span>
                <span className={`text-[14px] font-semibold tabular-nums ${totalWealth >= 0 ? 'text-foreground' : 'text-destructive'}`}>
                  {formatCompact(animTotalWealth)}
                </span>
              </span>
              {/* Geçen aya göre: yüzde VE tutar; değişim yoksa da satır durur
                  (bkz. NetWorthTrend) */}
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-muted-foreground/80">geçen aya göre</span>
                <NetWorthTrend amount={trendAmount} pct={trendPct} />
              </span>
              {/* Fiyatı/kuru hiç bilinmeyen kalem toplama katılmadı — sessizce küçülen sayı bırakılmaz */}
              {valuationNote && (
                <span className="text-xs text-muted-foreground/80 truncate">{valuationNote} · hariç</span>
              )}
            </Link>
          </div>
        </div>
        {/* Daralmışken tema ve gizlilik Ayarlar'ın üstünde, ikonlarla aynı hizada */}
        <div className={`grid transition-[grid-template-rows] ${EASE} ${mini ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
          <div className="min-h-0 overflow-hidden">
            {mini && (
              <div className="ml-px mb-1 flex flex-col gap-1 animate-in fade-in-0 duration-200">
                <ThemeToggle />
                <PrivacyToggle />
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 mb-1">
          <Link
            href="/settings"
            title={mini ? 'Ayarlar' : undefined}
            aria-label={mini ? 'Ayarlar' : undefined}
            className={`${row} ${rowPad} ${rowState(pathname === '/settings')} flex-1 min-w-0`}
          >
            <Ico as={Settings} />
            <span className={`${fade} flex-1 min-w-0`}>Ayarlar</span>
            {/* Veri sağlığı: başlıktaki "N sorun" işaretiyle aynı sayı */}
            {healthCount > 0 && !mini && (
              <span className={fade} data-testid="settings-health-badge">
                <Badge n={healthCount} tone="warn" title="Veri sağlığı: olası sorun" />
              </span>
            )}
          </Link>
          {!mini && (
            <div className={`flex items-center gap-1 ${fade}`}>
              <ThemeToggle />
              <PrivacyToggle />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          title={mini ? 'Çıkış Yap' : undefined}
          aria-label={mini ? 'Çıkış Yap' : undefined}
          className={`${row} ${rowPad} text-muted-foreground hover:text-destructive hover:bg-destructive/5 !text-[13px]`}
        >
          <LogOut size={18} strokeWidth={1.5} className="flex-shrink-0" aria-hidden />
          <span className={fade}>Çıkış Yap</span>
        </button>
      </div>
    </div>
    </aside>

    {/* ── Yan sütun ──
       Kenar çubuğunun yanına yerleşen gerçek bir sütun (Ayarlar sütunu gibi):
       içeriği yana iter, kendi zemini ve kenar çizgisi var. Genişlik açılıp
       kapanırken yumuşakça değişir; içerik sabit genişlikte kayarak belirir. */}
    <div
      id="sidebar-flyout"
      role="region"
      aria-label={shownItem?.label}
      aria-hidden={!flyout}
      inert={!flyout}
      className={[
        'hidden lg:block print:hidden h-screen sticky top-0 shrink-0 overflow-hidden',
        `transition-[width] ${EASE} motion-reduce:transition-none`,
        flyout ? (shownItem?.expand === 'accounts' ? 'w-72' : 'w-60') : 'w-0',
      ].join(' ')}
    >
      <div
        className={[
          `${shownItem?.expand === 'accounts' ? 'w-72' : 'w-60'} h-full flex flex-col bg-muted/30 border-r border-border`,
          `transition-[transform,opacity] ${EASE} motion-reduce:transition-none`,
          flyout ? 'translate-x-0 opacity-100' : '-translate-x-4 opacity-0',
        ].join(' ')}
      >
        {shownItem && (
          // Bölümler arası geçişte içerik yumuşakça yer değiştirir.
          <div key={shownItem.href} className="flex flex-col min-h-0 h-full animate-in fade-in-0 duration-200 motion-reduce:animate-none">
            <div className="h-[76px] px-4 flex items-center gap-2 flex-shrink-0 border-b border-border">
              {/* Bölümün adı: tıklanan bir menü öğesi DEĞİL, panelin başlığı. */}
              <h2 className="flex-1 min-w-0 truncate text-base font-semibold tracking-tight text-foreground">{shownItem.label}</h2>
              <button
                type="button"
                onClick={close}
                aria-label="Paneli kapat"
                title="Kapat (Esc)"
                className="w-7 h-7 -mr-1 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <X size={16} strokeWidth={1.5} aria-hidden />
              </button>
            </div>
            <nav className="flex-1 min-h-0 overflow-y-auto px-2 pt-3 pb-4 flex flex-col gap-0.5">
              {flyoutBody(shownItem.href)}
            </nav>
          </div>
        )}
      </div>
    </div>
    </>
  )
}