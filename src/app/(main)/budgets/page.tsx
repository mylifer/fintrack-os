'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Header } from '@/components/layout/Header'
import { useBudgetStore, useTransactionStore, useCategoryStore, useUIStore, useWorkspaceStore, selectActiveReadOnly, selectAllWorkspaces } from '@/store'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { AnimatedNumber } from '@/components/ui/AnimatedNumber'
import { RolloverField } from '@/components/budgets/RolloverField'
import { TotalBudgetCard } from '@/components/budgets/TotalBudgetCard'
import { MobileBudgetSummary, BudgetRingGrid } from '@/components/budgets/MobileBudgets'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { ReadOnlyBadge } from '@/components/settings/ReadOnlyBadge'
import { useSyncStatusStore } from '@/store/sync-status.store'
import { READ_ONLY_MESSAGE } from '@/lib/workspace-permissions'
import { formatCurrency, formatWhole, parseCurrencyInput } from '@/lib/utils/currency'
import { formatDate, formatMonthYear, prevMonth, nextMonth, today } from '@/lib/utils/date'
import { budgetPace, type BudgetPace } from '@/lib/utils/budget-pace'
import { getBudgetCategoryIds, enrichBudget, resolveBudgetCategories, isCategoryBudget, isMonthlyCategoryBudget } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { suggestBudget } from '@/lib/utils/budget-suggest'
import type { Budget, BudgetWithSpent } from '@/types'
import { useShallow } from 'zustand/react/shallow'
import { BrowserDate } from '@/components/ui/BrowserDate'

// ── Icons ─────────────────────────────────────────────────────────────────────

const PencilIcon = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={13} height={13}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
  </svg>
)
const TrashIcon = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={13} height={13}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
  </svg>
)

// ── Budget Card ───────────────────────────────────────────────────────────────

function BudgetCard({
  b,
  onEdit,
  onDelete,
  readOnly,
  pace,
}: {
  b: BudgetWithSpent
  onEdit: (b: Budget) => void
  onDelete: (id: string) => void
  readOnly: boolean
  /** Bu hızla ay sonunda aşılacaksa tahmin (bkz. budget-pace) */
  pace?: BudgetPace | null
}) {
  const categories = useCategoryStore(s => s.categories)
  const { cats, label, archived } = resolveBudgetCategories(b, categories)

  return (
    <div className="rounded-xl border border-border bg-card p-5 flex flex-col gap-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex gap-1 flex-wrap mb-1 items-center">
            {cats.map(cat => (
              <span key={cat.id} title={cat.name} className="inline-flex">
                <CategoryIcon icon={cat.icon} color={cat.color} size={18} />
              </span>
            ))}
            {archived && (
              <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                arşiv
              </span>
            )}
          </div>
          <div className="text-sm font-semibold truncate">
            {label}
          </div>
        </div>
        <div className="row-actions flex items-center gap-1 flex-shrink-0">
          {b.status !== 'ok' && (
            <Badge variant={b.status === 'exceeded' ? 'danger' : 'warning'}>
              {b.status === 'exceeded' ? 'Aşıldı' : 'Uyarı'}
            </Badge>
          )}
          {!readOnly && (
            <>
              <button
                onClick={() => onEdit(b)}
                className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                title="Düzenle"
              >
                <PencilIcon />
              </button>
              <button
                onClick={() => onDelete(b.id)}
                className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                title="Sil"
              >
                <TrashIcon />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Spent / Limit */}
      <div className="flex items-baseline gap-1.5">
        <span className={`text-xl font-medium tabular-nums ${
          b.status === 'exceeded' ? 'text-destructive' : b.status === 'warning' ? 'text-orange-500' : ''
        }`}>
          <AnimatedNumber value={b.spent} format={formatCurrency} />
        </span>
        <span className="text-xs text-muted-foreground">
          / <AnimatedNumber value={b.limit} format={formatCurrency} />
        </span>
        {b.carryover > 0 && (
          <span className="text-xs text-green-600" title="Geçen aydan devreden artan">
            (+{formatCurrency(b.carryover)} devir)
          </span>
        )}
      </div>

      {/* Progress */}
      <ProgressBar percent={b.percentUsed} status={b.status} showLabel />

      {/* Footer */}
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>
          {b.status === 'exceeded'
            ? <>{formatCurrency(b.spent - b.limit)} aşım</>
            : <>{formatCurrency(b.remaining)} kaldı</>}
        </span>
        <span>%{b.alertThreshold} uyarı</span>
      </div>
      {pace && (
        <div className="text-xs rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-amber-800 dark:text-amber-300">
          Bu hızla ay sonunda ~{formatCurrency(pace.projected)} olur: ~{formatCurrency(pace.overBy)} aşım
        </div>
      )}

      {/* Detail link → sub-page */}
      <Link
        href={`/budgets/${b.id}`}
        className="w-full flex items-center justify-center h-9 rounded-xl border border-border text-sm font-medium hover:bg-accent transition-colors"
      >
        Detay
      </Link>
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function BudgetsPage() {
  // Telefonda kart listesi yerine "kalan" kartı + halka ızgarası (MobileBudgets)
  const isMobile = useIsMobile()
  const transactions  = useTransactionStore(s => s.transactions)
  const categories    = useCategoryStore(useShallow(s => s.getByScope('expense')))
  const allCategories = useCategoryStore(s => s.categories)
  const selectedPeriod = useUIStore(s => s.selectedPeriod)
  const setPeriod      = useUIStore(s => s.setPeriod)
  const { budgets: rawBudgets, add, update, remove } = useBudgetStore(
    useShallow(s => ({ budgets: s.budgets, add: s.add, update: s.update, remove: s.remove }))
  )
  // Salt okuma alanı (0028): düzenleme düğmeleri gizlenir — yalnız ipucu;
  // kilit yerel yazma katmanında ve sunucuda.
  const readOnly = useWorkspaceStore(selectActiveReadOnly)
  const allWorkspaces = useWorkspaceStore(selectAllWorkspaces)

  // collapseInstallments: taksitli alışverişler Raporlar/İstatistikler ile aynı
  // "satın alma ayına toplu yaz" kuralıyla sayılır (bkz. installments.ts) — aksi
  // halde bu kart Raporlar'daki aynı ayın gideriyle uyuşmuyordu.
  const reportTxs = useMemo(() => collapseInstallments(transactions), [transactions])
  const budgets = useMemo(
    () =>
      rawBudgets
        .filter(isMonthlyCategoryBudget)
        .map(b => enrichBudget(b, reportTxs, selectedPeriod, allCategories))
        .sort((a, b) => b.percentUsed - a.percentUsed),
    [rawBudgets, reportTxs, selectedPeriod, allCategories],
  )

  // ── Form modal ────────────────────────────────────────────────────────────
  const [showForm, setShowForm]             = useState(false)
  const [editingBudget, setEditingBudget]   = useState<Budget | undefined>()
  const [selectedCatIds, setSelectedCatIds] = useState<string[]>([])
  const [catSearch, setCatSearch]           = useState('')
  const [amtStr, setAmtStr]                 = useState('')
  const [threshold, setThreshold]           = useState('80')
  const [rollover, setRollover]             = useState(false)
  const [loading, setLoading]               = useState(false)

  // Seçilen kategorilerde son 3 tam ayın ortalaması — "ne kadar yazayım?" ipucu
  const suggestion = useMemo(() => {
    if (!showForm) return null
    const [y, m] = today().split('-').map(Number)
    return suggestBudget(selectedCatIds, reportTxs, allCategories, { month: m, year: y })
  }, [showForm, selectedCatIds, reportTxs, allCategories])

  function startAdd() {
    if (readOnly) { useSyncStatusStore.getState().notify(READ_ONLY_MESSAGE); return }
    setEditingBudget(undefined)
    setSelectedCatIds([])
    setCatSearch('')
    setAmtStr('')
    setThreshold('80')
    setRollover(false)
    setShowForm(true)
  }

  function startEdit(b: Budget) {
    setEditingBudget(b)
    setSelectedCatIds(getBudgetCategoryIds(b))
    setCatSearch('')
    setAmtStr(new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(b.amount))
    setThreshold(String(b.alertThreshold))
    setRollover(!!b.rollover)
    setShowForm(true)
  }

  function closeForm() {
    setShowForm(false)
    setEditingBudget(undefined)
    setSelectedCatIds([])
    setCatSearch('')
    setAmtStr('')
    setThreshold('80')
    setRollover(false)
  }

  function toggleCat(id: string) {
    setSelectedCatIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  async function handleSave() {
    if (selectedCatIds.length === 0 || !parseCurrencyInput(amtStr)) return
    setLoading(true)
    try {
    const categoryId = selectedCatIds.length === 1
      ? selectedCatIds[0]
      : JSON.stringify(selectedCatIds)

    // Display-name snapshot: capture the selected categories' names so the
    // budget still shows a meaningful label after those categories are deleted.
    const categoryName = selectedCatIds
      .map(id => categories.find(c => c.id === id)?.name)
      .filter(Boolean)
      .join(', ')

    if (editingBudget) {
      await update(editingBudget.id, {
        categoryId,
        categoryName,
        amount: parseCurrencyInput(amtStr),
        alertThreshold: Number(threshold) || 80,
        rollover,
      })
    } else {
      const b: Budget = {
        id: crypto.randomUUID(),
        categoryId,
        categoryName,
        amount: parseCurrencyInput(amtStr),
        period: 'monthly',
        rollover,
        alertThreshold: Number(threshold) || 80,
      }
      await add(b)
    }
    closeForm()
    } catch (err) {
      console.error('[budget:save]', err)
    } finally {
      setLoading(false)
    }
  }

  const usedCatIds = useMemo(
    () =>
      rawBudgets
        .filter(b => b.id !== editingBudget?.id && isCategoryBudget(b))
        .flatMap(b => getBudgetCategoryIds(b)),
    [rawBudgets, editingBudget],
  )

  const availableCategories = categories.filter(c => !usedCatIds.includes(c.id))

  return (
    <>
      <Header title="Bütçeler" action={{ label: 'Bütçe Ekle', onClick: startAdd }} />

      {/* Period nav */}
      <div className="flex items-center gap-3 px-6 py-3 bg-transparent border-b border-border/50">
        <button
          onClick={() => setPeriod(prevMonth(selectedPeriod))}
          className="text-muted-foreground hover:text-foreground text-sm transition-colors"
        >←</button>
        <span className="text-xs font-medium text-foreground min-w-24 text-center">
          <BrowserDate>{formatMonthYear(selectedPeriod)}</BrowserDate>
        </span>
        <button
          onClick={() => setPeriod(nextMonth(selectedPeriod))}
          className="text-muted-foreground hover:text-foreground text-sm transition-colors"
        >→</button>
        {readOnly && <span className="ml-auto"><ReadOnlyBadge /></span>}
      </div>

      {/* Grid */}
      <div className="p-4 lg:p-6 flex flex-col gap-4">
        {allWorkspaces ? (
          /* Bütçeler alan başınadır; birleşik görünümde gösterilmez (budgets.store) */
          <EmptyState
            icon="◎"
            title="Bütçeler alan başına tutulur"
            description="Tüm alanlar görünümünde bütçe gösterilmez. Bir alanın bütçesini görmek için alan menüsünden o alanı seç."
          />
        ) : <>
        {/* Telefonda toplam limit kartı halkaların altında: üstte "kalan" özeti */}
        {!(isMobile && budgets.length > 0) && (
          <TotalBudgetCard ledger={reportTxs} period={selectedPeriod} budgets={rawBudgets} readOnly={readOnly} />
        )}
        {isMobile && budgets.length > 0 ? (
          <>
            <MobileBudgetSummary budgets={budgets} period={selectedPeriod} />
            <BudgetRingGrid budgets={budgets} />
            <TotalBudgetCard ledger={reportTxs} period={selectedPeriod} budgets={rawBudgets} readOnly={readOnly} />
          </>
        ) : budgets.length === 0 ? (
          <EmptyState
            icon="◎"
            title="Bu ay bütçe tanımlı değil"
            description={readOnly ? 'Bu alan seninle salt okuma olarak paylaşılıyor.' : 'Harcama kategorilerine limit belirle.'}
            action={readOnly ? undefined : <Button size="sm" onClick={startAdd}>Bütçe Ekle</Button>}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {budgets.map(b => (
              <BudgetCard
                key={b.id}
                b={b}
                onEdit={startEdit}
                onDelete={remove}
                readOnly={readOnly}
                pace={budgetPace(b, b.spent, b.limit, reportTxs, allCategories, selectedPeriod, today())}
              />
            ))}
          </div>
        )}
        </>}
      </div>

      {/* ── Add / Edit form modal ────────────────────────────────────────────── */}
      <Modal
        open={showForm}
        onClose={closeForm}
        title={editingBudget ? 'Bütçeyi Düzenle' : 'Bütçe Ekle'}
        size="sm"
      >
        <div className="flex flex-col gap-4">
          {/* Multi-category selector */}
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-1.5">
              Kategoriler
              {selectedCatIds.length > 0 && (
                <span className="ml-1.5 text-primary">({selectedCatIds.length} seçili)</span>
              )}
            </div>
            <input
              type="text"
              value={catSearch}
              onChange={e => setCatSearch(e.target.value)}
              placeholder="Kategori ara..."
              className="w-full mb-2 rounded-xl border border-border bg-background px-4 py-2 text-sm outline-none focus:border-ring placeholder:text-muted-foreground/60 text-foreground"
            />
            <div className="max-h-48 overflow-y-auto overflow-x-hidden rounded-xl border border-border divide-y divide-border/50">
              {availableCategories.length === 0 && selectedCatIds.length === 0 ? (
                <div className="px-4 py-3 text-sm text-muted-foreground">
                  Tüm kategoriler başka bütçelere atanmış.
                </div>
              ) : (() => {
                const q = catSearch.trim().toLocaleLowerCase('tr')
                const list = [
                  ...availableCategories,
                  ...categories.filter(
                    c => selectedCatIds.includes(c.id) && !availableCategories.some(a => a.id === c.id)
                  ),
                ].filter(cat => !q || cat.name.toLocaleLowerCase('tr').includes(q))
                if (list.length === 0) {
                  return (
                    <div className="px-4 py-3 text-sm text-muted-foreground">
                      &ldquo;{catSearch.trim()}&rdquo; ile eşleşen kategori yok.
                    </div>
                  )
                }
                return list.map(cat => (
                  <label
                    key={cat.id}
                    className="flex items-center gap-3 px-4 py-2.5 hover:bg-accent cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={selectedCatIds.includes(cat.id)}
                      onChange={() => toggleCat(cat.id)}
                      className="rounded accent-primary"
                    />
                    <CategoryIcon icon={cat.icon} color={cat.color} size={16} />
                    <span className="text-sm">{cat.name}</span>
                  </label>
                ))
              })()}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <CurrencyInput label="Aylık Limit" value={amtStr} onChange={setAmtStr} />
            {suggestion && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2" data-testid="budget-suggestion">
                <div className="min-w-0 text-xs text-muted-foreground">
                  Son {suggestion.months.length} ay ortalaması{' '}
                  <span className="font-medium text-foreground tabular-nums">{formatWhole(suggestion.average)}</span>
                  <div className="truncate tabular-nums">
                    {suggestion.months.map(x => `${formatDate(`${x.my.year}-${String(x.my.month).padStart(2, '0')}-01`, 'MMM')} ${formatWhole(x.spent)}`).join(' · ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAmtStr(new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(suggestion.amount))}
                  className="shrink-0 rounded-lg border border-border bg-background px-2.5 h-8 text-xs font-medium text-foreground hover:bg-accent"
                >
                  {formatWhole(suggestion.amount)} kullan
                </button>
              </div>
            )}
          </div>
          <Input
            label="Uyarı Eşiği (%)"
            type="number"
            min={50}
            max={100}
            value={threshold}
            onChange={e => setThreshold(e.target.value)}
          />
          <RolloverField checked={rollover} onChange={setRollover} />

          <div className="flex flex-col gap-2">
            <Button
              onClick={handleSave}
              loading={loading}
              fullWidth
              disabled={selectedCatIds.length === 0}
            >
              {editingBudget ? 'Güncelle' : 'Ekle'}
            </Button>
            <Button variant="secondary" onClick={closeForm} fullWidth>İptal</Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
