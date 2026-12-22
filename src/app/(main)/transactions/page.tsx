'use client'

import { useSettledRecurring } from '@/store/recurring-settled'
import { useState, useMemo, useCallback, useDeferredValue } from 'react'
import { Header }          from '@/components/layout/Header'
import { PeriodTabs }      from '@/components/ui/PeriodTabs'
import { SelectField }     from '@/components/ui/Select'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { TX_SORT_OPTIONS, type TxSortOption } from '@/components/transactions/TransactionList'
import { ListStyleToggle, TableView } from '@/components/transactions/views/TableView'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTransactionStore, useUIStore, usePeopleStore, useCategoryStore, useAccountStore, useSettingsStore } from '@/store'
import { getPeriodRangeAt, formatPeriodLabel, today } from '@/lib/utils/date'
import { sumByType, isFlowTx, txTouchesAccount, listTypeOf, isWorkspaceTransferTx, isPosted } from '@/lib/utils/calculations'
import { isReconciliation } from '@/lib/utils/reconciliation'
import { baseAmount } from '@/lib/utils/fx'
import { collapseInstallments } from '@/lib/utils/installments'
import { expandByCategory } from '@/lib/utils/categorySplits'
import { projectPlannedTransactions } from '@/lib/utils/planned'
import { isFutureDate } from '@/components/transactions/views/shared'
import { formatCurrency }  from '@/lib/utils/currency'
import { transactionsToCsvString, downloadCsv } from '@/lib/utils/csv'
import { makeTxSearchMatcher } from '@/lib/utils/txSearch'
import { toMajor, toMinor, sumBy } from '@/lib/utils/money'
import { compareCategoriesByName } from '@/lib/utils/categories'
import type { TransactionFilters, PersonRole, Transaction, PeriodType } from '@/types'

type PersonFilter = { id: string; name: string } | null

export default function TransactionsPage() {
  const transactions = useTransactionStore(s => s.transactions)
  const getFiltered  = useTransactionStore(s => s.getFiltered)
  const openModal    = useUIStore(s => s.openModal)
  // İşlemler sayfası her açılışta TÜM ZAMANLARLA başlar (kullanıcı talebi,
  // Ara 2026). Dönem burada yerel: Ana Sayfa'nın aylık dönemini etkilemez.
  const [periodType, setPeriodType] = useState<PeriodType>('all')
  const people       = usePeopleStore(s => s.people)
  const categories   = useCategoryStore(s => s.categories)
  const accounts     = useAccountStore(s => s.accounts)

  const recurring = useSettledRecurring().recurring

  const [searchInput, setSearch]    = useState('')
  // Liste ertelenmiş değerle süzülür: yazarken kutu anında güncellenir, büyük
  // veride (25 bin işlem) filtre bir sonraki boş anda çalışır (Ara 2026 hız ölçümü)
  const search = useDeferredValue(searchInput)
  const [typeFilter, setTypeFilter] = useState<string>('')
  const [categoryFilter, setCategoryFilter] = useState<string>('')
  const [accountFilter, setAccountFilter]   = useState<string>('')
  const [familyFilter, setFamilyFilter] = useState<PersonFilter>(null)
  const [recipientFilter, setRecipientFilter] = useState<PersonFilter>(null)
  // Kalıcı tercih (settings.store) — kutu kaldırılınca yenilemeden sonra da kapalı kalır
  const showFuture    = useSettingsStore(s => s.showFutureTxs)
  const setShowFuture = useSettingsStore(s => s.setShowFutureTxs)
  const [sortOption, setSortOption] = useState<TxSortOption>('date-desc')
  // Telefonda altı açılır menü ekranın yarısını yiyordu: tek "Filtrele"
  // düğmesi + alttan açılan sayfa (masaüstünde eskisi gibi satır içinde).
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [periodOffset, setPeriodOffset] = useState(0)

  // Toplu düzenleme seçim state'i (yalnızca bu sayfa; liste kontrollü seçim alır)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }, [])

  const selectMany = useCallback((ids: string[], selected: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      for (const id of ids) { if (selected) next.add(id); else next.delete(id) }
      return next
    })
  }, [])

  const clearSelection = useCallback(() => setSelectedIds(new Set()), [])
  const selectedIdList = useMemo(() => [...selectedIds], [selectedIds])

  // Dönem türü değişince gezinti sıfırlanır (render sırasında — bkz.
  // AccountDetailClient'taki aynı kalıp)
  const [offsetFor, setOffsetFor] = useState(periodType)
  if (offsetFor !== periodType) {
    setOffsetFor(periodType)
    setPeriodOffset(0)
  }

  const { from, to } = useMemo(
    () => getPeriodRangeAt(periodType, periodOffset),
    [periodType, periodOffset],
  )

  const filters = useMemo<TransactionFilters>(() => ({
    search:          search || undefined,
    types:           typeFilter ? [typeFilter as 'expense' | 'income' | 'transfer'] : undefined,
    categoryIds:     categoryFilter ? [categoryFilter] : undefined,
    accountIds:      accountFilter  ? [accountFilter]  : undefined,
    dateFrom:        from,
    dateTo:          to,
    familyMemberIds: familyFilter    ? [familyFilter.id]    : undefined,
    recipientIds:    recipientFilter ? [recipientFilter.id] : undefined,
  }), [search, typeFilter, categoryFilter, accountFilter, from, to, familyFilter, recipientFilter])

  // Filtre/dönem değişince seçim sıfırlanır — gizlenen satırları yanlışlıkla
  // toplu düzenlememek için (seçim yalnızca ekranda görünen işlemleri kapsar).
  // Render sırasında: effect'te sıfırlamak bir kare boyunca gizlenmiş satırları
  // seçili bırakıyordu.
  const selectionKey = [search, typeFilter, categoryFilter, accountFilter, familyFilter?.id, recipientFilter?.id, from, to, showFuture].join('|')
  const [selectionFor, setSelectionFor] = useState(selectionKey)
  if (selectionFor !== selectionKey) {
    setSelectionFor(selectionKey)
    setSelectedIds(new Set())
  }

  const filtered = useMemo(
    () => getFiltered(filters),
    // getFiltered store'dan okur: transactions değişince yeniden süzülmeli;
    // people/categories/accounts: arama ad eşleşmesi de yapar
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getFiltered, filters, transactions, people, categories, accounts],
  )

  const searchMatcher = useMemo(
    () => makeTxSearchMatcher(search, { people, categories, accounts }),
    [search, people, categories, accounts],
  )

  // Planlanan gelecek işlemler (tüm hesaplar) — aktif filtrelerden geçirilir,
  // böylece gerçek işlemlerle aynı arama/tür/kişi/dönem kısıtlarına uyarlar.
  const projectedTxs = useMemo(() => {
    if (!showFuture) return [] as Transaction[]
    return projectPlannedTransactions({
      recurring,
      periodType,
      periodEnd:   to,
      todayStr:    today(),
      existingIds: new Set(transactions.map(t => t.id)),
    }).filter(t => {
      if (from && t.date < from) return false
      if (to   && t.date > to)   return false
      if (typeFilter && listTypeOf(t) !== typeFilter) return false
      if (categoryFilter && t.categoryId !== categoryFilter) return false
      // getFiltered ile aynı kural: transferin hedef bacağı da sayılır
      if (accountFilter  && !txTouchesAccount(t, accountFilter))  return false
      if (familyFilter    && t.familyMemberId !== familyFilter.id)    return false
      if (recipientFilter && t.recipientId    !== recipientFilter.id) return false
      if (search && !searchMatcher(t)) return false
      return true
    })
  }, [showFuture, recurring, periodType, from, to, transactions, typeFilter, categoryFilter, accountFilter, familyFilter, recipientFilter, search, searchMatcher])

  const projectedIds = useMemo(() => new Set(projectedTxs.map(t => t.id)), [projectedTxs])

  // "Gelecek işlemler" kapalıyken SADECE planlananları elemek yetmez: deftere
  // kaydedilmiş gelecek tarihli işlemler (ileri tarihli fatura, gelecek taksit)
  // de gizlenmeli — kutu kaldırılınca listede hiçbir gelecek satır kalmasın.
  const displayTxs = useMemo(
    () => (showFuture ? [...filtered, ...projectedTxs] : filtered.filter(t => !isFutureDate(t.date))),
    [filtered, projectedTxs, showFuture],
  )

  // Özet çubuğu, taksitli alışverişleri Raporlar/İstatistikler ile AYNI şekilde
  // satın alma ayına toplu yazar (collapseInstallments) — liste (`filtered`) hâlâ
  // ham defter satırlarını (her taksit kendi ayında) gösterir, yalnız özet
  // toplamı bu indirgemeyi uygular. getFiltered'a aynı filtreler, ikinci
  // parametre olarak indirgenmiş dizi verilerek tekrar uygulanır.
  const reportTxs = useMemo(() => collapseInstallments(transactions), [transactions])
  // people/categories/accounts: yukarıdaki gibi, arama ad eşleşmesi için
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reportFiltered = useMemo(() => getFiltered(filters, reportTxs), [getFiltered, filters, reportTxs, people, categories, accounts])

  // Özet çubuğu ₺ (baz PB) gösterir → TRY-normalize (baseAmount, S2/S3) + kuruş-exact
  // (S8) topla; ham `amount` USD'yi ₺ gibi sayardı. Kapsam Dashboard/Raporlar KPI
  // ile BİREBİR aynı olsun diye tek akış kuralı (isFlowTx) uygulanır: onay bekleyen/
  // gelecek tarihli (isPosted), mutabakat ghost'u ve yatırım anaparası (… Alımı/
  // Satışı) toplama girmez. Bu satırlar listede hâlâ görünür — özet "gerçek akışı"
  // yansıtır, ham liste toplamını değil (aynı ay her sayfada aynı gelir/gideri verir).
  // Kategori filtresi açıkken bölünmüş işlemin YALNIZ o kategoriye düşen payı
  // sayılır (liste işlemin tamamını gösterir, özet payı) — calcBudgetSpent kuralı.
  const { expense: totalExpense, income: totalIncome, transfer: totalTransfer } = useMemo(() => {
    const scoped = categoryFilter
      ? expandByCategory(reportFiltered).filter(t => t.categoryId === categoryFilter)
      : reportFiltered
    const flow = sumByType(scoped.filter(t => isFlowTx(t)))
    // Çalışma alanları arası transfer akışa girmez ama transfer toplamında görünür
    const wsMoves = scoped.filter(t => isWorkspaceTransferTx(t) && isPosted(t) && !isReconciliation(t))
    return { ...flow, transfer: toMajor(toMinor(flow.transfer) + toMinor(sumBy(wsMoves, baseAmount))) }
  }, [reportFiltered, categoryFilter])
  // Özet çubuğundaki oran çubuğu yalnızca akışı (gelir vs gider) resmeder;
  // transfer akış değil (hesaplar arası taşıma) → çubuğa girmez, sadece sayıda durur.
  const flowTotal = totalIncome + totalExpense
  const incomePct = flowTotal > 0 ? (totalIncome / flowTotal) * 100 : 0

  function handlePersonClick(role: PersonRole, id: string) {
    const person = people.find(p => p.id === id)
    if (!person) return
    if (role === 'family_member') {
      setFamilyFilter(f => f?.id === id ? null : { id, name: person.name })
    } else {
      setRecipientFilter(f => f?.id === id ? null : { id, name: person.name })
    }
  }

  const hasPersonFilter = familyFilter || recipientFilter

  // Filtre alanı seçenekleri
  const categoryOptions = useMemo(() => [
    { value: '', label: 'Tüm Kategoriler' },
    ...[...categories].sort(compareCategoriesByName).map(c => ({ value: c.id, label: c.name })),
  ], [categories])

  const accountOptions = useMemo(() => [
    { value: '', label: 'Tüm Hesaplar' },
    ...accounts.map(a => ({ value: a.id, label: a.name })),
  ], [accounts])

  const familyOptions = useMemo(() => [
    { value: '', label: 'Tüm Aile Üyeleri' },
    ...people.filter(p => p.role === 'family_member' && !p.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map(p => ({ value: p.id, label: p.name })),
  ], [people])

  const recipientOptions = useMemo(() => [
    { value: '', label: 'Tüm Alıcılar' },
    ...people.filter(p => p.role === 'recipient' && !p.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map(p => ({ value: p.id, label: p.name })),
  ], [people])

  function selectPerson(setter: (f: PersonFilter) => void, pid: string) {
    const person = people.find(p => p.id === pid)
    setter(person ? { id: person.id, name: person.name } : null)
  }

  function handleExportCsv() {
    const csv = transactionsToCsvString(filtered, categories, accounts)
    const date = new Date().toISOString().slice(0, 10)
    downloadCsv(csv, `islemler-${date}.csv`)
  }

  // Açık filtre sayısı ("Filtrele" rozetinde) — arama ve dönem buna girmez,
  // ikisi de ekranda zaten görünür.
  const activeFilterCount = [typeFilter, categoryFilter, accountFilter, familyFilter, recipientFilter].filter(Boolean).length

  function clearFilters() {
    setTypeFilter(''); setCategoryFilter(''); setAccountFilter('')
    setFamilyFilter(null); setRecipientFilter(null); setSortOption('date-desc')
  }

  // Aynı altı kontrol iki yerde basılır: masaüstünde filtre satırında, telefonda
  // filtre sayfasında istif (tam genişlik).
  const filterControls = (stacked = false) => {
    const cls = stacked ? 'w-full bg-card text-sm' : 'w-fit bg-card text-xs'
    return (
      <>
        <SelectField
          value={typeFilter}
          onChange={e => setTypeFilter(e.target.value)}
          options={[
            { value: '',         label: 'Tüm Türler' },
            { value: 'expense',  label: 'Gider' },
            { value: 'income',   label: 'Gelir' },
            { value: 'transfer', label: 'Transfer' },
          ]}
          className={cls}
        />
        <SelectField value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} options={categoryOptions} className={cls} />
        <SelectField value={accountFilter}  onChange={e => setAccountFilter(e.target.value)}  options={accountOptions}  className={cls} />
        <SelectField value={familyFilter?.id ?? ''}    onChange={e => selectPerson(setFamilyFilter, e.target.value)}    options={familyOptions}    className={cls} />
        <SelectField value={recipientFilter?.id ?? ''} onChange={e => selectPerson(setRecipientFilter, e.target.value)} options={recipientOptions} className={cls} />
        <SelectField value={sortOption} onChange={e => setSortOption(e.target.value as TxSortOption)} options={TX_SORT_OPTIONS} className={cls} />
      </>
    )
  }

  return (
    <>
      <Header title="İşlemler" action={{ label: 'Ekle', onClick: () => openModal('add-transaction') }} />

      <PeriodTabs
        value={periodType}
        onChange={setPeriodType}
        nav={{
          offset:   periodOffset,
          label:    formatPeriodLabel(periodType, periodOffset),
          onChange: setPeriodOffset,
        }}
        rightSlot={
          // Telefonda bu kutu dönem şeridinin altında tam bir satır yiyordu;
          // oradaki yeri filtre sayfasına taşındı (aynı durum, tek kaynak).
          <label className="hidden lg:flex items-center gap-2 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={showFuture}
              onChange={e => setShowFuture(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
            />
            <span className="text-xs font-medium text-muted-foreground">Gelecek işlemler</span>
          </label>
        }
      />

      {/* Filters — masaüstünde satır içinde, telefonda "Filtrele" sayfasında */}
      <div className="flex items-center flex-wrap gap-2 px-4 lg:px-6 py-3 lg:py-4 bg-transparent border-b border-border flex-shrink-0">
        <input
          type="text"
          placeholder="Ara: açıklama, alıcı, aile üyesi, kategori, hesap, not, etiket..."
          value={searchInput}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-0 lg:min-w-48 text-sm bg-background px-4 py-2 rounded-xl border border-transparent focus:border-border outline-none placeholder:text-muted-foreground/60 text-foreground"
        />
        <button
          onClick={() => setFiltersOpen(true)}
          className="lg:hidden flex-shrink-0 flex items-center gap-1.5 h-10 px-3 rounded-xl border border-border bg-card text-xs font-semibold text-foreground active:bg-accent transition-colors"
        >
          Filtrele
          {activeFilterCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-primary text-primary-foreground text-xs font-bold tabular-nums">
              {activeFilterCount}
            </span>
          )}
        </button>
        <div className="hidden lg:flex items-center flex-wrap gap-2">
          {filterControls()}
          <button
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            title="İşlemleri Dışa Aktar (CSV)"
            className="flex-shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            ↓ CSV
          </button>
        </div>
        <ListStyleToggle className="ml-auto" />
      </div>

      {/* Telefon: filtre sayfası */}
      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="lg:hidden top-auto bottom-0 left-0 translate-x-0 translate-y-0 w-full max-w-none sm:max-w-none rounded-b-none rounded-t-2xl p-4 pb-[calc(1rem+var(--safe-bottom))] gap-3 max-h-[85dvh] overflow-y-auto">
          <DialogTitle className="text-sm font-semibold">Filtrele ve sırala</DialogTitle>
          <div className="flex flex-col gap-2">
            {filterControls(true)}
            <label className="flex items-center gap-3 h-11 px-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showFuture}
                onChange={e => setShowFuture(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary cursor-pointer"
              />
              <span className="text-sm font-medium text-foreground">Gelecek işlemleri göster</span>
            </label>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              onClick={clearFilters}
              disabled={activeFilterCount === 0}
              className="flex-1 h-11 rounded-xl border border-border text-sm font-semibold text-foreground active:bg-accent disabled:opacity-40 transition-colors"
            >
              Temizle
            </button>
            <button
              onClick={() => { handleExportCsv(); setFiltersOpen(false) }}
              disabled={filtered.length === 0}
              className="flex-1 h-11 rounded-xl border border-border text-sm font-semibold text-foreground active:bg-accent disabled:opacity-40 transition-colors"
            >
              ↓ CSV
            </button>
            <button
              onClick={() => setFiltersOpen(false)}
              className="flex-1 h-11 rounded-xl bg-primary text-primary-foreground text-sm font-semibold active:opacity-90 transition-opacity"
            >
              {filtered.length} işlemi göster
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Active person filter chips */}
      {hasPersonFilter && (
        <div className="flex gap-2 px-6 py-2 bg-card border-b border-border flex-wrap flex-shrink-0">
          {familyFilter && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full" style={{ background: 'rgba(125,211,252,0.12)', color: '#7DD3FC' }}>
              Aile: {familyFilter.name}
              <button onClick={() => setFamilyFilter(null)} className="ml-0.5 hover:opacity-70 font-bold leading-none">✕</button>
            </span>
          )}
          {recipientFilter && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full" style={{ background: 'rgba(167,139,250,0.12)', color: '#A78BFA' }}>
              Alıcı: {recipientFilter.name}
              <button onClick={() => setRecipientFilter(null)} className="ml-0.5 hover:opacity-70 font-bold leading-none">✕</button>
            </span>
          )}
        </div>
      )}

      {/* Transaction list */}
      {/* Hesap detayındakiyle AYNI tablo (TableView): çerçeve, stil ve sütunlar
          ortak; burada hesap verilmediği için Hesap sütunu görünür. */}
      <div className="flex-1 overflow-x-clip px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TableView
          heightClass="h-[calc(100vh-220px)]"
          transactions={displayTxs}
          projectedIds={projectedIds}
          plannedTxs={showFuture ? projectedTxs : []}
          sort={sortOption}
          emptyTitle="İşlem bulunamadı"
          emptyDescription="Farklı bir dönem ya da filtre dene veya Ekle ile yeni kayıt oluştur."
          onPersonClick={handlePersonClick}
          selectable
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onSelectMany={selectMany}
          summary={filtered.length > 0 ? (
            // Defter satırı + gelir/gider oran çubuğu — tablo çerçevesinin en üstü,
            // sütun başlığının hemen üstünde (mockup konumu). px-5 ≈ başlık inseti.
            <div className="flex flex-col gap-2.5 px-4 lg:px-5 py-3">
              {/* Telefonda üç toplam + sayaç tek satıra sığmıyor: sarmalanır */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Gelir</span>
                  <span className="font-semibold tabular-nums text-green-600">+{formatCurrency(totalIncome)}</span>
                </span>
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Gider</span>
                  <span className="font-semibold tabular-nums text-destructive">−{formatCurrency(totalExpense)}</span>
                </span>
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Transfer</span>
                  <span className="font-semibold tabular-nums text-foreground/70">{formatCurrency(totalTransfer)}</span>
                </span>
                <span className="ml-auto text-muted-foreground text-xs tabular-nums">{filtered.length} işlem</span>
              </div>
              <div
                className="flex h-[5px] rounded-full overflow-hidden bg-foreground/[0.07]"
                title={`Gelir %${Math.round(incomePct)} · Gider %${Math.round(100 - incomePct)}`}
              >
                <span className="block h-full bg-green-600" style={{ width: `${incomePct}%` }} />
                <span className="block h-full bg-destructive" style={{ width: `${flowTotal > 0 ? 100 - incomePct : 0}%` }} />
              </div>
            </div>
          ) : undefined}
        />
        {search && filtered.length > 0 && (
          // Arama sonucunun toplam satırı (kullanıcı talebi, 13 Ara 2026):
          // Excel'deki gibi listenin altında; ekrana yapışık durur ki uzun
          // sonuçta ya da kısa ekranda kaydırmadan görünsün (ilk sürümde tablo
          // çerçevesinin dibindeydi, 720 px dizüstünde ve telefonda görünmüyordu).
          // Telefonda alt menünün (h-14 + güvenli alan) hemen üstünde.
          <div
            data-testid="tx-footer"
            className="sticky z-20 bottom-[calc(3.5rem+var(--safe-bottom)+0.5rem)] lg:bottom-0 mt-2 rounded-xl border border-border bg-card/95 backdrop-blur shadow-sm"
          >
              {/* Üstteki özetle aynı kural (isFlowTx): onay bekleyen, gelecek ve yatırım anaparası girmez */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 lg:px-5 py-2.5 text-sm">
                <span className="font-semibold">Toplam</span>
                <span className="text-xs text-muted-foreground tabular-nums">“{search}” · {filtered.length} işlem</span>
                <span className="ml-auto inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Gelir</span>
                  <span className="font-semibold tabular-nums text-green-600">+{formatCurrency(totalIncome)}</span>
                </span>
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Gider</span>
                  <span className="font-semibold tabular-nums text-destructive">−{formatCurrency(totalExpense)}</span>
                </span>
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">Net</span>
                  <span className={`font-semibold tabular-nums ${totalIncome - totalExpense >= 0 ? 'text-green-600' : 'text-destructive'}`}>
                    {totalIncome - totalExpense >= 0 ? '+' : '−'}{formatCurrency(Math.abs(toMajor(toMinor(totalIncome) - toMinor(totalExpense))))}
                  </span>
                </span>
              </div>
          </div>
        )}
      </div>

      {/* Toplu düzenleme paneli (Model B — yan panel); satır seçilince açılır */}
      <BatchEditDrawer selectedIds={selectedIdList} onClose={clearSelection} />
    </>
  )
}
