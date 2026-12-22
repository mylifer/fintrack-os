'use client'

import { dueRecurring, useSettledRecurring } from '@/store/recurring-settled'
import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import {
  useAccountStore, useBudgetStore, useCategoryStore, useDebtStore, usePaymentsStore,
  useTransactionStore,
} from '@/store'
import { calcAvailableCredit, calcPendingInstallments, calcPeriodFlow, resolveBudgetCategories, topLevelBudgets } from '@/lib/utils/calculations'
import { assignCardPayments, buildSchedule, buildTargets, isActionable, monthOf, shiftMonth } from '@/lib/payments/schedule'
import { formatCurrency } from '@/lib/utils/currency'
import { currentMonthYear, formatDateShort, getPeriodRangeAt, today } from '@/lib/utils/date'
import { subMoney, toMajor, toMinor } from '@/lib/utils/money'
import { useAccountOrder, applyOrder } from '@/components/layout/sidebar/useSidebarPrefs'
import { Icon, IC } from '@/components/layout/sidebar/icons'
import { TransactionList } from '@/components/transactions/TransactionList'
import { useSettingsStore } from '@/store/settings.store'
import { recentTransactions } from '@/lib/utils/recent'
import { RecentFutureToggle } from './RecentFutureToggle'
import { HealthStrip } from './HealthStrip'
import type { Account, Transaction } from '@/types'
import { useToday } from '@/lib/hooks/useToday'

/* ── Telefon ana sayfası (Ara 2026 mobil yeniden tasarım, yön B) ─────────────
   Kullanıcı telefonda üç şey yapıyor: durumu kontrol etmek, işlemlere bakmak,
   bütçe ve ödemeleri izlemek. Masaüstü panosu (dönem sekmeleri, KPI kartları,
   grafikler) telefonda ~3200 px uzunluğundaydı ve net varlık üç kez
   görünüyordu. Burada yalnız:
     1. Kaydırılabilir kart şeridi: önce Toplam (net varlık), sonra her hesap
     2. Bu ayın Gelir / Gider / Kalan bütçe özeti
     3. Son eklenen işlemler
     4. "Dikkat": aşılan bütçeler, yaklaşan ödemeler, onay bekleyenler
        (ekstreyle fark uyarısı kullanıcı isteğiyle kaldırıldı, 11 Ara 2026)
   Sayılar masaüstüyle aynı kaynaktan gelir (net varlık sayfadan verilir). */

const ACCOUNT_TYPE: Record<string, string> = {
  cash: 'Nakit', checking: 'Vadesiz', savings: 'Vadeli',
  credit_card: 'Kredi kartı', investment: 'Yatırım', loan: 'Kredi',
}

/** Ödeme uyarısı için ufuk: son günü bu kadar gün içinde olanlar listelenir. */
const PAYMENT_HORIZON_DAYS = 15
const MAX_ALERTS = 6

interface Props {
  /** Masaüstü panosuyla aynı net varlık (hesaplar + portföy − borç yükü). */
  netWorth: number
  /** Fiyatı/kuru bilinmediği için toplama katılmayanlar ("AFA fiyatı bekleniyor"); yoksa null. */
  valuationNote?: string | null
  /** Gelir/gider akışı için işlemler (taksitler toplu, fon anahtarına göre süzülmüş). */
  flowTxs: Transaction[]
  /** Bütçe harcaması için işlemler (taksitler toplu). */
  reportTxs: Transaction[]
}

export function MobileDashboard({ netWorth, valuationNote = null, flowTxs, reportTxs }: Props) {
  const storeAccounts = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const { order } = useAccountOrder()
  const accounts = useMemo(() => applyOrder(storeAccounts, order), [storeAccounts, order])
  const allTransactions = useTransactionStore(s => s.transactions)

  // Gün/ay dönümünde açık kalan PWA eski ayda takılı kalmasın: dönem bugüne bağlı.
  const todayStr = useToday()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const month = useMemo(() => getPeriodRangeAt('monthly', 0), [todayStr])
  const { income, expense } = useMemo(() => calcPeriodFlow(flowTxs, month.from, month.to), [flowTxs, month])

  const getBudgets = useBudgetStore(s => s.getMonthBudgets)
  // Bütçe listesi store'daki bütçelere de bağlı: seçici değişince yeniden hesaplanır
  const budgetRows = useBudgetStore(s => s.budgets)
  const budgets = useMemo(
    () => { void budgetRows; void todayStr; return getBudgets(currentMonthYear(), reportTxs) },
    [getBudgets, reportTxs, budgetRows, todayStr],
  )
  // İç içe bütçeler (Yemek ⊃ Restoran) bir kez sayılır: üst bütçe altı kapsar.
  const allCategories = useCategoryStore(s => s.categories)
  const budgetLeft = toMajor(topLevelBudgets(budgets, allCategories).reduce((s, b) => s + Math.max(0, toMinor(b.remaining)), 0))

  return (
    <div className="pb-6">
      <header className="px-4 pt-4">
        <h1 className="text-2xl font-semibold text-foreground">Ana Sayfa</h1>
      </header>

      <CardStrip accounts={accounts} transactions={allTransactions} netWorth={netWorth} valuationNote={valuationNote} />

      <div className="grid grid-cols-3 gap-2 px-4 mt-4" data-testid="mobile-month-stats">
        <Stat label="Gelir" value={formatCurrency(income, 'TRY')} tone="pos" />
        <Stat label="Gider" value={formatCurrency(expense, 'TRY')} />
        {budgets.length > 0
          ? <Stat label="Kalan bütçe" value={formatCurrency(budgetLeft, 'TRY')} href="/budgets" />
          : <Stat label="Net" value={formatCurrency(subMoney(income, expense), 'TRY')} tone={subMoney(income, expense) < 0 ? 'neg' : undefined} />}
      </div>

      {/* Durum şeridi: özgürlük ayı, aylık açık/fazla, en büyük tek varlık */}
      <HealthStrip />

      {/* Önce son işlemler, sonra Dikkat (kullanıcı talebi, 8 Ara 2026) */}
      <section className="mt-6 px-4" aria-labelledby="mob-recent">
        <div className="flex items-center justify-between pb-2">
          <h2 id="mob-recent" className="text-base font-semibold text-foreground">Son işlemler</h2>
          <span className="flex items-center gap-4">
            <RecentFutureToggle />
            <Link href="/transactions/recent" className="text-sm text-muted-foreground active:text-foreground">Tümü</Link>
          </span>
        </div>
        <RecentList />
      </section>

      <Alerts budgets={budgets} />
    </div>
  )
}

/* ── Kart şeridi ─────────────────────────────────────────────────────────── */

function CardStrip({ accounts, transactions, netWorth, valuationNote }: { accounts: Account[]; transactions: Transaction[]; netWorth: number; valuationNote: string | null }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const count = accounts.length + 1

  function onScroll() {
    const el = scroller.current
    if (!el) return
    const first = el.firstElementChild as HTMLElement | null
    if (!first) return
    const step = first.offsetWidth + 12 // kart + gap-3
    setActive(Math.min(count - 1, Math.max(0, Math.round(el.scrollLeft / step))))
  }

  return (
    <div className="mt-3">
      <div
        ref={scroller}
        onScroll={onScroll}
        data-testid="mobile-card-strip"
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-px-4 px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <Link
          href="/accounts"
          className="snap-start flex-none w-[85%] max-w-sm h-44 rounded-3xl p-5 flex flex-col justify-between text-white bg-gradient-to-br from-zinc-900 to-zinc-700 dark:from-zinc-800 dark:to-zinc-700"
        >
          <span className="flex items-start justify-between gap-2">
            <b className="text-base font-semibold">Toplam</b>
            <span className="text-sm opacity-80">{accounts.length} hesap</span>
          </span>
          <span>
            <span className="block text-sm opacity-80">Net varlık</span>
            <span className="block text-3xl font-bold tabular-nums truncate">{formatCurrency(netWorth, 'TRY')}</span>
            {valuationNote && (
              <span className="block text-xs opacity-80 truncate" data-testid="mobile-valuation-note">
                {valuationNote} · toplama katılmadı
              </span>
            )}
          </span>
        </Link>
        {accounts.map(a => <AccountCard key={a.id} account={a} transactions={transactions} />)}
      </div>
      {count > 1 && count <= 12 && (
        <div className="flex justify-center gap-1.5 pt-3" aria-hidden>
          {Array.from({ length: count }, (_, i) => (
            <i key={i} className={`h-1.5 rounded-full transition-all ${i === active ? 'w-4 bg-foreground' : 'w-1.5 bg-border'}`} />
          ))}
        </div>
      )}
    </div>
  )
}

/* Kredi kartı telefonda da TOPLAM borcu gösterir (bakiye + vadesi gelmemiş
   taksitler) ve kullanılabilir limit bankayla aynı kuralla hesaplanır —
   masaüstündeki Hesaplar kartıyla, kenar çubuğuyla ve kart detayıyla birebir
   aynı rakamlar. Eskiden ham bakiye ve `limit + bakiye` yazıyordu: aynı kart
   telefonda −6.000 / 54.000, bilgisayarda −12.000 / 48.000 görünüyordu. */
function AccountCard({ account: a, transactions }: { account: Account; transactions: Transaction[] }) {
  const card = a.type === 'credit_card'
  const pending = card ? calcPendingInstallments(a, transactions) : 0
  const shown = a.balance - pending
  const available = card ? calcAvailableCredit(a, transactions) : 0
  const debt = card && shown < 0
  const sub = card
    ? (debt ? 'Borç' : 'Bakiye') + (a.creditLimit ? ` · kullanılabilir ${formatCurrency(Math.max(0, available), a.currency)}` : '')
    : 'Bakiye'
  return (
    <Link
      href={`/accounts/${a.id}`}
      className="snap-start flex-none w-[85%] max-w-sm h-44 rounded-3xl p-5 flex flex-col justify-between text-white"
      style={{ background: `linear-gradient(135deg, ${a.color}, ${a.color}cc)` }}
    >
      <span className="flex items-start justify-between gap-2">
        <b className="text-base font-semibold truncate">{a.name}</b>
        <span className="text-sm opacity-85 shrink-0">{ACCOUNT_TYPE[a.type] ?? a.type}</span>
      </span>
      <span className="min-w-0">
        <span className="block text-sm opacity-85 truncate">{sub}</span>
        <span className="block text-3xl font-bold tabular-nums truncate">{formatCurrency(shown, a.currency)}</span>
        {pending > 0 && (
          <span className="block text-xs opacity-85 tabular-nums truncate">
            Vadesi gelen {formatCurrency(Math.abs(a.balance), a.currency)}
          </span>
        )}
      </span>
    </Link>
  )
}

/* ── Ay özeti ────────────────────────────────────────────────────────────── */

function Stat({ label, value, tone, href }: { label: string; value: string; tone?: 'pos' | 'neg'; href?: string }) {
  const color = tone === 'pos' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'neg' ? 'text-destructive' : 'text-foreground'
  const body = (
    <>
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <span className={`block text-sm font-bold tabular-nums truncate ${color}`}>{value}</span>
    </>
  )
  const cls = 'min-w-0 rounded-2xl border border-border bg-card px-3 py-2.5'
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}

/* ── Dikkat listesi ──────────────────────────────────────────────────────── */

type Tone = 'danger' | 'warn' | 'info'
interface Alert { key: string; pill: string; tone: Tone; title: string; sub: string; href: string; order: number }

const PILL: Record<Tone, string> = {
  danger: 'bg-destructive/15 text-destructive',
  warn:   'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  info:   'bg-sky-500/15 text-sky-700 dark:text-sky-300',
}

function Alerts({ budgets }: { budgets: ReturnType<ReturnType<typeof useBudgetStore.getState>['getMonthBudgets']> }) {
  const categories   = useCategoryStore(s => s.categories)
  const accounts     = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const allAccounts  = useAccountStore(s => s.accounts)
  const transactions = useTransactionStore(s => s.transactions)
  const debts        = useDebtStore(s => s.debts)
  const plans        = usePaymentsStore(s => s.plans)
  const occurrences  = usePaymentsStore(s => s.occurrences)
  const dueCount     = dueRecurring(useSettledRecurring()).length

  const payments = useMemo(() => {
    const todayStr = today()
    const current = monthOf(todayStr)
    const targets = buildTargets({ accounts, debts, plans })
    if (targets.length === 0) return []
    // Gecikmişler de görünsün: takip başlangıcından gelecek aya kadar
    const from = targets.reduce((m, t) => (t.startMonth < m ? t.startMonth : m), current)
    return buildSchedule({
      targets, occurrences, transactions, from, to: shiftMonth(current, 1), todayStr,
      cardPayments: assignCardPayments(allAccounts, transactions),
    }).filter(r => isActionable(r) && !r.outOfRange && r.daysLeft <= PAYMENT_HORIZON_DAYS)
  }, [accounts, allAccounts, debts, plans, occurrences, transactions])

  const alerts: Alert[] = []
  for (const b of budgets) {
    if (b.status === 'ok') continue
    const { label } = resolveBudgetCategories(b, categories)
    const over = b.status === 'exceeded'
    alerts.push({
      key: `b:${b.id}`,
      pill: over ? 'Aşıldı' : `%${Math.round(b.percentUsed)}`,
      tone: over ? 'danger' : 'warn',
      title: `${label} bütçesi`,
      sub: `${formatCurrency(b.spent, 'TRY')} / ${formatCurrency(b.limit, 'TRY')}`,
      href: `/budgets/${b.id}`,
      order: over ? 1 : 3,
    })
  }
  for (const r of payments) {
    const late = r.daysLeft < 0
    const pill = late ? 'Gecikti' : r.daysLeft === 0 ? 'Bugün' : `${r.daysLeft} gün`
    // Tutar girilmemiş kartta kartın güncel borcu yol gösterir
    const amount = r.amount != null
      ? formatCurrency(r.remaining, r.target.currency)
      : r.target.kind === 'card' && r.target.outstanding > 0
        ? `borç ${formatCurrency(r.target.outstanding, r.target.currency)}`
        : 'tutar girilmedi'
    alerts.push({
      key: `p:${r.id}`,
      pill,
      tone: r.daysLeft <= 0 ? 'danger' : r.daysLeft <= 3 ? 'warn' : 'info',
      title: `${r.target.name} son ödeme`,
      sub: `${formatDateShort(r.dueDate)} · ${amount}`,
      href: '/payments',
      order: r.daysLeft <= 0 ? 0 : 2,
    })
  }
  if (dueCount > 0) {
    alerts.push({
      key: 'recurring',
      pill: 'Onay',
      tone: 'warn',
      title: `${dueCount} tekrarlayan işlem onay bekliyor`,
      sub: 'Onaylayınca işlem olarak eklenir',
      href: '/recurring',
      order: 2,
    })
  }
  alerts.sort((a, b) => a.order - b.order)
  const shown = alerts.slice(0, MAX_ALERTS)

  return (
    <section className="mt-6 px-4" aria-labelledby="mob-alerts">
      <h2 id="mob-alerts" className="pb-2 text-base font-semibold text-foreground">Dikkat</h2>
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Her şey yolunda: aşılan bütçe ya da yaklaşan ödeme yok.
        </p>
      ) : (
        <ul className="rounded-2xl border border-border bg-card divide-y divide-border overflow-hidden" data-testid="mobile-alerts">
          {shown.map(a => (
            <li key={a.key}>
              <Link href={a.href} className="flex items-center gap-3 px-4 py-3 active:bg-secondary/60">
                <span className={`shrink-0 min-w-16 text-center rounded-full px-2 py-1 text-xs font-semibold ${PILL[a.tone]}`}>{a.pill}</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground truncate">{a.title}</span>
                  <span className="block text-xs text-muted-foreground truncate tabular-nums">{a.sub}</span>
                </span>
                <Icon d={IC.chevron} size={16} className="shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/* ── Son işlemler ────────────────────────────────────────────────────────── */

const RECENT_COUNT = 5

function RecentList() {
  const transactions = useTransactionStore(s => s.transactions)
  const showFuture = useSettingsStore(s => s.recentShowFuture)
  // Son eklenenler: ekleme zamanına göre (masaüstündeki "Son İşlemler" ile aynı);
  // gelecek tarihliler kutu işaretlenmedikçe gizli
  const recent = useMemo(
    () => recentTransactions(transactions, RECENT_COUNT, showFuture),
    [transactions, showFuture],
  )
  return (
    <TransactionList
      transactions={recent}
      showAccount
      heightClass="max-h-[26rem]"
      emptyTitle="Henüz işlem yok"
      emptyDescription="Sağ üstteki + ile ilk işlemini ekle."
    />
  )
}
