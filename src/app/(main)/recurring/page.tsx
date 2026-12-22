'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { IconX } from '@tabler/icons-react'
import { Header }             from '@/components/layout/Header'
import { Button }             from '@/components/ui/button'
import { CategoryIcon }       from '@/components/categories/CategoryIcon'
import { EmptyState }         from '@/components/ui/EmptyState'
import { Badge }              from '@/components/ui/Badge'
import { Modal }              from '@/components/ui/Modal'
import { SelectField }        from '@/components/ui/Select'
import { CurrencyInput }      from '@/components/ui/CurrencyInput'
import { MonthPicker }        from '@/components/ui/MonthPicker'
import {
  useRecurringStore, useAccountStore, useCategoryStore, useUIStore, useTransactionStore,
} from '@/store'
import { useRecurringSuggestionsStore } from '@/store/recurring-suggestions.store'
import { detectRecurring, suggestionToRecurring, type RecurringSuggestion } from '@/lib/utils/recurring-detect'
import { detectPriceChanges, type RecurringPriceChange } from '@/lib/utils/recurring-price-change'
import { dueRecurring, useSettledRecurring } from '@/store/recurring-settled'
import { approveRecurring }   from '@/lib/utils/recurring-actions'
import { groupSubscriptions, linkRecurringToSubscriptions, type SubscriptionGroup } from '@/lib/utils/subscriptions'
import { amountAt, amountSteps, nextChangeAfter, next12Months, normalizeChanges, type AmountStep } from '@/lib/utils/recurring-amount'
import type { RecurringSettlement } from '@/lib/utils/recurring-settle'
import { recurringOccurrences, rescheduledNextDue }  from '@/lib/utils/recurrence'
import { formatCurrency, parseCurrencyInput, formatCurrencyInputLive } from '@/lib/utils/currency'
import { compareCategoriesByName } from '@/lib/utils/categories'
import { today, formatDate }  from '@/lib/utils/date'
import { useIsMobile }        from '@/lib/hooks/useIsMobile'
import { cn }                 from '@/lib/utils'
import { useShallow }         from 'zustand/react/shallow'
import type { Account, Category, RecurringTransaction, RecurringFrequency } from '@/types'

/* ── Tekrarlayan İşlemler (kullanıcı seçimi A, Ara 2026) ─────────────────────
   Solda liste (bekleyen / önerilen / aktif / duraklatılan), sağda seçilen
   kaydın düzenleme paneli; telefonda panel pencerede açılır. Panelde sık
   değişen alanlar yerinde düzenlenir; tutar "Tutar takvimi"nden yönetilir:
   "şu aydan itibaren şu tutar" adımları (lib/utils/recurring-amount). Daha
   önce oluşmuş işlemler eski tutarda kalır. */

const FREQ_LABEL: Record<RecurringFrequency, string> = {
  daily:   'Günlük',
  weekly:  'Haftalık',
  monthly: 'Aylık',
  yearly:  'Yıllık',
}
const TYPE_LABEL = { income: 'Gelir', expense: 'Gider', transfer: 'Transfer' } as const

const month = (ym: string) => formatDate(`${ym}-01`, 'MMM yyyy')
const amountClass = (r: Pick<RecurringTransaction, 'type'>) =>
  r.type === 'income' ? 'text-green-600' : r.type === 'transfer' ? 'text-blue-500' : 'text-destructive'
const sign = (r: Pick<RecurringTransaction, 'type'>) => (r.type === 'income' ? '+' : r.type === 'expense' ? '−' : '')

/** Takvimin anlatımı: "her ayın 1'i", "her yıl 3 Nisan" */
function scheduleText(r: RecurringTransaction): string {
  const d = r.startDate
  if (r.frequency === 'monthly') return `her ayın ${Number(d.slice(8, 10))}. günü`
  if (r.frequency === 'yearly') return `her yıl ${formatDate(d, 'd MMMM')}`
  if (r.frequency === 'weekly') return `her ${formatDate(d, 'EEEE')}`
  return 'her gün'
}

/* ── Page ───────────────────────────────────────────────────────────── */

export default function RecurringPage() {
  const recurring     = useRecurringStore(s => s.recurring)
  // Gösterim: defterde ödemesi bulunan dönemler düşülmüş. Düzenleme ham kaydı kullanır.
  const settledRec    = useSettledRecurring()
  const skip          = useRecurringStore(s => s.skip)
  const addRecurring  = useRecurringStore(s => s.add)
  const updateRecurring = useRecurringStore(s => s.update)
  const accounts      = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const categories    = useCategoryStore(s => s.categories)
  const openModal     = useUIStore(s => s.openModal)
  const transactions  = useTransactionStore(s => s.transactions)
  const dismissed     = useRecurringSuggestionsStore(s => s.dismissed)
  const dismiss       = useRecurringSuggestionsStore(s => s.dismiss)
  const isMobile      = useIsMobile()

  const todayStr = today()

  // Geçmişten öneriler: şablonu olmayan aylık düzenli gelir/giderler
  const suggestions = useMemo(
    () => detectRecurring(transactions, recurring, { asOf: todayStr, dismissed }),
    [transactions, recurring, todayStr, dismissed],
  )
  // Tutarı değişenler: son gerçek ödeme şablonun tutarından farklı (zam, indirim)
  const priceChanges = useMemo(
    () => detectPriceChanges(transactions, recurring, { asOf: todayStr, dismissed }),
    [transactions, recurring, todayStr, dismissed],
  )
  const [addingKey, setAddingKey] = useState<string | null>(null)
  const [generatingId, setGeneratingId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  async function handleAddSuggestion(s: RecurringSuggestion) {
    if (addingKey) return
    setAddingKey(s.key)
    try {
      await addRecurring(suggestionToRecurring(s, crypto.randomUUID(), new Date().toISOString()))
    } catch (err) {
      console.error('[recurring:suggest-add]', err)
    } finally {
      setAddingKey(null)
    }
  }

  async function handleApplyPrice(c: RecurringPriceChange) {
    if (addingKey) return
    setAddingKey(c.key)
    try {
      // Geçmiş dönemler değişmez; ödeme ayından itibaren yeni tutar geçerli olur.
      await updateRecurring(c.recurring.id, {
        amountChanges: normalizeChanges([...(c.recurring.amountChanges ?? []), { from: c.from, amount: c.newAmount }]),
      })
    } catch (err) {
      console.error('[recurring:price-change]', err)
    } finally {
      setAddingKey(null)
    }
  }

  async function handleGenerate(r: RecurringTransaction) {
    if (generatingId) return
    setGeneratingId(r.id)
    try {
      // Paylaşılan onay mantığı (catch-up + deterministik id'ler), bkz. lib/utils/recurring-actions.ts
      await approveRecurring(r, todayStr)
    } catch (err) {
      console.error('[recurring:generate]', err)
    } finally {
      setGeneratingId(null)
    }
  }

  const due    = dueRecurring(settledRec, todayStr)
  const active = settledRec.recurring.filter(r => r.isActive && !due.some(d => d.id === r.id))
  const paused = recurring.filter(r => !r.isActive)
  const ordered = [...due, ...active, ...paused]
  // Masaüstünde panel boş kalmasın: seçim yoksa (ya da seçilen silindiyse) ilk kayıt
  const shown = ordered.find(r => r.id === selectedId) ?? (isMobile ? null : ordered[0] ?? null)
  // Panel ham kaydı düzenler: türetilmiş sıradaki tarih şablona geri yazılmasın
  const selected = shown && (recurring.find(r => r.id === shown.id) ?? null)

  const openAdd = () => openModal('add-recurring')

  // Abonelikler sayfasıyla bağ: şablon bir aboneliğe denk geliyorsa satırda
  // ona giden bağlantı durur (kayıtlar birleşmez).
  const subLinks = useMemo(
    () => linkRecurringToSubscriptions(recurring, groupSubscriptions(transactions)),
    [recurring, transactions],
  )
  const rowProps = (r: RecurringTransaction) => ({
    r, todayStr, accounts, categories, subscription: subLinks.get(r.id), settlement: settledRec.settled.get(r.id),
    selected: !isMobile && selected?.id === r.id,
    onSelect: () => setSelectedId(r.id),
  })

  const list = (
    <div className="flex flex-col gap-5 min-w-0">
      {due.length > 0 && (
        <section>
          <SectionTitle dot="bg-orange-500">Bekleyen · {due.length}</SectionTitle>
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {due.map(r => (
              <ListRow key={r.id} {...rowProps(r)} due>
                <button
                  type="button"
                  onClick={e => { e.stopPropagation(); void skip(r.id, todayStr) }}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground px-2 h-7 border border-border rounded-lg"
                  title="Bu sefer atla"
                >
                  Atla
                </button>
                <Button size="sm" onClick={e => { e.stopPropagation(); void handleGenerate(r) }} loading={generatingId === r.id}>
                  Onayla
                </Button>
              </ListRow>
            ))}
          </div>
        </section>
      )}

      {priceChanges.length > 0 && (
        <section>
          <SectionTitle dot="bg-amber-500">Tutarı değişen · {priceChanges.length}</SectionTitle>
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {priceChanges.map(c => (
              <PriceChangeRow
                key={c.key} c={c} accounts={accounts} categories={categories}
                isApplying={addingKey === c.key}
                onApply={() => handleApplyPrice(c)}
                onDismiss={() => dismiss(c.key)}
              />
            ))}
          </div>
        </section>
      )}

      {suggestions.length > 0 && (
        <section>
          <SectionTitle>Önerilen · geçmişinde her ay tekrarlayan {suggestions.length} işlem</SectionTitle>
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {suggestions.map(s => (
              <SuggestionRow
                key={s.key} s={s} accounts={accounts} categories={categories}
                isAdding={addingKey === s.key}
                onAdd={() => handleAddSuggestion(s)}
                onDismiss={() => dismiss(s.key)}
              />
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionTitle>Aktif · {active.length}</SectionTitle>
        {recurring.length === 0 ? (
          <EmptyState
            icon="↻"
            title="Tekrarlayan işlem yok"
            description="Kira, maaş, abonelik gibi düzenli işlemlerini buradan takip et."
            action={<Button size="sm" onClick={openAdd}>Ekle</Button>}
          />
        ) : active.length > 0 ? (
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {active.map(r => <ListRow key={r.id} {...rowProps(r)} />)}
          </div>
        ) : null}
      </section>

      {paused.length > 0 && (
        <section>
          <SectionTitle>Duraklatıldı · {paused.length}</SectionTitle>
          <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
            {paused.map(r => <ListRow key={r.id} {...rowProps(r)} />)}
          </div>
        </section>
      )}
    </div>
  )

  return (
    <>
      <Header title="Tekrarlayan İşlemler" action={{ label: 'Ekle', onClick: openAdd }} />

      <div className="p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] gap-5 items-start">
        {list}
        {!isMobile && (
          <aside className="lg:sticky lg:top-20" data-testid="recurring-panel">
            {selected ? (
              <RecurringEditor key={selected.id} r={selected} todayStr={todayStr} accounts={accounts} categories={categories} onClose={() => setSelectedId(null)} />
            ) : (
              <div className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground text-center">
                Düzenlemek için soldan bir kayıt seç.
              </div>
            )}
          </aside>
        )}
      </div>

      {isMobile && selected && (
        <Modal open onClose={() => setSelectedId(null)} title={selected.name}>
          <div data-testid="recurring-panel">
            <RecurringEditor key={selected.id} r={selected} todayStr={todayStr} accounts={accounts} categories={categories} onClose={() => setSelectedId(null)} embedded />
          </div>
        </Modal>
      )}
    </>
  )
}

function SectionTitle({ children, dot }: { children: React.ReactNode; dot?: string }) {
  return (
    <div className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-2">
      {dot && <span className={cn('w-1.5 h-1.5 rounded-full inline-block', dot)} />}
      {children}
    </div>
  )
}

function RowIcon({ r, categories }: { r: Pick<RecurringTransaction, 'categoryId' | 'type'>; categories: Category[] }) {
  const category = categories.find(c => c.id === r.categoryId)
  if (category) return <CategoryIcon icon={category.icon} color={category.color} size={18} />
  return (
    <span className="size-7 rounded-lg bg-muted flex items-center justify-center text-sm text-muted-foreground shrink-0" aria-hidden>
      {r.type === 'transfer' ? '⇄' : '↻'}
    </span>
  )
}

/* ── Liste satırı ───────────────────────────────────────────────────── */

function ListRow({
  r, todayStr, accounts, categories, selected, onSelect, due = false, children, subscription, settlement,
}: {
  r: RecurringTransaction
  /** Bu şablona denk gelen abonelik (Abonelikler sayfası) */
  subscription?: SubscriptionGroup
  /** Defterdeki ödemelerle kapanmış dönemler */
  settlement?: RecurringSettlement
  todayStr: string
  accounts: Account[]
  categories: Category[]
  selected: boolean
  onSelect: () => void
  due?: boolean
  children?: React.ReactNode
}) {
  const account = accounts.find(a => a.id === r.accountId)
  // Bekleyen dönemin tutarı o dönemin ayına göre; diğerlerinde bugünkü tutar
  const amount = amountAt(r, due ? r.nextDueDate : todayStr)
  const change = r.isActive ? nextChangeAfter(r, due ? r.nextDueDate : todayStr) : null
  const waiting = due ? recurringOccurrences(r, todayStr).length : 0
  const lastPaid = settlement?.payments.at(-1)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}
      data-testid="recurring-row"
      aria-current={selected || undefined}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 cursor-pointer transition-colors outline-none focus-visible:bg-accent',
        selected ? 'bg-accent shadow-[inset_3px_0_0_var(--color-primary)]' : 'hover:bg-accent/50',
        !r.isActive && 'opacity-60',
      )}
    >
      <RowIcon r={r} categories={categories} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-foreground truncate">{r.name}</span>
          {subscription && (
            <Link
              href={`/subscriptions/${encodeURIComponent(subscription.key)}`}
              onClick={e => e.stopPropagation()}
              data-testid="recurring-subscription-link"
              className="flex-shrink-0 text-xs font-medium px-1.5 py-0.5 rounded-md bg-primary/10 text-primary hover:bg-primary/15"
              title="Abonelikler sayfasında aç"
            >
              Abonelik ↗
            </Link>
          )}
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {FREQ_LABEL[r.frequency]}
          {account && <> · {account.name}</>}
          {' · '}{due ? <span className="text-destructive">{formatDate(r.nextDueDate, 'd MMMM')} {waiting > 1 ? ` · ${waiting} dönem` : ''} bekliyor</span> : <>sıradaki {formatDate(r.nextDueDate, 'd MMM')}</>}
        </div>
        {settlement && lastPaid && (
          <div className="text-xs text-green-600 sm:truncate" data-testid="recurring-settled">
            {settlement.periods} dönem ödendi · son ödeme {formatDate(lastPaid.date, 'd MMM')}, {formatCurrency(lastPaid.amount, r.currency)}
          </div>
        )}
      </div>
      {change && (
        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-600 whitespace-nowrap order-last sm:order-none ml-10 sm:ml-0">
          {month(change.from)}&apos;den {formatCurrency(Math.abs(change.amount), r.currency)}
        </span>
      )}
      <span className={cn('text-sm font-medium tabular-nums whitespace-nowrap', amountClass(r))}>
        {sign(r)}{formatCurrency(Math.abs(amount), r.currency)}
      </span>
      {/* Telefonda düğmeler alt satırda: ad ve ödeme notu kesilmesin */}
      {children && <div className="flex items-center justify-end gap-2 shrink-0 w-full sm:w-auto">{children}</div>}
    </div>
  )
}

/* ── Öneri satırı ───────────────────────────────────────────────────── */

function SuggestionRow({
  s, accounts, categories, isAdding, onAdd, onDismiss,
}: {
  s: RecurringSuggestion
  accounts: Account[]
  categories: Category[]
  isAdding: boolean
  onAdd: () => void
  onDismiss: () => void
}) {
  const account = accounts.find(a => a.id === s.accountId)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      <RowIcon r={{ categoryId: s.categoryId, type: s.type }} categories={categories} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground truncate">{s.name}</span>
          <Badge variant="secondary">{s.count} ay</Badge>
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {account && <>{account.name} · </>}her ayın ~{s.dayOfMonth}. günü · sıradaki {formatDate(s.nextDate, 'd MMMM')}
        </div>
      </div>
      <span className={cn('text-sm font-medium tabular-nums whitespace-nowrap', s.type === 'income' ? 'text-green-600' : 'text-destructive')}>
        {s.amountVaries ? '~' : ''}{s.type === 'income' ? '+' : '−'}{formatCurrency(s.amount, s.currency)}
      </span>
      <div className="flex items-center justify-end gap-2 shrink-0 w-full sm:w-auto">
        <button
          type="button" onClick={onDismiss}
          className="text-xs font-medium text-muted-foreground hover:text-foreground px-2 h-7 border border-border rounded-lg"
          title="Bu öneriyi bir daha gösterme"
        >
          Gizle
        </button>
        <Button size="sm" onClick={onAdd} loading={isAdding}>Tekrarlayana ekle</Button>
      </div>
    </div>
  )
}

function PriceChangeRow({
  c, accounts, categories, isApplying, onApply, onDismiss,
}: {
  c: RecurringPriceChange
  accounts: Account[]
  categories: Category[]
  isApplying: boolean
  onApply: () => void
  onDismiss: () => void
}) {
  const r = c.recurring
  const account = accounts.find(a => a.id === r.accountId)
  const up = c.newAmount > c.oldAmount
  const pct = Math.round((Math.abs(c.newAmount - c.oldAmount) / c.oldAmount) * 100)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      <RowIcon r={r} categories={categories} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground truncate">{r.name}</span>
          <Badge variant="secondary">{up ? '+' : '−'}%{pct}</Badge>
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {account && <>{account.name} · </>}{formatDate(c.tx.date.slice(0, 10), 'd MMMM')} ödemesi · şablonda {formatCurrency(c.oldAmount, r.currency)}
        </div>
      </div>
      <span className={cn('text-sm font-medium tabular-nums whitespace-nowrap', amountClass(r))}>
        {sign(r)}{formatCurrency(c.newAmount, r.currency)}
      </span>
      <div className="flex items-center justify-end gap-2 shrink-0 w-full sm:w-auto">
        <button
          type="button" onClick={onDismiss}
          className="text-xs font-medium text-muted-foreground hover:text-foreground px-2 h-7 border border-border rounded-lg"
          title="Bu değişikliği bir daha sorma"
        >
          Gizle
        </button>
        <Button size="sm" onClick={onApply} loading={isApplying}>Şablonu güncelle</Button>
      </div>
    </div>
  )
}

/* ── Düzenleme paneli ───────────────────────────────────────────────── */

const fieldCls = 'h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/50'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

function RecurringEditor({
  r, todayStr, accounts, categories, onClose, embedded = false,
}: {
  r: RecurringTransaction
  todayStr: string
  accounts: Account[]
  categories: Category[]
  onClose: () => void
  /** Telefonda pencerenin içinde: başlık ve kapat düğmesi pencereninki */
  embedded?: boolean
}) {
  const update       = useRecurringStore(s => s.update)
  const remove       = useRecurringStore(s => s.remove)
  const toggleActive = useRecurringStore(s => s.toggleActive)
  const openModal    = useUIStore(s => s.openModal)

  // Yerinde düzenlenen alanlar (Kaydet ile yazılır)
  const [name, setName]           = useState(r.name)
  const [accountId, setAccountId] = useState(r.accountId)
  const [categoryId, setCategoryId] = useState(r.categoryId ?? '')
  const [frequency, setFrequency] = useState<RecurringFrequency>(r.frequency)
  const [startDate, setStartDate] = useState(r.startDate)
  const [endDate, setEndDate]     = useState(r.endDate ?? '')
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError]         = useState('')

  const dirty = name.trim() !== r.name || accountId !== r.accountId || categoryId !== (r.categoryId ?? '')
    || frequency !== r.frequency || startDate !== r.startDate || endDate !== (r.endDate ?? '')

  const catOptions = useMemo(() => {
    if (r.type === 'transfer') return []
    const list = categories.filter(c => !c.isArchived && c.scope === r.type).sort(compareCategoriesByName)
    const byId = new Map(categories.map(c => [c.id, c]))
    const label = (c: Category) => (c.parentId && byId.get(c.parentId) ? `${byId.get(c.parentId)!.name} › ${c.name}` : c.name)
    return [{ value: '', label: 'Kategori yok' }, ...list.map(c => ({ value: c.id, label: label(c) }))]
  }, [categories, r.type])

  async function save() {
    if (!dirty || saving) return
    if (!name.trim()) { setError('Ad boş olamaz.'); return }
    if (endDate && endDate < startDate) { setError('Bitiş tarihi başlangıçtan önce olamaz.'); return }
    setSaving(true); setError('')
    try {
      await update(r.id, {
        name: name.trim(), accountId, categoryId: categoryId || undefined, frequency,
        startDate, endDate: endDate || undefined,
        dayOfMonth: frequency === 'monthly' || frequency === 'yearly' ? Number(startDate.slice(8, 10)) : undefined,
        // Başlangıç değiştiyse sıradaki tarih yeni takvime taşınır; işlenmiş
        // dönemler yeniden üretilmez (düzenleme penceresiyle aynı kural)
        ...(startDate !== r.startDate ? { nextDueDate: rescheduledNextDue(r, startDate, frequency) } : {}),
      })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      console.error('[recurring:quick-save]', err)
      setError('Kaydedilemedi, tekrar dene.')
    } finally {
      setSaving(false)
    }
  }

  const next = next12Months(r, todayStr)

  return (
    <div className={cn('flex flex-col gap-4', !embedded && 'rounded-xl border border-border bg-card p-5')}>
      {!embedded && (
        <div className="flex items-center gap-3">
          <RowIcon r={r} categories={categories} />
          <div className="flex-1 min-w-0">
            <div className="text-base font-semibold truncate">{r.name}</div>
            <div className="text-xs text-muted-foreground">{TYPE_LABEL[r.type]} · {FREQ_LABEL[r.frequency]} · {scheduleText(r)}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Paneli kapat"
            className="size-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent">
            <IconX className="size-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Ad"><input className={fieldCls} value={name} onChange={e => setName(e.target.value)} maxLength={80} /></Field>
        <Field label="Hesap">
          <SelectField value={accountId} onChange={e => setAccountId(e.target.value)}
            options={accounts.map(a => ({ value: a.id, label: a.name }))} className="bg-background" />
        </Field>
        <Field label="Sıklık">
          <SelectField value={frequency} onChange={e => setFrequency(e.target.value as RecurringFrequency)}
            options={(Object.keys(FREQ_LABEL) as RecurringFrequency[]).map(f => ({ value: f, label: FREQ_LABEL[f] }))} className="bg-background" />
        </Field>
        {r.type !== 'transfer' && (
          <Field label="Kategori">
            <SelectField value={categoryId} onChange={e => setCategoryId(e.target.value)} options={catOptions} className="bg-background" />
          </Field>
        )}
        <Field label="Başlangıç"><input type="date" className={fieldCls} value={startDate} onChange={e => e.target.value && setStartDate(e.target.value)} /></Field>
        <Field label="Bitiş (isteğe bağlı)"><input type="date" className={fieldCls} value={endDate} onChange={e => setEndDate(e.target.value)} /></Field>
      </div>

      <AmountSchedule r={r} todayStr={todayStr} onChange={patch => update(r.id, patch)} />

      {next.count > 0 && (
        <div className="text-xs text-muted-foreground tabular-nums" data-testid="recurring-next12">
          Önümüzdeki 12 ay:{' '}
          {next.byAmount.map(g => `${g.count} × ${formatCurrency(g.amount, r.currency)}`).join(' + ')}
          {' = '}<span className="font-semibold text-foreground">{formatCurrency(next.total, r.currency)}</span>
        </div>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {confirmDelete ? (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-destructive">Silinsin mi?</span>
            <Button size="sm" variant="danger" onClick={() => { void remove(r.id); onClose() }}>Sil</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Vazgeç</Button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>Sil</Button>
            <Button size="sm" variant="ghost" onClick={() => openModal('edit-recurring', { id: r.id })} title="Tür, alıcı, aile üyesi, açıklama ve not">
              Diğer alanlar
            </Button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => toggleActive(r.id)}>{r.isActive ? 'Duraklat' : 'Aktif et'}</Button>
          <Button size="sm" onClick={save} disabled={!dirty} loading={saving}>{saved ? 'Kaydedildi' : 'Kaydet'}</Button>
        </div>
      </div>
    </div>
  )
}

/* ── Tutar takvimi ──────────────────────────────────────────────────── */

const nextMonthOf = (todayStr: string) => {
  const [y, m] = todayStr.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
const toInput = (n: number) => formatCurrencyInputLive(String(Math.abs(n)).replace('.', ','), '')

function AmountSchedule({
  r, todayStr, onChange,
}: {
  r: RecurringTransaction
  todayStr: string
  onChange: (patch: Partial<RecurringTransaction>) => Promise<void>
}) {
  const steps = amountSteps(r, todayStr)
  const changes = normalizeChanges(r.amountChanges)
  const [adding, setAdding] = useState(false)
  // Düzenlenen adım: null = başlangıç, 'YYYY-MM' = değişiklik; undefined = yok
  const [editing, setEditing] = useState<string | null | undefined>(undefined)
  const [from, setFrom] = useState(nextMonthOf(todayStr))
  const [amountStr, setAmountStr] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function openAdd() {
    setEditing(undefined); setAdding(true); setError('')
    setFrom(nextMonthOf(todayStr)); setAmountStr(''); setNote('')
  }
  function openEdit(s: AmountStep) {
    setAdding(false); setEditing(s.from); setError('')
    setFrom(s.from ?? ''); setAmountStr(toInput(s.amount)); setNote(s.note ?? '')
  }
  function close() { setAdding(false); setEditing(undefined); setError('') }

  async function submit() {
    const amount = Math.abs(parseCurrencyInput(amountStr))
    if (!amountStr.trim() || !Number.isFinite(amount) || amount <= 0) { setError('Tutarı yaz.'); return }
    const isBase = editing === null
    if (!isBase && !/^\d{4}-\d{2}$/.test(from)) { setError('Ayı seç.'); return }
    if (!isBase && changes.some(c => c.from === from && c.from !== editing)) { setError(`${month(from)} için zaten bir değişiklik var.`); return }
    setBusy(true); setError('')
    try {
      if (isBase) {
        await onChange({ amount })
      } else {
        const rest = changes.filter(c => c.from !== editing)
        await onChange({ amountChanges: normalizeChanges([...rest, { from, amount, note }]) })
      }
      close()
    } catch (err) {
      console.error('[recurring:amount]', err)
      setError('Kaydedilemedi, tekrar dene.')
    } finally {
      setBusy(false)
    }
  }

  async function removeStep(fromMonth: string) {
    await onChange({ amountChanges: changes.filter(c => c.from !== fromMonth) })
    if (editing === fromMonth) close()
  }

  const form = (isBase: boolean) => (
    <div className="rounded-xl border border-dashed border-border bg-muted/30 p-3 flex flex-col gap-2" data-testid="amount-change-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {!isBase && (
          <MonthPicker label="Hangi aydan itibaren" value={from} onChange={setFrom} />
        )}
        <Field label={isBase ? 'Başlangıç tutarı' : 'Yeni tutar'}>
          <CurrencyInput value={amountStr} onChange={setAmountStr} currency={r.currency} placeholder="0,00" aria-label={isBase ? 'Başlangıç tutarı' : 'Yeni tutar'} />
        </Field>
      </div>
      {!isBase && (
        <Field label="Not (isteğe bağlı)">
          <input className={fieldCls} value={note} onChange={e => setNote(e.target.value)} maxLength={80} placeholder="Örn. kira artışı, zam" />
        </Field>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={close} disabled={busy}>Vazgeç</Button>
        <Button size="sm" onClick={submit} loading={busy}>{editing === undefined ? 'Ekle' : 'Kaydet'}</Button>
      </div>
    </div>
  )

  return (
    <div data-testid="amount-schedule">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-medium text-muted-foreground">Tutar takvimi</span>
        {!adding && <Button size="sm" variant="secondary" onClick={openAdd}>+ Tutar değişikliği</Button>}
      </div>
      <ol className="flex flex-col">
        {steps.map((s, i) => {
          const last = i === steps.length - 1
          const period = s.from === null
            ? (s.until ? `${month(r.startDate.slice(0, 7))} – ${month(s.until)}` : `${month(r.startDate.slice(0, 7))}'den itibaren`)
            : (s.until ? `${month(s.from)} – ${month(s.until)}` : `${month(s.from)}'den itibaren`)
          return (
            <li key={s.from ?? 'base'} className="grid grid-cols-[18px_minmax(0,1fr)_auto] gap-2.5 py-2" data-testid="amount-step">
              <div className="relative flex justify-center">
                {!last && <span className="absolute top-5 -bottom-4 w-0.5 bg-border" aria-hidden />}
                <span className={cn('relative mt-1 size-3.5 rounded-full border-2 bg-card',
                  s.status === 'now' ? 'border-foreground bg-foreground' : s.status === 'future' ? 'border-orange-500' : 'border-muted-foreground/60')} aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm tabular-nums">
                  <span className={cn(s.status === 'past' ? 'text-muted-foreground' : 'font-semibold text-foreground')}>{formatCurrency(Math.abs(s.amount), r.currency)}</span>
                  {s.status === 'now' && <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">şu an</span>}
                  {s.status === 'future' && s.changePct !== null && (
                    <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-orange-500/10 text-orange-600">
                      {s.changePct >= 0 ? '+' : '−'}%{Math.abs(s.changePct).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">{period}{s.note ? ` · ${s.note}` : ''}</div>
              </div>
              <div className="flex items-start gap-0.5">
                <Button size="xs" variant="ghost" onClick={() => openEdit(s)}>Düzenle</Button>
                {s.from !== null && <Button size="xs" variant="ghost" className="hover:text-destructive" onClick={() => removeStep(s.from!)}>Sil</Button>}
              </div>
              {editing === s.from && <div className="col-span-3">{form(s.from === null)}</div>}
            </li>
          )
        })}
      </ol>
      {adding && form(false)}
      <p className="text-xs text-muted-foreground mt-1">Değişiklik yalnız yeni oluşacak işlemlere uygulanır; daha önce girilmiş işlemler değişmez.</p>
    </div>
  )
}
