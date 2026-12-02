'use client'

import Link from 'next/link'
import { WorkspaceSwitcher } from '@/components/layout/WorkspaceSwitcher'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { PrivacyToggle } from '@/components/layout/PrivacyToggle'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { useSyncExternalStore } from 'react'
import { openCommandPalette, shortcutLabel } from '@/components/layout/command-palette/useCommandPalette'
import { resolveBudgetCategories } from '@/lib/utils/calculations'
import { formatCompact, formatWhole } from '@/lib/utils/currency'
import {
  House, WalletCards, ArrowLeftRight, Upload, Tag, Hash, TrendingUp, ChartColumn, ChartPie,
  ChartSpline, PiggyBank, Target, HandCoins, CalendarCheck, CalendarDays, Repeat, Layers,
  Users, UserRound, Settings, LogOut, Search, PanelLeft, ChevronRight, Star, Circle,
  type LucideIcon,
} from 'lucide-react'
import { NAV_GROUPS, activeNavHref, type NavItem } from './nav'
import { useSidebarData } from './useSidebarData'
import type { Account } from '@/types'
import { useCollapsed, useFavorites, type FavoriteKey } from './useSidebarPrefs'

/* ── Varyant: SADE ────────────────────────────────────────────────────────
   Beyaz zemin, ince çizgili gri ikonlar, koyu metin. Seçili satır yalnızca
   açık gri bir zeminle ayrılır (aksan rengi yok). İlk grup başlıksız durur,
   ardından "Favoriler" ve diğer gruplar sade gri başlıklarla gelir.
   Panel simgesi kenar çubuğunu yalnızca ikonlara daraltır. */

const row = 'flex items-center gap-3 w-full rounded-[9px] text-[14px] font-medium transition-colors duration-100'
const rowPad = (mini: boolean) => (mini ? 'justify-center h-9 w-9 mx-auto' : 'px-2.5 h-9')
const rowState = (active: boolean) =>
  active ? 'bg-secondary text-foreground' : 'text-foreground/85 hover:text-foreground hover:bg-secondary/60'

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
  '/debts': HandCoins,
  '/payments': CalendarCheck,
  '/kart-takvimi': CalendarDays,
  '/recurring': Repeat,
  '/subscriptions': Layers,
  '/aile-uyeleri': Users,
  '/alicilar': UserRound,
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
        'min-w-[18px] h-[18px] px-1.5 rounded-full text-[11px] font-semibold tabular-nums leading-none flex items-center justify-center flex-shrink-0',
        tone === 'danger' ? 'bg-destructive/15 text-destructive' : 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
      ].join(' ')}
    >
      {n}
    </span>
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

export function SidebarPanel() {
  // Kısayol ipucu platforma bağlı (Mac'te ⌘K); sunucuda ve ilk karede "Ctrl K".
  const shortcut = useSyncExternalStore(noopSubscribe, shortcutLabel, () => 'Ctrl K')
  const {
    pathname, accounts, budgets, allCategories, dueCount, paymentAlertCount, draftCount,
    totalWealth, animTotalWealth,
    isOnAccounts, accountsOpen, setAccountsOpen,
    isOnBudgets, budgetsOpen, setBudgetsOpen,
    handleSignOut,
  } = useSidebarData()
  const { collapsed: mini, setCollapsed } = useCollapsed()
  const { favorites: savedFavs, setFavorites } = useFavorites()

  const activeHref = activeNavHref(pathname)

  // Hiç favori seçilmemişse ilk üç hesap gösterilir; yıldızla değiştirilebilir.
  const favKeys: FavoriteKey[] = savedFavs ?? accounts.slice(0, 3).map(a => `account:${a.id}` as const)
  const isFav = (k: FavoriteKey) => favKeys.includes(k)
  const toggleFav = (k: FavoriteKey) =>
    setFavorites(isFav(k) ? favKeys.filter(x => x !== k) : [...favKeys, k])

  const favRows = favKeys.flatMap((k): FavRow[] => {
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
        className={`${row} ${rowPad(mini)} ${rowState(active)} relative`}
      >
        <Ico as={NAV_ICONS[item.href] ?? Circle} />
        {!mini && <span className="flex-1 min-w-0 truncate">{item.label}</span>}
        {!mini && badgeFor(item)}
        {mini && hasBadge(item) && (
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-orange-500" aria-hidden />
        )}
      </Link>
    )
  }

  function expandRow(item: NavItem, active: boolean, open: boolean, onToggle: () => void) {
    if (mini) return navLink(item, active)
    return (
      <button type="button" onClick={onToggle} aria-expanded={open} className={`${row} ${rowPad(false)} ${rowState(active)}`}>
        <Ico as={NAV_ICONS[item.href] ?? Circle} />
        <span className="flex-1 text-left">{item.label}</span>
        <ChevronRight size={15} strokeWidth={1.5} className={`text-muted-foreground transition-transform duration-200 ${open ? 'rotate-90' : ''}`} aria-hidden />
      </button>
    )
  }

  const subLink = (active: boolean) =>
    `flex items-center gap-2.5 w-full h-8 pl-[42px] pr-8 rounded-[8px] text-[13px] transition-colors ${
      active ? 'bg-secondary text-foreground font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60'
    }`

  return (
    <aside
      className={[
        'hidden lg:flex print:hidden flex-col h-screen sticky top-0 shrink-0 bg-sidebar border-r border-border',
        'transition-[width] duration-200 motion-reduce:transition-none',
        mini ? 'w-[68px]' : 'w-64',
      ].join(' ')}
    >
      {/* ── Başlık: çalışma alanı + daraltma ── */}
      <div className={`flex-shrink-0 pt-5 pb-3 ${mini ? 'px-2 flex flex-col items-center gap-2' : 'px-3 flex items-center gap-1'}`}>
        {mini ? (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title="Kenar çubuğunu genişlet"
            aria-label="Kenar çubuğunu genişlet"
            className="w-8 h-8 rounded-[8px] bg-primary text-primary-foreground flex items-center justify-center text-sm font-bold"
          >
            F
          </button>
        ) : (
          <div className="flex-1 min-w-0">
            <WorkspaceSwitcher brand />
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed(!mini)}
          title={mini ? 'Kenar çubuğunu genişlet' : 'Kenar çubuğunu daralt'}
          aria-label={mini ? 'Kenar çubuğunu genişlet' : 'Kenar çubuğunu daralt'}
          className="w-8 h-8 rounded-[8px] flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors flex-shrink-0"
        >
          <PanelLeft size={18} strokeWidth={1.5} aria-hidden />
        </button>
      </div>

      {/* ── Arama ── */}
      <div className={`flex-shrink-0 pb-2 ${mini ? 'px-2' : 'px-3'}`}>
        <button
          type="button"
          onClick={openCommandPalette}
          title={mini ? `Ara (${shortcut})` : undefined}
          aria-label="Ara"
          aria-keyshortcuts="Control+K Meta+K"
          className={`${row} ${rowPad(mini)} ${rowState(false)} !text-muted-foreground`}
        >
          <Ico as={Search} />
          {!mini && <span className="flex-1 text-left">Ara</span>}
          {!mini && <kbd className="font-sans text-[11px] text-muted-foreground/80">{shortcut}</kbd>}
        </button>
      </div>

      {/* ── Menü ── */}
      <nav className={`flex-1 min-h-0 overflow-y-auto pb-3 flex flex-col ${mini ? 'px-2' : 'px-3'}`}>
        {NAV_GROUPS.map((group, gi) => (
          <div key={group.title} className="flex flex-col gap-px">
            {gi > 0 && (mini ? <div className="h-px bg-border mx-2 my-3" /> : <div className={sectionTitle}>{group.title}</div>)}

            {group.items.map((item, ii) => {
              if (item.expand === 'accounts') {
                return (
                  <div key={item.href} className="flex flex-col gap-px">
                    {expandRow(item, isOnAccounts && (mini || !accountsOpen), accountsOpen, () => setAccountsOpen(o => !o))}
                    {!mini && accountsOpen && (
                      <div className="flex flex-col gap-px py-0.5">
                        <Link href="/accounts" className={subLink(pathname === '/accounts')}>Tüm Hesaplar</Link>
                        {accounts.map(account => {
                          const key = `account:${account.id}` as const
                          return (
                            <div key={account.id} className="group relative">
                              <Link href={`/accounts/${account.id}`} className={subLink(pathname === `/accounts/${account.id}`)}>
                                <AccountAvatar account={account} size="xs" />
                                <span className="flex-1 min-w-0 truncate">{account.name}</span>
                                <span className={`flex-shrink-0 tabular-nums text-[11px] font-medium group-hover:opacity-0 ${account.balance < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                                  {formatWhole(account.balance, account.currency)}
                                </span>
                              </Link>
                              <StarButton on={isFav(key)} onToggle={() => toggleFav(key)} label={account.name} />
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              }

              if (item.expand === 'budgets') {
                return (
                  <div key={item.href} className="flex flex-col gap-px">
                    {expandRow(item, isOnBudgets && (mini || !budgetsOpen), budgetsOpen, () => setBudgetsOpen(o => !o))}
                    {!mini && budgetsOpen && (
                      <div className="flex flex-col gap-px py-0.5">
                        <Link href="/budgets" className={subLink(pathname === '/budgets')}>Tüm Bütçeler</Link>
                        {budgets.map(budget => {
                          const { cats, label } = resolveBudgetCategories(budget, allCategories)
                          const key = `budget:${budget.id}` as const
                          return (
                            <div key={budget.id} className="group relative">
                              <Link href={`/budgets/${budget.id}`} className={subLink(pathname === `/budgets/${budget.id}`)}>
                                {cats.length > 0 && (
                                  <span className="flex items-center gap-0.5 flex-shrink-0">
                                    {cats.slice(0, 3).map(c => <CategoryIcon key={c.id} icon={c.icon} color={c.color} size={14} />)}
                                  </span>
                                )}
                                <span className="truncate">{label}</span>
                              </Link>
                              <StarButton on={isFav(key)} onToggle={() => toggleFav(key)} label={label} />
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              }

              if (item.sub) {
                if (mini) return null
                // Alt sayfalar yalnızca üst bölümdeyken (ya da bekleyen iş varken) görünür.
                const parent = group.items.slice(0, ii).reverse().find(x => !x.sub)
                const inSection = !!parent && !!activeHref && (activeHref === parent.href || activeHref.startsWith(parent.href + '/'))
                if (!inSection && !hasBadge(item)) return null
                const active = activeHref === item.href
                return (
                  <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined} className={`${subLink(active)} !pr-2.5`}>
                    <span className="flex-1 min-w-0 truncate">{item.label}</span>
                    {badgeFor(item)}
                  </Link>
                )
              }

              return navLink(item, activeHref === item.href)
            })}

            {/* Favoriler ilk grubun hemen ardından */}
            {gi === 0 && favRows.length > 0 && (
              <div className="flex flex-col gap-px">
                {mini ? <div className="h-px bg-border mx-2 my-3" /> : <div className={sectionTitle}>Favoriler</div>}
                {favRows.map(f => {
                  const active = pathname === f.href
                  return (
                    <div key={f.key} className="group relative">
                      <Link
                        href={f.href}
                        title={mini ? f.label : undefined}
                        aria-label={mini ? f.label : undefined}
                        aria-current={active ? 'page' : undefined}
                        className={`${row} ${rowPad(mini)} ${rowState(active)} ${mini ? '' : 'pr-8'}`}
                      >
                        <span className="w-[18px] h-[18px] flex items-center justify-center flex-shrink-0">
                          {f.account
                            ? <AccountAvatar account={f.account} size="xs" />
                            : f.cat
                              ? <CategoryIcon icon={f.cat.icon} color={f.cat.color} size={10} />
                              : <Ico as={PiggyBank} />}
                        </span>
                        {!mini && <span className="flex-1 min-w-0 truncate">{f.label}</span>}
                      </Link>
                      {!mini && <StarButton on hoverOnly onToggle={() => toggleFav(f.key)} label={f.label} />}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ))}
      </nav>

      {/* ── Alt şerit: net varlık, ayarlar, tema, gizlilik, çıkış ── */}
      <div className={`flex-shrink-0 border-t border-border pt-3 pb-4 flex flex-col gap-1 ${mini ? 'px-2 items-center' : 'px-3'}`}>
        {!mini && (
          <Link href="/dashboard" className="px-2.5 pb-1 flex items-baseline justify-between gap-2 rounded-[8px]" title="Toplam net varlık">
            <span className="text-[12px] text-muted-foreground">Net varlık</span>
            <span className={`text-[14px] font-semibold tabular-nums ${totalWealth >= 0 ? 'text-foreground' : 'text-destructive'}`}>
              {formatCompact(animTotalWealth)}
            </span>
          </Link>
        )}
        <div className={mini ? 'flex flex-col items-center gap-1' : 'flex items-center gap-1'}>
          <Link
            href="/settings"
            title={mini ? 'Ayarlar' : undefined}
            aria-label={mini ? 'Ayarlar' : undefined}
            className={`${row} ${rowPad(mini)} ${rowState(pathname === '/settings')} ${mini ? '' : 'flex-1'}`}
          >
            <Ico as={Settings} />
            {!mini && <span>Ayarlar</span>}
          </Link>
          <ThemeToggle />
          <PrivacyToggle />
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          title={mini ? 'Çıkış Yap' : undefined}
          aria-label={mini ? 'Çıkış Yap' : undefined}
          className={`${row} ${rowPad(mini)} text-muted-foreground hover:text-destructive hover:bg-destructive/5 !text-[13px]`}
        >
          <LogOut size={18} strokeWidth={1.5} className="flex-shrink-0" aria-hidden />
          {!mini && <span>Çıkış Yap</span>}
        </button>
      </div>
    </aside>
  )
}
