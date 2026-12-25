'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCategoryStore, useAccountStore, useUIStore, usePeopleStore, useTransactionStore } from '@/store'
import { formatCurrency } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'
import { groupByDate } from '@/lib/utils/calculations'
import { accountFlowMinor } from '@/lib/utils/accountFlow'
import { moveColumn, useColumnOrder } from '@/lib/hooks/useColumnOrder'
import { computeRunningBalanceEntries, type RunningBalanceEntry } from '@/lib/utils/runningBalance'
import { compareByAmount, splitFuture } from '@/components/transactions/views/shared'
import { baseAmount } from '@/lib/utils/fx'
import { useColumnSort, type ColumnSpec } from '@/lib/hooks/useColumnSort'
import { SortButton } from '@/components/ui/BoardBits'
import { EmptyState } from '@/components/ui/EmptyState'
import type { Transaction, PersonRole } from '@/types'
import { focusedSplitShare, focusedCategoryId } from '@/lib/utils/categorySplits'
import { Checkbox } from '@/components/ui/Checkbox'
import { useCrossWorkspacePeers } from '@/components/transactions/useCrossWorkspacePeers'
import { useFocusTxRow } from '@/lib/hooks/useFocusTxRow'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { useInstallmentPurchaseTotals } from '@/lib/hooks/useInstallmentPurchaseTotals'
import { useAccountListStyle } from '@/lib/hooks/useAccountListStyle'
import { TxSortOption, futureHorizon, sortDay } from './list/helpers'
import { AltCol, COL_DEFS, SELECT_COL_W, STMT_DEFAULT, StmtCol, TABLE_MIN_W, TWO_DEFAULT, TX_SORT_COLS, TwoCol, TxSortCol, TxTableStyle, altGridTemplate, altMinWidth, colsFor, visibleAltCols } from './list/columns'
import { DateSeparator, DayLabel, SectionBanner } from './list/parts'
import { AltHeader, AltTxRow } from './list/AltTxRow'
import { TableTxRow } from './list/TableTxRow'
import { CardTxRow } from './list/CardTxRow'

// Liste parçaları list/ klasöründe; eski içe aktarmalar bozulmasın diye buradan da dışa aktarılır.
export { TX_SORT_OPTIONS, findLinkedInvestBuy, findLinkedInvestSell, installmentLabel } from './list/helpers'
export type { TxSortOption } from './list/helpers'
export { COL_DEFS, STMT_DEFAULT, TWO_DEFAULT, altGridTemplate, altMinWidth, visibleAltCols } from './list/columns'
export type { AltCol, StmtCol, TwoCol, TxSortCol, TxTableStyle } from './list/columns'
export { PencilIcon, RefundIcon, TxIcon } from './list/parts'
export { DeleteConfirmDialog } from './list/DeleteConfirmDialog'

const EMPTY_TXS: Transaction[] = []
// Başlıktan sıralamada eşit değerler: yeni tarih önce, sonra eklenme sırası.
function tieByDate(a: Transaction, b: Transaction) {
  return b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
}

// Flattened, virtualization-friendly row list. One entry per rendered row.
type Row =
  | { kind: 'section'; id: 'future' | 'past'; count: number; first: boolean; hidden?: number }
  | { kind: 'header'; date: string; dateIdx: number; future: boolean }
  | {
      kind: 'tx'
      tx: Transaction
      isFirst: boolean
      isLast: boolean
      future: boolean
      /** Kompakt gelecek konteyneri: dar satır + satır içi tarih öneki. */
      compact?: boolean
    }

interface Props {
  transactions: Transaction[]
  layout?: 'cards' | 'table'
  showAccount?: boolean
  emptyTitle?: string
  emptyDescription?: string
  onPersonClick?: (role: PersonRole, id: string) => void
  /** When viewing a single account's detail page, pass the account id so running
   *  balances are always computed for that account (including incoming transfers). */
  primaryAccountId?: string
  /** Ids of projected (henüz gerçekleşmemiş, tekrarlayan şablondan türetilmiş)
   *  transactions — rendered dimmed with a "Planlandı" badge, no edit/delete. */
  projectedIds?: Set<string>
  /** Sıralama seçeneği (filtre çubuğundaki alandan gelir). Varsayılan: yeni → eski. */
  sort?: TxSortOption
  /** Toplu düzenleme: satırlara seçim kutusu ekler (yalnızca table layout). */
  selectable?: boolean
  /** Seçili işlem id'leri (kontrollü). */
  selectedIds?: Set<string>
  /** Tek satır seçimini değiştirir. */
  onToggleSelect?: (id: string) => void
  /** Bir id kümesini toplu seçer/kaldırır ("tümünü seç" için). */
  onSelectMany?: (ids: string[], selected: boolean) => void
  /** Tablo kartının en üstünde, sticky sütun başlığının hemen üstünde render
   *  edilen özet şeridi (yalnızca table layout). Aynı çerçevenin parçası olur. */
  summary?: React.ReactNode
  /** Planlanan işlemlerin kendisi. Verilirse "Güncel Bakiye" sütunu bu satırlar
   *  için de ileriye dönük projeksiyon gösterir (defterde olmadıkları için aksi
   *  halde boş kalırlar). */
  plannedTxs?: Transaction[]
  /** Kaydırma kabının yükseklik sınıfı. Varsayılan viewport'a göre sabittir;
   *  liste görünüm seçicili bir kabuğa gömülüyse çubuğun payı düşülmüş bir
   *  değer geçilir. */
  heightClass?: string
  /** Kategori odaklı liste (rapor drill-down'u, kategori detayı): bölünmüş
   *  satırlarda ana tutar bu kategorilere düşen payların toplamı olur, işlemin
   *  toplamı altında küçük gösterilir. */
  focusCategoryIds?: ReadonlySet<string>
  /** Liste, yanındaki widget'larla aynı kart çerçevesinde durur (hesap detayı).
   *  Kenar boşluğunu çağıran sayfa verir; çerçeve zemini kart yüzeyidir. */
  framed?: boolean
  /** Hesap detayında tablo yerine ekstre ya da iki satırlı liste (bkz. AltTxRow). */
  tableStyle?: TxTableStyle
  /** Sıkı tablo — etiket, kişi, kategori, bütçe, abonelik detayları (kullanıcı
   *  seçimi B1, Ara 2026). Masaüstünde 36 px tek satır; sütunlar sabit: Tarih,
   *  Açıklama, Hesap, Kategori, Tutar. Marka/alıcı ikonu var; etiket rozeti,
   *  alt satır ve gün başlığı yok. Mobilde kart düzeni değişmez. */
  dense?: boolean
  /** Tam sayfa liste (İşlemler, hesap/kişi/kategori/bütçe/etiket/abonelik
   *  detayı). Telefonda liste kendi kutusunda değil, sayfayla birlikte kayar
   *  (kullanıcı geri bildirimi, Ara 2026: kutu içinde kaydırma sıkışık
   *  görünüyordu). Pencere/panel içindeki listeler vermez. */
  pageScroll?: boolean
  /** Sütun başlığına tıklayınca sıralama (rapor kategori penceresi; kullanıcı
   *  talebi, 19 Ara 2026). Yalnız sıkı tabloda (dense) — yürüyen bakiye ve gün
   *  başlığı olmadığı için sıra serbestçe değişebilir. Kolon seçiliyken gün
   *  gruplaması yerine düz liste; telefonda (kart düzeni, başlık yok) listenin
   *  üstünde aynı sütunlar için düğme şeridi. */
  sortableColumns?: boolean
}

export function TransactionList({
  transactions,
  layout = 'table',
  showAccount = true,
  emptyTitle = 'İşlem bulunamadı',
  emptyDescription = 'Filtrelerini değiştir veya yeni işlem ekle.',
  primaryAccountId,
  projectedIds,
  plannedTxs,
  sort = 'date-desc',
  selectable = false,
  selectedIds,
  onToggleSelect,
  onSelectMany,
  summary,
  heightClass = 'h-[calc(100dvh-220px)]',
  focusCategoryIds,
  framed = true,
  tableStyle: tableStyleProp,
  dense = false,
  pageScroll = false,
  sortableColumns = false,
}: Props) {
  // Uygulama genelinde TEK işlem listesi: masaüstünde çerçeveli tablo, stil
  // kullanıcının seçtiği Ekstre / Liste (İşlemler ve hesap detayıyla aynı).
  // Çağıran yalnız istisna için layout / framed / tableStyle verir.
  const [userTableStyle] = useAccountListStyle()
  const tableStyle: TxTableStyle = dense ? 'statement' : (tableStyleProp ?? userTableStyle)
  // Tablo düzeni 9 sütunlu ve en az ~900px geniştir; telefonda tutar sütunu
  // ekranın dışında kalıyordu. Mobilde her zaman kart düzeni gösterilir —
  // çağıran sayfa "table" dese bile (bkz. useIsMobile).
  const isMobile = useIsMobile()
  const view: 'cards' | 'table' = isMobile ? 'cards' : layout
  // Taksitli satırın rozetinde alımın toplamı (defterin tamamından; dönem
  // filtresi toplamı değiştirmemeli)
  const purchaseTotals = useInstallmentPurchaseTotals()
  const categories = useCategoryStore(s => s.categories)
  const accounts   = useAccountStore(s => s.accounts)
  const people     = usePeopleStore(s => s.people)
  const openModal  = useUIStore(s => s.openModal)
  const removeTx   = useTransactionStore(s => s.remove)
  const allTxs     = useTransactionStore(s => s.transactions)
  const crossWsPeers = useCrossWorkspacePeers(transactions)

  // O(1) lookup maps — replace per-row categories/accounts/people .find() scans.
  const catById    = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  // Rozet kategorisi: kategori odaklı listede bölünmüş satır açık kategoriyi
  // gösterir (bkz. focusedCategoryId); aksi halde tx.categoryId (en büyük pay).
  const catFor = (t: Transaction) => {
    const cid = focusedCategoryId(t, focusCategoryIds)
    return cid ? catById.get(cid) : undefined
  }
  const accById    = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const personById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])

  // Başlıktan sıralama: değerler satırda GÖRÜNEN değerlerdir (odaklı kategori,
  // bölünmüş satırda o kategorinin payı). Tutar ₺ karşılığıyla kıyaslanır.
  const sortColumns: Record<TxSortCol, ColumnSpec<Transaction>> = {
    date:   { value: t => t.date.slice(0, 10) },
    desc:   { value: t => t.description, text: true },
    acc:    { value: t => accById.get(t.accountId)?.name ?? null, text: true },
    cat:    { value: t => catFor(t)?.name ?? null, text: true },
    amount: { value: t => {
      const base = Math.abs(baseAmount(t))
      const share = focusCategoryIds ? focusedSplitShare(t, focusCategoryIds) : undefined
      return share === undefined || !t.amount ? base : base * Math.abs(share / t.amount)
    } },
  }
  const { sort: colSort } = useColumnSort<Transaction, TxSortCol>(
    sortableColumns ? transactions : EMPTY_TXS, sortColumns, { tiebreak: tieByDate },
  )
  const colCompare = sortableColumns ? colSort.compare : null

  const [showAllFuture, setShowAllFuture] = useState(false)
  const toggleAllFuture = useCallback(() => setShowAllFuture(v => !v), [])

  // Tek düz satır listesi. Gelecek tarihli işlemler (bugünden sonrası) her zaman
  // ayrı bir "Gelecek İşlemler" bölümünde, gerçekleşenlerle karışmadan gösterilir.
  // Her iki bölüm de seçili sıralamaya uyar (varsayılan: yeni → eski).
  const rows = useMemo<Row[]>(() => {
    // splitFuture: gün sınırı slice(0,10) ile — legacy tam-ISO datetime tarihli
    // bir satır ("2026-08-15T15:00") bugünün işlemiyken geleceğe düşmesin.
    // Gün kartı görünümü de aynı ayrımı paylaşır (views/shared).
    const todayStr = today()
    const { future: allFutureTxs, past: currentTxs } = splitFuture(transactions, todayStr)
    const horizon = futureHorizon(todayStr)
    const futureTxs = showAllFuture ? allFutureTxs : allFutureTxs.filter(t => t.date.slice(0, 10) <= horizon)
    const hiddenFuture = allFutureTxs.length - futureTxs.length
    const out: Row[] = []
    let dateIdx = 0

    const pushDateGrouped = (txs: Transaction[], future: boolean) => {
      const grouped = groupByDate(txs)
      const dates = [...grouped.keys()].sort((a, b) =>
        sort === 'date-asc' ? a.localeCompare(b) : b.localeCompare(a),
      )
      for (const date of dates) {
        if (tableStyle !== 'statement') out.push({ kind: 'header', date, dateIdx: dateIdx++, future })
        const day = sortDay(grouped.get(date)!)
        day.forEach((tx, i) => {
          out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === day.length - 1, future })
        })
      }
    }

    const pushAmountSorted = (txs: Transaction[], future: boolean) => {
      const sorted = [...txs].sort((a, b) => compareByAmount(a, b, sort))
      sorted.forEach((tx, i) => {
        out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === sorted.length - 1, future })
      })
    }

    const pushColumnSorted = (txs: Transaction[], future: boolean, compact?: boolean) => {
      const sorted = [...txs].sort(colCompare!)
      sorted.forEach((tx, i) => {
        out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === sorted.length - 1, future, compact })
      })
    }

    const pushSection = (txs: Transaction[], future: boolean) => {
      if (colCompare) pushColumnSorted(txs, future)
      else if (sort === 'amount-desc' || sort === 'amount-asc') pushAmountSorted(txs, future)
      else pushDateGrouped(txs, future)
    }

    // Gelecek işlemler (tablo düzeni): gün gün ayrı adalara BÖLÜNMEZ — hepsi tek
    // bir kompakt konteynerde toplanır. Sıra aynı kuralı izler (tarihe göre gün
    // gün, gün içinde sortDay; ya da tutara göre), yalnızca gün etiketleri ve
    // ada kenarlıkları düşer. Tarih, satır içinde önek olarak görünür.
    const pushFutureCompact = (txs: Transaction[]) => {
      if (colCompare) { pushColumnSorted(txs, true, true); return }
      let flat: Transaction[]
      if (sort === 'amount-desc' || sort === 'amount-asc') {
        flat = [...txs].sort((a, b) => compareByAmount(a, b, sort))
      } else {
        const grouped = groupByDate(txs)
        const dates = [...grouped.keys()].sort((a, b) =>
          sort === 'date-asc' ? a.localeCompare(b) : b.localeCompare(a),
        )
        flat = dates.flatMap(d => sortDay(grouped.get(d)!))
      }
      flat.forEach((tx, i) => {
        out.push({
          kind:    'tx',
          tx,
          isFirst: i === 0,
          isLast:  i === flat.length - 1,
          future:  true,
          compact: true,
        })
      })
    }

    if (allFutureTxs.length > 0) {
      out.push({ kind: 'section', id: 'future', count: futureTxs.length, first: true, hidden: hiddenFuture })
      if (view === 'table') pushFutureCompact(futureTxs)
      else pushSection(futureTxs, true)
      if (currentTxs.length > 0) {
        out.push({ kind: 'section', id: 'past', count: currentTxs.length, first: false })
      }
    }
    pushSection(currentTxs, false)
    return out
  }, [transactions, sort, view, tableStyle, showAllFuture, colCompare])

  // İki satırlı listede gün başlığının sağındaki gün toplamı (hesaba etkisi)
  const dayFlow = useMemo(() => {
    const m = new Map<string, number>()
    if (tableStyle !== 'twoLine') return m
    for (const t of transactions) {
      // Çok hesaplı listede transfer günün harcamasına sayılmaz (para hesaplar
      // arasında yer değiştirir); hesap defterinde o hesabın çıkışı/girişidir.
      if (!primaryAccountId && t.type === 'transfer') continue
      const d = t.date.slice(0, 10)
      m.set(d, (m.get(d) ?? 0) + accountFlowMinor(t, primaryAccountId))
    }
    return m
  }, [tableStyle, transactions, primaryAccountId])

  // Güncel bakiye (yalnızca table layout) — hesaplama computeRunningBalanceEntries'te,
  // gün kartı görünümüyle ORTAK (aynı satır aynı bakiyeyi göstersin diye tek
  // doğruluk kaynağı).
  const runningBalances = useMemo(() => {
    if (view !== 'table') return new Map<string, RunningBalanceEntry>()

    const neededIds = primaryAccountId
      ? [primaryAccountId]
      : [...new Set(transactions.map(t => t.accountId))]

    // Planlanan satırlar defterde yok; verilirse defterin sonuna eklenip ileriye
    // dönük (projeksiyon) bakiye üretirler.
    const ledger = plannedTxs?.length ? [...allTxs, ...plannedTxs] : allTxs
    return computeRunningBalanceEntries(ledger, neededIds, accById)
  }, [view, primaryAccountId, transactions, allTxs, plannedTxs, accById])

  // Toplu seçim için uygun satırlar: planlanan (projected) işlemler düzenlenemez,
  // bu yüzden "tümünü seç" kapsamı dışında tutulur.
  const eligibleIds = useMemo(
    () => (selectable
      ? transactions.filter(t => !projectedIds?.has(t.id)).map(t => t.id)
      : []),
    [selectable, transactions, projectedIds],
  )
  const allSelected = eligibleIds.length > 0 && eligibleIds.every(id => selectedIds?.has(id))
  const someSelected = !allSelected && eligibleIds.some(id => selectedIds?.has(id))

  const parentRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  // Çerçeveli listede dikey kaydırma çubuğu sağda 8 px oluk kaplar. Satırların
  // sağ boşluğu bu kadar kısılır ki sol ve sağ boşluk eşit (8 px) kalsın.
  // Kaydırma yoksa ya da çubuk üstte süzülüyorsa (macOS) oluk 0, boşluk 8 px.
  const [gutter, setGutter] = useState(0)
  useEffect(() => {
    const el = parentRef.current
    if (!framed || !el) return
    const measure = () => {
      const cs = getComputedStyle(el)
      const borders = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)
      setGutter(Math.max(0, el.offsetWidth - el.clientWidth - borders))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [framed, view])
  const padR = framed ? Math.max(0, 8 - gutter) : 8
  // Ekstre / Liste düzeninde sütun sırası (başlık sürükle-bırak, tarayıcıda kalır)
  const [stmtCols, setStmtCols] = useColumnOrder<StmtCol>('statement', STMT_DEFAULT)
  const [twoCols, setTwoCols] = useColumnOrder<TwoCol>('twoLine', TWO_DEFAULT)
  const altVariant = tableStyle === 'twoLine' ? 'twoLine' : 'statement'
  const altOrder: readonly AltCol[] = altVariant === 'twoLine' ? twoCols : stmtCols
  const altCols: readonly AltCol[] = useMemo(
    () => dense
      ? (['date', 'desc', ...(showAccount ? ['acc'] as const : []), 'cat', 'amount'] as AltCol[])
      : visibleAltCols(altOrder, { showAccount, showBalance: !!primaryAccountId }),
    [dense, altOrder, showAccount, primaryAccountId],
  )
  const altIsDefault = altOrder.join() === (altVariant === 'twoLine' ? TWO_DEFAULT : STMT_DEFAULT).join()
  const reorderAlt = useCallback((from: AltCol, to: AltCol, after: boolean) => {
    if (altVariant === 'twoLine') setTwoCols(moveColumn(twoCols, from as TwoCol, to as TwoCol, after))
    else setStmtCols(moveColumn(stmtCols, from as StmtCol, to as StmtCol, after))
  }, [altVariant, twoCols, stmtCols, setTwoCols, setStmtCols])
  const resetAlt = useCallback(() => (altVariant === 'twoLine' ? setTwoCols(null) : setStmtCols(null)), [altVariant, setTwoCols, setStmtCols])
  // Telefonda tam sayfa liste pencereyle kayar: sanal satırlar pencere
  // kaydırmasına göre hesaplanır, listenin sayfadaki yeri (scrollMargin)
  // ölçülür. Masaüstü ve panel içi listeler kendi kutusunda kalır.
  const winMode = pageScroll && view === 'cards'
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  useEffect(() => {
    const el = listRef.current
    if (!winMode || !el) return
    // ResizeObserver ilk gözlemde de çağrılır; liste üstündeki içerik (özet,
    // filtreler) boy değiştirince yer yeniden ölçülür.
    const measure = () => setScrollMargin(Math.round(el.getBoundingClientRect().top + window.scrollY))
    const ro = new ResizeObserver(measure)
    ro.observe(document.body)
    ro.observe(el)
    return () => ro.disconnect()
  }, [winMode])
  const estimateSize = (i: number) => {
      const r = rows[i]
      if (r.kind === 'section') return 44
      if (r.kind === 'header')  return 52
      if (r.compact)            return 34
      if (dense && view === 'table') return 37
      return view === 'table' ? 64 : isMobile ? 64 : 60
  }
  const getItemKey = (i: number) => {
      const r = rows[i]
      if (r.kind === 'section') return `s:${r.id}`
      return r.kind === 'header' ? `h:${r.future ? 'f' : 'p'}:${r.date}` : `t:${r.tx.id}`
  }
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual; derleyici bu bileşeni atlar, bilinen ve zararsız
  const boxVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize,
    overscan: 12,
    getItemKey,
    enabled: !winMode,
    // Ekran genişliği değişince (masaüstü ↔ telefon) ölçüm render sırasında
    // gelip flushSync uyarısı düşürebiliyordu; pencere türündeki gibi kapalı.
    useFlushSync: false,
  })
  const windowVirtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize,
    overscan: 12,
    getItemKey,
    scrollMargin,
    enabled: winMode,
    // Pencere kaydırmasında flushSync, React render'ı sürerken çağrılıp konsola
    // uyarı düşüyordu; olağan zamanlama yeterli.
    useFlushSync: false,
  })
  // Kullanılan yöntemler (getVirtualItems, getTotalSize, measureElement,
  // scrollToIndex) iki türde aynı imzayı taşır.
  const virtualizer = (winMode ? windowVirtualizer : boxVirtualizer) as unknown as typeof boxVirtualizer
  // Pencere modunda satır başlangıcı sayfanın tepesinden ölçülür; liste
  // içindeki konuma çevirmek için listenin yeri çıkarılır.
  const startOffset = winMode ? scrollMargin : 0

  const scrollToRow = useCallback((i: number) => {
    // Liste sayfada aşağıda kalmış olabilir (hesap özeti üstte): önce listeyi
    // görünür yap, sonra satıra kaydır.
    parentRef.current?.scrollIntoView({ block: 'end' })
    virtualizer.scrollToIndex(i, { align: 'center' })
  }, [virtualizer])
  const focusedTxId = useFocusTxRow(primaryAccountId, rows, scrollToRow)

  if (transactions.length === 0) {
    return <EmptyState icon="↕" title={emptyTitle} description={emptyDescription} />
  }

  const virtualItems = virtualizer.getVirtualItems()

  // ── TABLE layout ─────────────────────────────────────────────────────────
  if (view === 'table') {
    // Tarih/bölüm ayraçlarını açıklama kolonunun içeriğiyle hizala: seçim kutusu
    // kolonu (varsa) + açıklama hücresinin sol padding'i (px-3 = 12px).
    const contentInsetLeft = (selectable ? SELECT_COL_W : 0) + 12
    // Tarih bazlı sıralamada satırlar "gün bloğu" adalarına gruplanır. Miktar
    // sıralamasında blok yoktur (başlık da basılmaz), satırlar sürekli akar.
    const dateGrouped = !colCompare && (sort === 'date-desc' || sort === 'date-asc')
    // Gün etiketini bloğun içindeki açıklama metniyle hizala:
    // mx-2 (8px) + sol kenarlık (1px) + açıklama hücresi px-3 (12px).
    const dayLabelInset = (selectable ? SELECT_COL_W : 0) + 8 + 1 + 12
    const tableMinW = (tableStyle !== 'ledger' ? altMinWidth(altVariant, altCols) : TABLE_MIN_W) + (selectable ? SELECT_COL_W : 0)
    return (
      // Katmanlı nötr: çerçeve zemini bloklardan bir kademe koyu, gün blokları
      // kart yüzeyinde ada gibi durur. Dark'ta mockup B değeri (#101010) —
      // #0a0a0a'dan bir tık açık, blok kontrastı daha yumuşak.
      // Sütun başlığı kaydırma alanının DIŞINDA durur: dikey kaydırma çubuğu
      // yalnız satırların yanında görünür, hiçbir tarayıcıda başlığa taşmaz
      // (kaydırma izi kısaltma hilesi Safari/Firefox'ta işlemiyordu). Yatay
      // kaydırmada başlık, satır alanının scrollLeft'iyle eşlenir; sağdaki
      // çubuk oluğu kadar iç boşluk sütunları satırlarla hizalı tutar.
      <div className={`${heightClass} flex flex-col overflow-hidden ${framed
        ? 'rounded-3xl border border-border bg-card'
        : 'mx-6 my-3 rounded-xl border border-border/70 bg-background dark:bg-[#101010]'}`}>
          {/* Özet şeridi — sütun başlığının hemen üstünde, aynı çerçevenin parçası. */}
          {summary && (
            <div className="flex-shrink-0 bg-card border-b border-border">{summary}</div>
          )}

          <div ref={headRef} className={`flex-shrink-0 overflow-hidden ${framed ? 'bg-card' : 'border-b border-border bg-background dark:bg-[#101010]'}`} style={{ paddingRight: gutter }}>
           <div style={{ minWidth: tableMinW }}>
            <div className={`grid items-center ${framed ? 'h-[49px] ml-2 border-b border-border' : 'h-12 px-2'}`} style={{ marginRight: framed ? padR : undefined, gridTemplateColumns: tableStyle !== 'ledger' ? altGridTemplate(altVariant, altCols, selectable) : colsFor(selectable) }}>
              {(() => {
                const selectAll = selectable ? (
                  <div className="flex items-center justify-center">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={() => onSelectMany?.(eligibleIds, !allSelected)}
                      disabled={eligibleIds.length === 0}
                      aria-label="Tümünü seç"
                    />
                  </div>
                ) : null
                if (tableStyle !== 'ledger') {
                  return <AltHeader variant={altVariant} cols={altCols} onReorder={reorderAlt} onReset={resetAlt} isDefault={altIsDefault} selectAll={selectAll} locked={dense} sort={sortableColumns && dense ? colSort : undefined} />
                }
                return (
                  <>
                    {selectAll}
                    {['Açıklama', 'Hesap', 'Alıcı', 'Aile Üyesi', 'Kategori', 'Miktar', 'Güncel Bakiye', ''].map((h, i) => (
                      <div
                        key={i}
                        className={[
                          'text-xs font-medium text-muted-foreground/70 select-none',
                          h === 'Açıklama' ? 'px-3' : ['Miktar', 'Güncel Bakiye'].includes(h) ? 'px-3 text-right' : 'px-2',
                        ].join(' ')}
                      >
                        {h}
                      </div>
                    ))}
                  </>
                )
              })()}
            </div>
          </div>

          </div>

          <div
            ref={parentRef}
            onScroll={e => { if (headRef.current) headRef.current.scrollLeft = e.currentTarget.scrollLeft }}
            className={`flex-1 min-h-0 overflow-auto ${framed ? 'frame-scroll frame-scroll-body' : ''}`}
          >
           <div style={{ minWidth: tableMinW }}>
          {/* Virtualized rows — kart içinde tam genişlik, hücre padding'i inset verir */}
          <div>
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
              {virtualItems.map(vi => {
                const row = rows[vi.index]
                return (
                  <div
                    key={vi.key}
                    data-index={vi.index}
                    ref={virtualizer.measureElement}
                    style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start}px)` }}
                  >
                    {row.kind === 'section' ? (
                      <div style={{ paddingLeft: contentInsetLeft, paddingRight: padR + 4 }}><SectionBanner id={row.id} count={row.count} topClass={row.first ? 'pt-1' : 'pt-4'} hidden={row.hidden} expanded={showAllFuture} onToggle={toggleAllFuture} /></div>
                    ) : row.kind === 'header' && tableStyle === 'twoLine' ? (
                      <div className={`pl-2 ${row.dateIdx > 0 ? 'pt-5 pb-1.5' : 'pt-2 pb-1.5'}`} style={{ paddingRight: padR }}>
                        {/* Satırlarla aynı ızgara: günün toplamı, Tutar sütunu nereye
                            taşınırsa onun altında durur. */}
                        <div className="grid items-baseline" style={{ gridTemplateColumns: altGridTemplate('twoLine', altCols, selectable) }}>
                          {(() => {
                            const off = selectable ? 1 : 0
                            const ai = altCols.indexOf('amount')
                            const flowDay = dayFlow.get(row.date.slice(0, 10))
                            return (
                              <>
                                <div className="pl-1" style={{ gridRow: 1, gridColumn: `${off + (ai === 0 ? 2 : 1)} / -1` }}>
                                  <DayLabel date={row.date} future={row.future} />
                                </div>
                                {flowDay !== undefined && (
                                  <span className="px-3 text-right text-xs font-medium tabular-nums text-muted-foreground" style={{ gridRow: 1, gridColumn: off + ai + 1 }}>
                                    {flowDay > 0 ? '+' : '−'}{formatCurrency(Math.abs(flowDay) / 100, accById.get(primaryAccountId ?? '')?.currency)}
                                  </span>
                                )}
                              </>
                            )
                          })()}
                        </div>
                      </div>
                    ) : row.kind === 'header' ? (
                      <div className={row.dateIdx > 0 ? 'pt-5 pb-2' : 'pt-2 pb-2'} style={{ paddingLeft: dayLabelInset, paddingRight: 12 }}><DayLabel date={row.date} future={row.future} /></div>
                    ) : tableStyle !== 'ledger' ? (
                      <div className={dense ? 'pl-2 border-b border-border/50' : 'pl-2 py-0.5'} style={{ paddingRight: padR }}>
                        <AltTxRow
                          dense={dense}
                          variant={tableStyle}
                          cols={altCols}
                          tx={row.tx}
                          primaryAccountId={primaryAccountId}
                          purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                          future={row.future}
                          cat={catFor(row.tx)}
                          account={accById.get(row.tx.accountId)}
                          toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                          focused={focusedTxId === row.tx.id}
                          recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                          balanceAfter={runningBalances.get(row.tx.id)?.balance}
                          balanceCurrency={accById.get(runningBalances.get(row.tx.id)?.accountId ?? '')?.currency}
                          projected={projectedIds?.has(row.tx.id)}
                          openModal={openModal}
                          removeTx={removeTx}
                          selectable={selectable}
                          selected={selectedIds?.has(row.tx.id)}
                          onToggleSelect={onToggleSelect}
                        />
                      </div>
                    ) : (
                      <TableTxRow
                        tx={row.tx}
                        purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                        future={row.future}
                        compact={row.compact}
                        focusCategoryIds={focusCategoryIds}
                        grouped={row.compact ? true : dateGrouped}
                        isFirst={row.isFirst}
                        isLast={row.isLast}
                        cat={catFor(row.tx)}
                        account={accById.get(row.tx.accountId)}
                        toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                        crossWs={crossWsPeers.get(row.tx.id)}
                        focused={focusedTxId === row.tx.id}
                        recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                        family={row.tx.familyMemberId ? personById.get(row.tx.familyMemberId) : undefined}
                        balanceAfter={runningBalances.get(row.tx.id)?.balance}
                        balanceCurrency={accById.get(runningBalances.get(row.tx.id)?.accountId ?? '')?.currency}
                        projected={projectedIds?.has(row.tx.id)}
                        openModal={openModal}
                        removeTx={removeTx}
                        selectable={selectable}
                        selected={selectedIds?.has(row.tx.id)}
                        onToggleSelect={onToggleSelect}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
           </div>
          </div>
      </div>
    )
  }

  // ── CARDS layout (compact minimal) ────────────────────────────────────────
  return (
    <div ref={parentRef} className={`${winMode ? '' : `${heightClass} overflow-y-auto`} ${framed ? 'frame-scroll rounded-3xl border border-border bg-card' : ''}`}>
      {/* Özet şeridi (gelir/gider/transfer) tablo düzeninde sütun başlığının
          üstünde duruyor; kart düzeninde listenin başında kalır — mobilde de
          dönemin toplamları görünsün diye. */}
      {summary && <div className="mx-4 mt-2 rounded-xl border border-border bg-card">{summary}</div>}
      {/* Telefonda sütun başlığı yok: aynı sıralama sütunları düğme şeridinde. */}
      {sortableColumns && (
        <div role="group" aria-label="Sırala" className="group/head flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 text-xs font-medium text-muted-foreground/70">
          <span>Sırala:</span>
          {TX_SORT_COLS.filter(c => c !== 'acc' || showAccount).map(c => (
            <span key={c} className={colSort.active?.id === c ? 'text-foreground' : ''}>
              <SortButton id={c} sort={colSort}>{COL_DEFS.statement[c]!.label}</SortButton>
            </span>
          ))}
        </div>
      )}
      {/* Mobilde alt menü (56px + güvenli alan) ve hızlı ekleme düğmesi listenin
          üstünde durur; son satırlar onların altında kalmasın. */}
      <div className={framed ? 'px-2 py-2' : 'px-4 py-2 pb-28 lg:pb-2'}>
        <div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {virtualItems.map(vi => {
            const row = rows[vi.index]
            return (
              <div
                key={vi.key}
                data-index={vi.index}
                ref={virtualizer.measureElement}
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start - startOffset}px)` }}
              >
                {row.kind === 'section' ? (
                  <SectionBanner id={row.id} count={row.count} topClass={row.first ? 'pt-1' : 'pt-5'} hidden={row.hidden} expanded={showAllFuture} onToggle={toggleAllFuture} />
                ) : row.kind === 'header' ? (
                  <DateSeparator date={row.date} topClass={row.dateIdx > 0 ? 'pt-5 pb-2.5' : 'pt-2 pb-2.5'} future={row.future} />
                ) : (
                  <CardTxRow
                    tx={row.tx}
                    purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                    future={row.future}
                    cat={catFor(row.tx)}
                    account={accById.get(row.tx.accountId)}
                    toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                    crossWs={crossWsPeers.get(row.tx.id)}
                    focused={focusedTxId === row.tx.id}
                    recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                    family={row.tx.familyMemberId ? personById.get(row.tx.familyMemberId) : undefined}
                    showAccount={showAccount}
                    projected={projectedIds?.has(row.tx.id)}
                    openModal={openModal}
                    removeTx={removeTx}
                    focusCategoryIds={focusCategoryIds}
                    mobile={isMobile}
                    hideTags={dense}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
