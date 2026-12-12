'use client'

import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Header } from '@/components/layout/Header'
import { PeriodTabs } from '@/components/ui/PeriodTabs'
import { SelectField } from '@/components/ui/Select'
import { BuySellModal } from '@/components/investments/BuySellModal'
import { useAccountStore, useInvestmentStore } from '@/store'
import { formatCurrency } from '@/lib/utils/currency'
import { matchesTokens, tokenize } from '@/lib/utils/boardText'
import { tefasCodesIn } from '@/lib/tefas'
import { marketAssetsIn } from '@/lib/market'
import { useFundTaxConfig } from '@/store/settings.store'
import { portfolioTax } from '@/lib/utils/fund-tax'
import { useInvestmentsView } from '@/components/layout/InvestmentsViewProvider'
import { INVESTMENTS_VIEWS } from '@/lib/investments-view'
import { TransactionTable } from './TransactionTable'
import { PriceTicker } from './PriceTicker'
import { ReturnsPanel } from './ReturnsPanel'
import { ClosedPositions } from './ClosedPositions'
import {
  SORT_LABELS, assetMeta, buildRows, fmtPct, pnlColor,
  type SortId,
} from './shared'
import { ClassicView }    from './views/ClassicView'
import { ConsoleView }    from './views/ConsoleView'
import { GroupedView }    from './views/GroupedView'
import { AllocationView } from './views/AllocationView'
import { FocusView }      from './views/FocusView'
import { usePeriodStats, applyPeriodToRows } from './usePeriodStats'
import type { AssetPeriodStats } from './period'
import type { ChartRange } from '@/components/investments/PriceHistoryChart'
import { format, startOfMonth } from 'date-fns'
import { formatDateShort, formatPeriodLabel, getPeriodRangeAt, today } from '@/lib/utils/date'
import type { InvestmentTransaction, PeriodType } from '@/types'
import { everyMinute } from '@/lib/price-snapshot'

/* ── Yatırım tahtası ─────────────────────────────────────────────────────────
 * Liste sayfalarının tahta kalıbı (board-pages-pattern) buraya taşındı: kabuk
 * her şeyi tutar — fiyat şeridi, özet, arama, sıralama, görünüm seçici, al/sat,
 * işlem geçmişi — görünümler saf sunumdur. GÖRÜNÜM DEĞİŞTİRMEK satır kümesini
 * ya da tutarları DEĞİŞTİRMEZ; yalnız sunum ve kırılım değişir.
 *
 * Görünüm tercihi ÇEREZDE (lib/investments-view.ts) ve sunucudan gelir; buradaki
 * segment seçici ile Ayarlar > Yatırım Görünümü kartı aynı değeri yazar.
 *
 * Beş görünüm (varsayılan Klasik):
 *   Klasik   — eski düzen: özet kartları + varlık başına grafik ızgarası + tablo
 *   Konsol   — tek yoğun tablo, satır içi eğri, satır açılınca grafik
 *   Sınıf    — birleşik portföy grafiği + sınıfa göre gruplu tablo, ara toplamlar
 *   Dağılım  — kompozisyon (yığılı çubuk) ana kahraman, sınıfa inilebilir
 *   Odak     — varlık rayı + seçili varlığın grafiği, künyesi ve işlemleri
 * ------------------------------------------------------------------------- */

const SORTS: SortId[] = ['value', 'pnl', 'pnlPct', 'day', 'cost', 'name']

export function InvestmentBoard() {
  const load              = useInvestmentStore(s => s.load)
  const transactions      = useInvestmentStore(s => s.transactions)
  const prices            = useInvestmentStore(s => s.prices)
  const pricesLoading     = useInvestmentStore(s => s.pricesLoading)
  const pricesError       = useInvestmentStore(s => s.pricesError)
  const goldStaleAt       = useInvestmentStore(s => s.goldStaleAt)
  const fetchPrices       = useInvestmentStore(s => s.fetchPrices)
  const fundPrices        = useInvestmentStore(s => s.fundPrices)
  const fundPricesError   = useInvestmentStore(s => s.fundPricesError)
  const getHoldings       = useInvestmentStore(s => s.getHoldings)
  const removeTransaction = useInvestmentStore(s => s.removeTransaction)
  const accounts          = useAccountStore(useShallow(s => s.accounts))
  const fundTax           = useFundTaxConfig()

  const [modalOpen, setModalOpen] = useState(false)
  const [modalType, setModalType] = useState<'buy' | 'sell'>('buy')
  const [editingTx, setEditingTx] = useState<InvestmentTransaction | null>(null)
  // Silme reddedilirse (ör. alım silinince sonraki satış elde olmayanı satmış
  // görünür) nedeni gösterilir — store hiçbir şey yazmadan durur
  const [deleteError, setDeleteError] = useState<string | null>(null)
  async function deleteTx(id: string) {
    setDeleteError(null)
    try { await removeTransaction(id) }
    catch (err) { setDeleteError(err instanceof Error ? err.message : 'Silinemedi, tekrar dene.') }
  }

  const [query, setQuery] = useState('')
  const [sort,  setSort]  = useState<SortId>('value')

  // Görünüm tercihi tek kaynaktan gelir: çerez → kök layout → sağlayıcı.
  // Buradaki segment seçici ile Ayarlar'daki kart AYNI değeri yazar.
  const { view, setView } = useInvestmentsView()

  useEffect(() => {
    load()
    fetchPrices()
    // Dakika başında: iOS ile aynı anda yenilensin (ortak fiyat kaydı)
    return everyMinute(fetchPrices)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const holdings = getHoldings()

  // ── Dönem filtresi (Ana Sayfa'daki gibi; sayfaya özel, global dönemi
  // değiştirmez). Her açılışta "Tüm Zamanlar": sayfanın bilinen hali — değer −
  // maliyet. Başka bir dönem seçilince tüm K/Z'ler o dönemin getirisi olur
  // (bkz. period.ts), değer/maliyet dönem sonuna göre, işlem geçmişi döneme süzülür.
  const [periodType, setPeriodType] = useState<PeriodType>('all')
  const [navState, setNavState] = useState<{ type: PeriodType; offset: number }>({ type: 'all', offset: 0 })
  const periodOffset = navState.type === periodType ? navState.offset : 0
  const setPeriodOffset = (offset: number) => setNavState({ type: periodType, offset })
  const [customActive, setCustomActive] = useState(false)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const todayStr = today()
  const { from, to } = customActive
    ? { from: customFrom || format(startOfMonth(new Date()), 'yyyy-MM-dd'), to: customTo || todayStr }
    : getPeriodRangeAt(periodType, periodOffset)
  const isAllTime = !customActive && periodType === 'all'
  // Varlık grafikleri de sayfa filtresini izler (kendi dönem düğmeleri gizlenir)
  const chartRange: ChartRange = isAllTime ? 'all' : { from, to }
  const endsInPast = !isAllTime && to < todayStr
  const periodLabel = customActive
    ? `${formatDateShort(from)} – ${formatDateShort(to)}`
    : formatPeriodLabel(periodType, periodOffset)

  // Fon şeridi yalnız AKTİF alanın fonlarını/hisselerini göstersin — fundPrices
  // tek sözlük ve alan değiştikçe birikiyor. Anahtarlar: fon kodu + tam hisse/kripto varlığı.
  const wsFundCodes = useMemo(
    () => new Set<string>([
      ...tefasCodesIn(transactions.map(t => t.asset)),
      ...marketAssetsIn(transactions.map(t => t.asset)),
    ]),
    [transactions],
  )

  const liveRows = useMemo(
    () => buildRows(holdings, transactions, prices, fundPrices),
    [holdings, transactions, prices, fundPrices],
  )

  const period = usePeriodStats({
    enabled: !isAllTime,
    transactions, prices, fundPrices, from, to, todayStr,
    liveDaily: !customActive && periodType === 'daily' && periodOffset === 0,
  })

  // Satırlar: Tüm Zamanlar'da canlı; dönemde K/Z alanları dönem getirisi.
  // Geçmişte biten dönemde dönem sonunda elde olan varlıklar, o günkü
  // miktar ve fiyatla (günlük değişim orada anlamsız → null).
  const allRows = useMemo(() => {
    if (isAllTime) return liveRows
    const pastTxs = transactions.filter(t => t.date <= to)
    const pastRow = (st: AssetPeriodStats) => {
      const [row] = buildRows([{
        asset: st.asset, quantity: st.qtyEnd, avgCostPerUnit: st.costEnd / st.qtyEnd, totalCost: st.costEnd,
        currentPrice: st.priceEnd, currentValue: st.valueEnd, pnl: st.pnl, pnlPercent: st.pnlPct ?? 0,
      }], pastTxs, prices, fundPrices)
      const live = liveRows.find(r => r.asset === st.asset)
      return { ...row, dayPct: null, dayValue: null, hasPrices: true, unitPrice: live?.unitPrice ?? row.unitPrice }
    }
    return applyPeriodToRows(liveRows, period.stats, endsInPast, pastRow)
  }, [isAllTime, liveRows, period.stats, endsInPast, transactions, to, prices, fundPrices])

  // Arama satırları SÜZER, tutarları değiştirmez: özet şeridi hep tüm portföyü
  // gösterir (aksi halde "toplam" aramaya göre oynardı).
  const tokens = tokenize(query)
  const rows = useMemo(
    () => (tokens.length
      ? allRows.filter(r => matchesTokens(`${r.meta.label} ${r.meta.subLabel ?? ''}`, tokens))
      : allRows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allRows, query],
  )

  // Fiyatı gelmeyen varlık toplamlara KATILMAZ: computeHoldings onu değer 0,
  // K/Z −maliyet sayar; eklenirse %100 zarar gibi görünürdü (ReturnsPanel ile aynı).
  const pricedRows = liveRows.filter(r => r.hasPrices)
  const liveValue  = pricedRows.reduce((s, r) => s + r.currentValue, 0)
  const liveCost   = pricedRows.reduce((s, r) => s + r.totalCost, 0)
  // Dönemde toplamlar dönem hesabından: dönem içinde tamamen satılanların
  // gerçekleşen kârı da K/Z'ye girer (satırlarda görünmeseler de).
  const totalValue = isAllTime ? liveValue : period.totals.value
  const totalCost  = isAllTime ? liveCost  : period.totals.cost
  const totalPnl   = isAllTime ? liveValue - liveCost : period.totals.pnl
  const totalPnlPct = isAllTime ? (liveCost > 0 ? (totalPnl / liveCost) * 100 : 0) : (period.totals.pnlPct ?? 0)

  // Stopaj karşılığı — TEFAS fonlarının GERÇEKLEŞMEMİŞ kârı üzerinden, fon
  // bazında (bkz. lib/utils/fund-tax). Ayar kapalıyken 0'dır ve hiçbir satır
  // görünmez; toplam değer/maliyet/K-Z brüt kalmaya DEVAM eder — net yalnızca
  // ek bir okuma olarak gösterilir, mevcut sayıların anlamı değişmez.
  // Stopaj bugün satılsa ödenecek tutardır — dönemden bağımsız, canlı satırlardan.
  const totalTax = useMemo(() => portfolioTax(liveRows, fundTax), [liveRows, fundTax])
  const netAfterTax = totalValue - totalTax

  // Günlük değişim: yalnızca önceki kapanışı BİLİNEN varlıklardan toplanır;
  // bilinmeyenler 0 sayılmaz, tutar eksik kalmasın diye ayrıca sayılır.
  const dayKnown  = liveRows.filter(r => r.dayValue !== null)
  const dayValue  = dayKnown.reduce((s, r) => s + (r.dayValue ?? 0), 0)
  const dayBase   = dayKnown.reduce((s, r) => s + (r.currentValue - (r.dayValue ?? 0)), 0)
  const dayPct    = dayBase > 0 ? (dayValue / dayBase) * 100 : null
  const dayMissing = liveRows.length - dayKnown.length

  // İşlem geçmişi de seçili döneme süzülür
  const periodTxs = useMemo(
    () => (isAllTime ? transactions : transactions.filter(t => t.date >= from && t.date <= to)),
    [isAllTime, transactions, from, to],
  )

  const visibleTxs = useMemo(() => {
    if (!tokens.length) return periodTxs
    const keep = new Set(rows.map(r => r.asset))
    return periodTxs.filter(t => keep.has(t.asset)
      || matchesTokens(assetMeta(t.asset, fundPrices).label, tokens)
      || matchesTokens(t.note ?? '', tokens))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodTxs, rows, query, fundPrices])

  function openBuy()  { setEditingTx(null); setModalType('buy');  setModalOpen(true) }
  function openSell() { setEditingTx(null); setModalType('sell'); setModalOpen(true) }
  function openEdit(tx: InvestmentTransaction) { setEditingTx(tx); setModalOpen(true) }

  const activeView = INVESTMENTS_VIEWS.find(v => v.key === view)!
  const hasPortfolio = allRows.length > 0 || totalCost > 0 || (!isAllTime && period.stats.size > 0)
  const pnlLabel = isAllTime ? 'Kar / Zarar' : 'Dönem K/Z'
  const pnlPctLabel = isAllTime ? 'K/Z %' : 'Dönem K/Z %'

  return (
    <>
      <Header title="Yatırımlar" action={{ label: 'İşlem Ekle', onClick: openBuy }} />

      <PriceTicker
        prices={prices}
        fundPrices={fundPrices}
        wsFundCodes={wsFundCodes}
        loading={pricesLoading}
        error={[pricesError, fundPricesError].filter(Boolean).join(' · ') || null}
        onRefresh={fetchPrices}
        goldStaleAt={goldStaleAt}
      />

      {deleteError && (
        <div role="alert" className="mx-6 lg:mx-8 mt-3 flex items-start justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <span>{deleteError}</span>
          <button onClick={() => setDeleteError(null)} aria-label="Kapat" className="flex-shrink-0 text-muted-foreground hover:text-foreground">✕</button>
        </div>
      )}

      <PeriodTabs
        value={periodType}
        onChange={setPeriodType}
        nav={customActive ? undefined : { offset: periodOffset, label: periodLabel, onChange: setPeriodOffset }}
        custom={{
          active: customActive,
          from: customFrom,
          to: customTo,
          onActivate: () => { setCustomActive(true); setPeriodOffset(0) },
          onExit: () => { setCustomActive(false); setPeriodOffset(0) },
          onChange: ({ from: f, to: t }) => {
            if (f !== undefined) setCustomFrom(f)
            if (t !== undefined) setCustomTo(t)
          },
        }}
      />

      <div className="p-4 lg:p-6 flex flex-col gap-5 overflow-auto flex-1">

        {/* ── Özet şeridi ───────────────────────────────────────────
            Dört kart yerine tek şerit: aynı sayılar, dört kat az dikey alan —
            grafik/tablo ekranın üstünde kalsın. */}
        {hasPortfolio && view !== 'classic' && (
          <div className="rounded-xl border border-border/60 bg-card px-5 py-3.5 flex flex-wrap items-center gap-x-8 gap-y-3">
            <SumItem label="Toplam Değer" value={formatCurrency(totalValue)} strong />
            <SumItem label="Maliyet"      value={formatCurrency(totalCost)} />
            <SumItem
              label={pnlLabel}
              value={(totalPnl >= 0 ? '+' : '−') + formatCurrency(Math.abs(totalPnl))}
              className={pnlColor(totalPnl)}
            />
            <SumItem
              label={pnlPctLabel}
              value={fmtPct(totalPnlPct)}
              className={pnlColor(totalPnl)}
            />
            {totalTax > 0 && (
              <SumItem
                label="Net (Stopaj Sonrası)"
                value={formatCurrency(netAfterTax)}
                note={`Stopaj karşılığı ${formatCurrency(totalTax)}`}
              />
            )}
            {!endsInPast && <SumItem
              label="Bugün"
              value={dayPct === null ? '—' : `${(dayValue >= 0 ? '+' : '−')}${formatCurrency(Math.abs(dayValue))} · ${fmtPct(dayPct)}`}
              className={dayPct === null ? 'text-muted-foreground' : pnlColor(dayValue)}
              note={dayMissing > 0 ? `${dayMissing} varlıkta önceki kapanış yok` : undefined}
            />}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">
              {allRows.length} varlık · {periodTxs.length} işlem
            </span>
          </div>
        )}

        {/* ── Araç çubuğu ───────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px] max-w-[300px]">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-xs pointer-events-none">⌕</span>
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') setQuery('') }}
              placeholder="Varlık ara…"
              aria-label="Varlık ara"
              className="w-full h-9 pl-9 pr-9 rounded-xl border border-input bg-background dark:bg-muted text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Aramayı temizle"
                className="absolute right-2 top-1/2 -translate-y-1/2 size-6 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >✕</button>
            )}
          </div>

          <SelectField
            value={sort}
            onChange={e => setSort(e.target.value as SortId)}
            options={SORTS.map(id => ({ value: id, label: `Sırala: ${SORT_LABELS[id]}` }))}
            className="w-fit bg-card text-xs"
          />

          {/* Görünüm seçici */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-secondary/60">
            {INVESTMENTS_VIEWS.map(v => (
              <button
                key={v.key}
                onClick={() => setView(v.key)}
                title={v.hint}
                aria-pressed={view === v.key}
                className={`px-3 h-7 rounded-lg text-xs font-semibold transition-colors ${
                  view === v.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >{v.label}</button>
            ))}
          </div>

          <div className="flex gap-2 ml-auto">
            <button
              onClick={openBuy}
              className="px-3 h-9 rounded-xl bg-green-600 text-white dark:text-green-950 text-xs font-semibold hover:bg-green-600/80 transition-colors"
            >Al</button>
            <button
              onClick={openSell}
              className="px-3 h-9 rounded-xl bg-destructive text-white text-xs font-semibold hover:bg-destructive/80 transition-colors"
            >Sat</button>
          </div>
        </div>

        {!isAllTime && (
          <p className="text-xs text-muted-foreground -mt-2 px-1" data-testid="investment-period-note">
            <span className="font-medium text-foreground">{periodLabel}:</span>{' '}
            K/Z dönem içindeki değişimdir; alım ve satışlar kazanç sayılmaz.
            {endsInPast ? ' Değer ve maliyet dönem sonuna göre.' : ''}
            {period.loading && ' Geçmiş fiyatlar yükleniyor…'}
            {period.missing > 0 && ` ${period.missing} varlıkta geçmiş fiyat bulunamadı; toplama katılmadı.`}
          </p>
        )}

        <p className="text-xs text-muted-foreground -mt-2 px-1">
          {activeView.hint}
          {query && ` · ${rows.length}/${allRows.length} varlık eşleşti`}
        </p>

        {/* ── Görünüm ───────────────────────────────────────────────── */}
        {rows.length === 0 ? (
          <div className="rounded-xl border border-border/60 bg-card px-5 py-12 text-center text-sm text-muted-foreground">
            {query ? 'Aramaya uyan varlık yok.'
              : transactions.length ? 'Elde varlık yok — satılan varlıklar aşağıda, Kapanan Pozisyonlar bölümünde.'
              : 'Portföyde varlık yok. Yatırım işlemi ekle.'}
          </div>
        ) : view === 'classic' ? (
          <ClassicView
            rows={rows} transactions={transactions}
            prices={prices} fundPrices={fundPrices} sort={sort}
            totalValue={totalValue} totalCost={totalCost} totalTax={totalTax}
            totalPnl={totalPnl} totalPnlPct={totalPnlPct} pnlLabel={pnlLabel} pnlPctLabel={pnlPctLabel}
            onBuy={openBuy} onSell={openSell} chartRange={chartRange}
          />
        ) : view === 'console' ? (
          <ConsoleView rows={rows} transactions={transactions} query={query} sort={sort} onSort={setSort} chartRange={chartRange} />
        ) : view === 'grouped' ? (
          <GroupedView
            rows={rows} transactions={transactions} query={query} sort={sort} onSort={setSort}
            totalValue={totalValue}
          />
        ) : view === 'alloc' ? (
          <AllocationView
            rows={rows} transactions={transactions} query={query} sort={sort} onSort={setSort}
            totalValue={totalValue}
          />
        ) : (
          <FocusView
            rows={rows} transactions={transactions} fundPrices={fundPrices} accounts={accounts}
            query={query} sort={sort}
            onEditTx={openEdit}
            onDeleteTx={deleteTx}
            chartRange={chartRange}
          />
        )}

        {/* ── Kapanan pozisyonlar: tamamı satılan varlıkların geçmiş grafiği */}
        <ClosedPositions
          transactions={transactions}
          prices={prices}
          fundPrices={fundPrices}
          accounts={accounts}
          query={query}
          onEditTx={openEdit}
          onDeleteTx={deleteTx}
          range={isAllTime ? null : { from, to }}
        />

        {/* ── Getiri: gerçekleşen K/Z + XIRR — aramadan bağımsız, tüm portföy;
            dönem seçiliyse dönemin satışları ve dönem K/Z'si */}
        <ReturnsPanel
          rows={liveRows} transactions={transactions} fundPrices={fundPrices}
          period={isAllTime ? null : { from, to, label: periodLabel, stats: period.stats, pnl: period.totals.pnl }}
        />

        {/* ── İşlem geçmişi ─────────────────────────────────────────
            Odak görünümü işlemleri kendi sağ panelinde varlık bazında
            gösteriyor; aynı listeyi altta ikinci kez basmıyoruz. */}
        {view !== 'focus' && (
          <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
            <div className="px-5 h-11 flex items-center border-b border-border/60">
              <span className="text-sm font-semibold text-foreground/90">İşlem Geçmişi</span>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                {visibleTxs.length} işlem
              </span>
            </div>
            <TransactionTable
              transactions={visibleTxs}
              fundPrices={fundPrices}
              accounts={accounts}
              onEdit={openEdit}
              onDelete={deleteTx}
            />
          </div>
        )}
      </div>

      <BuySellModal
        open={modalOpen}
        defaultType={modalType}
        editingTx={editingTx}
        onClose={() => { setModalOpen(false); setEditingTx(null) }}
      />
    </>
  )
}

function SumItem({ label, value, className = '', strong = false, note }: {
  label: string; value: string; className?: string; strong?: boolean; note?: string
}) {
  return (
    <div title={note}>
      <span className="text-xs font-medium text-muted-foreground block">{label}</span>
      <span className={`tabular-nums ${strong ? 'text-lg font-medium' : 'text-sm font-medium'} ${className || 'text-foreground'}`}>
        {value}
      </span>
      {note && <span className="block text-xs text-sky-500/90">{note}</span>}
    </div>
  )
}
