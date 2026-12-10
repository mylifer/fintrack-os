'use client'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { useBudgetStore, useTransactionStore, useCategoryStore } from '@/store'
import { ProgressBar }     from '@/components/ui/ProgressBar'
import { CategoryIcon }    from '@/components/categories/CategoryIcon'
import { TransactionList } from '@/components/transactions/TransactionList'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useWorkspaceSwitchFallback } from '@/lib/hooks/useWorkspaceSwitchFallback'
import { Modal }           from '@/components/ui/Modal'
import { Button }          from '@/components/ui/button'
import { CurrencyInput }   from '@/components/ui/CurrencyInput'
import { Input }           from '@/components/ui/Input'
import { formatCurrency, parseCurrencyInput } from '@/lib/utils/currency'
import {
  formatMonthYear, prevMonth, nextMonth, currentMonthYear, lastNMonths, monthRange, isInRange,
} from '@/lib/utils/date'
import {
  getBudgetCategoryIds, enrichBudget, calcBudgetSpent, calcBudgetCarryover, resolveBudgetCategories,
  expandCategoryIds, isFlowTx, isCategoryBudget,
} from '@/lib/utils/calculations'
import { RolloverField } from '@/components/budgets/RolloverField'
import { collapseInstallments } from '@/lib/utils/installments'
import { baseAmount } from '@/lib/utils/fx'
import { addMoney, sumBy, toMajor, toMinor } from '@/lib/utils/money'
import { OverviewFrame, OverviewBig, OverviewFacts, OverviewChart, Fact } from '@/components/overview/FlowOverview'
import { expandByCategory, txCategoryIds } from '@/lib/utils/categorySplits'
import { useShallow } from 'zustand/react/shallow'
import type { MonthYear } from '@/types'

const TR_MONTHS_SHORT = ['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara']
function shortLabel(my: MonthYear) {
  return `${TR_MONTHS_SHORT[my.month - 1]} '${String(my.year).slice(2)}`
}

const ChevronLeft = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
  </svg>
)

const PencilIcon = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={14} height={14}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
  </svg>
)

export default function BudgetDetailClient({ id }: { id: string }) {
  const router       = useRouter()
  const budget       = useBudgetStore(s => s.budgets.find(b => b.id === id))
  const ready        = useBudgetStore(s => s.ready)
  const update       = useBudgetStore(s => s.update)
  const remove       = useBudgetStore(s => s.remove)
  const transactions = useTransactionStore(s => s.transactions)
  const categories   = useCategoryStore(s => s.categories)
  const expenseCategories = useCategoryStore(useShallow(s => s.getByScope('expense')))
  const allBudgets   = useBudgetStore(s => s.budgets)

  // ── UI state ─────────────────────────────────────────────────────────────
  const [search,        setSearch]        = useState('')
  const [selectedMonth, setSelectedMonth] = useState<MonthYear>(currentMonthYear())
  const [allTime,       setAllTime]       = useState(false)
  const [catFilter,     setCatFilter]     = useState<string | null>(null)
  // Toplu düzenleme seçimi — filtre/dönem değişince temizlenir
  const sel = useTxSelection(`${search}|${allTime}|${selectedMonth.year}-${selectedMonth.month}|${catFilter ?? ''}`)

  // ── Edit modal state ──────────────────────────────────────────────────────
  const [showEdit,       setShowEdit]       = useState(false)
  const [editCatIds,     setEditCatIds]     = useState<string[]>([])
  const [editCatSearch,  setEditCatSearch]  = useState('')
  const [editAmtStr,     setEditAmtStr]     = useState('')
  const [editThreshold,  setEditThreshold]  = useState('80')
  const [editRollover,   setEditRollover]   = useState(false)
  const [editLoading,    setEditLoading]    = useState(false)

  function openEdit() {
    if (!budget) return
    setEditCatIds(getBudgetCategoryIds(budget))
    setEditCatSearch('')
    setEditAmtStr(new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(budget.amount))
    setEditThreshold(String(budget.alertThreshold))
    setEditRollover(!!budget.rollover)
    setShowEdit(true)
  }

  function toggleEditCat(cid: string) {
    setEditCatIds(prev => prev.includes(cid) ? prev.filter(x => x !== cid) : [...prev, cid])
  }

  async function handleSave() {
    if (!budget || editCatIds.length === 0 || !parseCurrencyInput(editAmtStr)) return
    setEditLoading(true)
    try {
      const categoryId = editCatIds.length === 1 ? editCatIds[0] : JSON.stringify(editCatIds)
      // İsim snapshot'ı (liste sayfasıyla aynı): kategoriler silinse de bütçe
      // anlamlı bir etiket göstermeye devam etsin.
      const categoryName = editCatIds
        .map(cid => categories.find(c => c.id === cid)?.name)
        .filter(Boolean)
        .join(', ')
      await update(budget.id, {
        categoryId,
        categoryName,
        amount: parseCurrencyInput(editAmtStr),
        alertThreshold: Number(editThreshold) || 80,
        rollover: editRollover,
      })
      setShowEdit(false)
    } catch (err) {
      console.error('[budget:update]', err)
    } finally {
      setEditLoading(false)
    }
  }

  // ── Derived (all before conditional returns — Rules of Hooks) ─────────────
  // Başka bütçelerde kullanılan kategoriler seçilemez (liste sayfasıyla aynı kural)
  const usedCatIds = useMemo(
    () => new Set(allBudgets.filter(b => b.id !== id && isCategoryBudget(b)).flatMap(b => getBudgetCategoryIds(b))),
    [allBudgets, id],
  )

  const budgetCatIds = useMemo(
    () => budget ? getBudgetCategoryIds(budget) : [],
    [budget],
  )

  // Alt kategorilere kaydedilen harcamalar da bütçeye dahil (calcBudgetSpent ile aynı kural)
  const activeCatIds = useMemo(
    () => expandCategoryIds(catFilter ? [catFilter] : budgetCatIds, categories),
    [catFilter, budgetCatIds, categories],
  )

  const { from, to } = monthRange(selectedMonth)

  // collapseInstallments: taksitli alışverişler Raporlar/İstatistikler ile aynı
  // "satın alma ayına toplu yaz" kuralıyla sayılır — başlıktaki tutar (enriched/
  // history/totalSpent) bu tabandan gelir. İşlem LİSTESİ (`filtered`, aşağıda)
  // ise ham defteri gösterir: her taksit kendi ayında gerçek bir satırdır.
  const reportTxs = useMemo(() => collapseInstallments(transactions), [transactions])

  const enriched = useMemo(
    () => budget ? enrichBudget(budget, reportTxs, selectedMonth, categories) : null,
    [budget, reportTxs, selectedMonth, categories],
  )

  const history = useMemo(() => {
    if (!budget) return []
    return lastNMonths(12).map(my => {
      const spent = calcBudgetSpent(budget, reportTxs, my, categories)
      // Devir açıksa her ayın limiti farklıdır (amount + o aya devreden artan)
      const limit = addMoney(budget.amount, calcBudgetCarryover(budget, reportTxs, my, categories))
      const pct   = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0
      const status =
        pct >= 100                    ? 'exceeded' as const
        : pct >= budget.alertThreshold ? 'warning'  as const
        : 'ok'                                       as const
      const isSelected =
        !allTime &&
        my.month === selectedMonth.month &&
        my.year  === selectedMonth.year
      const key = `${my.year}-${String(my.month).padStart(2, '0')}`
      return { my, key, label: shortLabel(my), spent, limit, pct, status, isSelected }
    })
  }, [budget, reportTxs, selectedMonth, allTime, categories])

  // Özet dökümü: son 12 ayın ortalaması, en yüksek ayı ve limitin aşıldığı ay sayısı
  const yearStats = useMemo(() => {
    const total = sumBy(history, r => r.spent)
    const top = history.reduce<(typeof history)[number] | null>((m, r) => (r.spent > 0 && (!m || r.spent > m.spent) ? r : m), null)
    return {
      avg: history.length ? toMajor(Math.round(toMinor(total) / history.length)) : 0,
      top,
      exceeded: history.filter(r => r.status === 'exceeded').length,
    }
  }, [history])

  // İşlem listesi: ham defter satırları (her taksit kendi ayında gerçek bir
  // satır) — kullanıcı burada gerçek satırları görüp düzenleyebilmeli.
  const filtered = useMemo(() => {
    if (!budget) return []
    return transactions.filter(tx => {
      if (tx.type !== 'expense') return false
      // Bölünmüş işlem: paylarından biri bütçenin kategorisindeyse listelenir
      // (yalnız birincil categoryId'ye bakmak ikincil payın bütçesinde satırı gizliyordu).
      if (!txCategoryIds(tx).some(cid => activeCatIds.has(cid))) return false
      // isFlowTx: başlık (enriched.spent = calcBudgetSpent) onay bekleyen ve
      // tarihi gelmemiş satırları saymıyor — liste/stats-bar toplamı da saymasın,
      // yoksa başlıkla liste yeniden ayrışır.
      if (!isFlowTx(tx)) return false
      // isInRange (slice(0,10)): aylık başlık (enriched.spent = calcBudgetSpent)
      // ile AYNI gün-sınırı kuralı — ham string kıyası son-gün datetime satırını
      // düşürüp liste/stats-bar toplamını başlıktan düşük gösteriyordu.
      if (!allTime && !isInRange(tx.date, from, to)) return false
      if (search && !tx.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [budget, transactions, activeCatIds, allTime, from, to, search])

  // totalSpent tabanı: aynı filtre, ama collapseInstallments uygulanmış dizi
  // üzerinde — "Tüm Zamanlar" görünümünde bile devam eden bir taksit planının
  // henüz gelmemiş taksitleri anında tam tutarıyla sayılsın (aynı budget başlığı
  // = enriched.spent ile birebir aynı kural).
  const collapsedFiltered = useMemo(() => {
    if (!budget) return []
    // expandByCategory: bölünmüş işlem kategori başına paylara açılır → toplam,
    // başlıktaki calcBudgetSpent gibi yalnızca bu bütçenin payını sayar.
    return expandByCategory(reportTxs).filter(tx => {
      if (tx.type !== 'expense') return false
      if (!tx.categoryId || !activeCatIds.has(tx.categoryId)) return false
      if (!isFlowTx(tx)) return false
      if (!allTime && !isInRange(tx.date, from, to)) return false
      if (search && !tx.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [budget, reportTxs, activeCatIds, allTime, from, to, search])

  // Alan değişince bu bütçe yeni alanda yoksa aynı kategorinin bütçesine,
  // yoksa Bütçeler'e geç
  const redirecting = useWorkspaceSwitchFallback(budget, ready, {
    candidates: allBudgets,
    listHref:   '/budgets',
    hrefFor:    b => `/budgets/${b.id}`,
    keyOf:      b => categories.find(c => c.id === b.categoryId)?.name ?? b.categoryName,
  })

  // ── Conditional returns (after all hooks) ─────────────────────────────────
  // İlk render'da store henüz yüklenmemişken "Bütçe bulunamadı" yanıp sönmesin
  if ((!ready && !budget) || redirecting) return null

  if (!budget) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center gap-3 px-6 py-5 border-b border-border">
          <button
            onClick={() => router.push('/budgets')}
            className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors text-sm"
          >
            <ChevronLeft /> Bütçeler
          </button>
        </div>
        <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
          Bütçe bulunamadı.
        </div>
      </div>
    )
  }

  const { cats, label: title, archived } = resolveBudgetCategories(budget, categories)
  // Bütçe TRY bazlı → calcBudgetSpent/enrichBudget ile aynı kural: TRY-normalize
  // (baseAmount) + kuruş-exact. Ham `amount` aylık spent ile "Tüm Zamanlar"/özet
  // arasında (yabancı PB gider varsa) uyumsuzluk yaratıyordu.
  const totalSpent = sumBy(collapsedFiltered, baseAmount)

  function navigatePrev() { setAllTime(false); setSelectedMonth(m => prevMonth(m)) }
  function navigateNext() { setAllTime(false); setSelectedMonth(m => nextMonth(m)) }

  return (
    <div className="flex flex-col h-full">

      {/* ── Custom header ──────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30 flex-shrink-0">
        <button
          onClick={() => router.push('/budgets')}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors text-sm flex-shrink-0"
        >
          <ChevronLeft /> Bütçeler
        </button>
        <span className="text-muted-foreground/40 select-none">/</span>
        <span className="text-sm font-semibold text-foreground truncate flex items-center gap-1.5 flex-1">
          {title}
          {archived && (
            <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground flex-shrink-0">
              arşiv
            </span>
          )}
        </span>
      </div>

      {/* ── Özet: kategori/etiket detaylarıyla aynı düzen (OverviewFrame) ── */}
      {/* Grafikteki bir aya tıklamak o ayı seçer (eski çubuklardaki gibi). */}
      <OverviewFrame
        testId="budget-stats"
        chartLabel="Aylık harcama · kesik çizgi limit"
        chartAria="Son 12 ay bütçe harcaması grafiği"
        chart={
          <OverviewChart
            data={history.map(r => ({ month: r.key, value: r.spent }))}
            limit={budget.amount}
            selected={allTime ? undefined : history.find(r => r.isSelected)?.key}
            onPick={m => {
              const row = history.find(r => r.key === m)
              if (row) { setSelectedMonth(row.my); setAllTime(false) }
            }}
          />
        }
        heading={
          <div className="flex items-center gap-2 min-w-0">
            {cats[0] && <CategoryIcon icon={cats[0].icon} color={cats[0].color} size={16} />}
            <h1 className="text-base font-semibold text-foreground truncate">{title}</h1>
            {archived && <span className="text-xs font-medium text-muted-foreground flex-shrink-0">arşiv</span>}
            <button
              type="button"
              onClick={openEdit}
              aria-label="Bütçeyi düzenle"
              title="Bütçeyi düzenle"
              className="flex-shrink-0 size-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            >
              <PencilIcon />
            </button>
          </div>
        }
      >
        <OverviewBig
          label={allTime ? 'Tüm zamanlar harcama' : `${formatMonthYear(selectedMonth)} harcaması`}
          value={formatCurrency(allTime ? totalSpent : (enriched?.spent ?? 0))}
          cls={
            !allTime && enriched?.status === 'exceeded' ? 'text-destructive'
            : !allTime && enriched?.status === 'warning' ? 'text-orange-500'
            : undefined
          }
          suffix={!allTime && enriched && (
            <span className="text-sm text-muted-foreground tabular-nums">/ {formatCurrency(enriched.limit)}</span>
          )}
        />

        {!allTime && enriched && (
          <div className="mt-3">
            <ProgressBar percent={enriched.percentUsed} status={enriched.status} showLabel />
          </div>
        )}

        <OverviewFacts>
          <Fact
            label="Aylık limit"
            value={formatCurrency(budget.amount)}
            sub={!allTime && enriched && enriched.carryover > 0 ? `+${formatCurrency(enriched.carryover)} devir` : (budget.rollover ? 'artan devreder' : 'her ay')}
          />
          {!allTime && enriched ? (
            <Fact
              label={enriched.status === 'exceeded' ? 'Aşım' : 'Kalan'}
              value={formatCurrency(enriched.status === 'exceeded' ? enriched.spent - enriched.limit : enriched.remaining)}
              sub={formatMonthYear(selectedMonth)}
              cls={enriched.status === 'exceeded' ? 'text-destructive' : 'text-green-600'}
            />
          ) : (
            <Fact label="Kalan" value="—" sub="bir ay seç" />
          )}
          <Fact label="İşlem" value={String(filtered.length)} sub={allTime ? 'tüm zamanlar' : formatMonthYear(selectedMonth)} />
          <Fact label="12 ay ortalaması" value={formatCurrency(yearStats.avg)} sub="aylık harcama" />
          <Fact label="En yüksek ay" value={yearStats.top ? formatCurrency(yearStats.top.spent) : '—'} sub={yearStats.top?.label ?? ''} />
          <Fact
            label="Aşılan ay"
            value={`${yearStats.exceeded} / 12`}
            sub="son 12 ayda"
            cls={yearStats.exceeded > 0 ? 'text-destructive' : undefined}
          />
        </OverviewFacts>
      </OverviewFrame>

      {/* ── Category chips (multi-category budgets) ────────────────────────── */}
      {cats.length > 1 && (
        <div className="flex items-center gap-2 px-6 py-2.5 border-b border-border bg-background flex-shrink-0 flex-wrap">
          <button
            onClick={() => setCatFilter(null)}
            className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
              !catFilter
                ? 'bg-primary text-primary-foreground border-primary'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            Hepsi
          </button>
          {cats.map(cat => (
            <button
              key={cat.id}
              onClick={() => setCatFilter(catFilter === cat.id ? null : cat.id)}
              className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                catFilter === cat.id
                  ? 'bg-primary/10 text-primary border-primary/30'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <CategoryIcon icon={cat.icon} color={cat.color} size={13} />
                {cat.name}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* ── Search + month nav ─────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-border bg-background flex-shrink-0">
        <input
          type="text"
          placeholder="İşlem ara..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-0 text-sm bg-background px-4 py-2 rounded-xl border border-transparent focus:border-border outline-none placeholder:text-muted-foreground/60 text-foreground"
        />

        {/* Month nav */}
        <div className="flex items-center border border-border rounded-xl overflow-hidden flex-shrink-0">
          <button
            onClick={navigatePrev}
            className="px-2.5 py-2 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors text-sm"
          >
            ←
          </button>
          <button
            onClick={() => setAllTime(a => !a)}
            className={`px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors border-x border-border ${
              allTime
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground hover:bg-accent'
            }`}
          >
            {allTime ? 'Tüm Zamanlar' : formatMonthYear(selectedMonth)}
          </button>
          <button
            onClick={navigateNext}
            className="px-2.5 py-2 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors text-sm"
          >
            →
          </button>
        </div>
      </div>

      {/* ── Stats bar ──────────────────────────────────────────────────────── */}
      {filtered.length > 0 && (
        <div className="flex items-center gap-4 px-6 py-2.5 bg-card border-b border-border flex-shrink-0">
          <span className="text-xl font-normal tabular-nums text-destructive">
            −{formatCurrency(totalSpent)}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">
            {filtered.length} işlem
          </span>
        </div>
      )}

      {/* ── Transaction list ───────────────────────────────────────────────── */}
      {/* Standart işlem tablosu (İşlemler sayfasıyla aynı: çerçeve + Ekstre/Liste) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          pageScroll
          transactions={filtered}
          emptyTitle="İşlem bulunamadı"
          emptyDescription={
            search
              ? `"${search}" ile eşleşen işlem yok.`
              : 'Bu bütçeye ait gider kaydı bulunmuyor.'
          }
          selectable
          selectedIds={sel.selectedIds}
          onToggleSelect={sel.toggle}
          onSelectMany={sel.selectMany}
        />
      </div>

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />

      {/* ── Edit modal ─────────────────────────────────────────────────────── */}
      <Modal open={showEdit} onClose={() => setShowEdit(false)} title="Bütçeyi Düzenle" size="sm">
        <div className="flex flex-col gap-4">
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-1.5">
              Kategoriler
              {editCatIds.length > 0 && (
                <span className="ml-1.5 text-primary">({editCatIds.length} seçili)</span>
              )}
            </div>
            <input
              type="text"
              value={editCatSearch}
              onChange={e => setEditCatSearch(e.target.value)}
              placeholder="Kategori ara..."
              className="w-full mb-2 rounded-xl border border-border bg-background px-4 py-2 text-sm outline-none focus:border-ring placeholder:text-muted-foreground/60 text-foreground"
            />
            <div className="max-h-48 overflow-y-auto rounded-xl border border-border divide-y divide-border/50">
              {(() => {
                const q = editCatSearch.trim().toLocaleLowerCase('tr')
                const list = expenseCategories.filter(cat =>
                  !usedCatIds.has(cat.id) && (!q || cat.name.toLocaleLowerCase('tr').includes(q)))
                if (list.length === 0) {
                  return (
                    <div className="px-4 py-3 text-sm text-muted-foreground">
                      &ldquo;{editCatSearch.trim()}&rdquo; ile eşleşen kategori yok.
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
                      checked={editCatIds.includes(cat.id)}
                      onChange={() => toggleEditCat(cat.id)}
                      className="rounded accent-primary"
                    />
                    <CategoryIcon icon={cat.icon} color={cat.color} size={16} />
                    <span className="text-sm">{cat.name}</span>
                  </label>
                ))
              })()}
            </div>
          </div>

          <CurrencyInput label="Aylık Limit" value={editAmtStr} onChange={setEditAmtStr} />
          <Input
            label="Uyarı Eşiği (%)"
            type="number"
            min={50}
            max={100}
            value={editThreshold}
            onChange={e => setEditThreshold(e.target.value)}
          />
          <RolloverField checked={editRollover} onChange={setEditRollover} />

          <div className="flex flex-col gap-2">
            <Button onClick={handleSave} loading={editLoading} fullWidth disabled={editCatIds.length === 0}>
              Güncelle
            </Button>
            <Button variant="secondary" onClick={() => setShowEdit(false)} fullWidth>İptal</Button>
            {/* Telefonda bütçe listesi yalnız halkalardan oluşuyor; silme burada */}
            <Button
              variant="ghost"
              fullWidth
              className="text-destructive hover:text-destructive"
              onClick={async () => { setShowEdit(false); await remove(id); router.push('/budgets') }}
            >
              Bütçeyi sil
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
