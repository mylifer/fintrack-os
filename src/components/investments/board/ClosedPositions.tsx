'use client'

import { Fragment, useMemo, useState, useSyncExternalStore } from 'react'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { closedPositions, type ClosedPosition } from '@/lib/utils/closed-positions'
import { cashFlowsOf } from '@/lib/utils/period-pnl'
import { matchesTokens, tokenize } from '@/lib/utils/boardText'
import { getAssetPrice } from '@/store/investment.store'
import { PriceHistoryChart } from '@/components/investments/LazyCharts'
import type { BuyPoint } from '@/components/investments/PriceHistoryChart'
import { TransactionTable } from './TransactionTable'
import { AssetLogo } from './AssetLogo'
import { ColTh } from '@/components/ui/BoardBits'
import { useColumnSort } from '@/lib/hooks/useColumnSort'
import { fundTitleCase } from '@/lib/assetLogos'
import { qtyTimelineFor } from './timeline'
import { assetMeta, chartGroupOf, fmtPct, pnlColor } from './shared'
import type { Account, InvestmentTransaction, PriceData, TefasFundPrice } from '@/types'

/* ── Kapanan pozisyonlar ─────────────────────────────────────────────────────
 * Tamamı satılmış varlıklar (ör. TP2) eldeki varlık listesinden düşer; bu
 * bölüm onları geri getirir. Satıra tıklanınca varlığın TÜM geçmişi (ilk
 * alımdan bugüne, MAX dönem) fiyat & pozisyon grafiği, alım/satış akışları
 * ve yalnız o varlığın işlemleriyle açılır. Görünümden bağımsızdır; arama
 * kutusu bu listeyi de süzer.
 * ------------------------------------------------------------------------- */

/* Telefon kartları sm altında, tablo sm ve üstünde CSS ile gösterilir. Açılan
   detay (grafik) yalnız görünen dalda çizilsin: ikisi birden DOM'da olmasın. */
const NARROW = '(max-width: 639px)'
const subscribeNarrow = (cb: () => void) => {
  const m = window.matchMedia(NARROW)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
function useNarrow(): boolean {
  return useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false)
}

const fmtSigned = (v: number) => (v >= 0 ? '+' : '−') + formatCurrency(Math.abs(v))

function fmtDuration(days: number): string {
  if (days < 31) return `${days} gün`
  if (days < 365) return `${Math.round(days / 30.4)} ay`
  const y = days / 365
  return `${y.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} yıl`
}

export function ClosedPositions({
  transactions, prices, fundPrices, accounts, query, onEditTx, onDeleteTx, range,
}: {
  transactions: InvestmentTransaction[]
  prices:       PriceData | null
  fundPrices:   Record<string, TefasFundPrice>
  accounts:     Account[]
  query:        string
  onEditTx:     (tx: InvestmentTransaction) => void
  onDeleteTx:   (id: string) => void
  /** Sayfada dönem seçiliyse: yalnız son satışı o dönemde olan pozisyonlar. */
  range?:       { from: string; to: string } | null
}) {
  const closedAll = useMemo(() => closedPositions(transactions), [transactions])
  const all = range ? closedAll.filter(c => c.lastSell >= range.from && c.lastSell <= range.to) : closedAll
  const [open, setOpen] = useState<string | null>(null)
  const narrow = useNarrow()

  const tokens = tokenize(query)
  const list = tokens.length
    ? all.filter(c => {
        const m = assetMeta(c.asset, fundPrices)
        return matchesTokens(`${m.label} ${m.subLabel ?? ''}`, tokens)
      })
    : all

  /** "Satıştan beri": son satış fiyatından bugüne birim fiyat değişimi.
   *  Hem satırda hem sıralamada aynı hesap kullanılsın diye tek yerde. */
  const sinceOf = (c: typeof list[number]): number | null => {
    const price = getAssetPrice(c.asset, prices, fundPrices)
    return price > 0 && c.lastSellPrice > 0 ? ((price - c.lastSellPrice) / c.lastSellPrice) * 100 : null
  }

  /* Başlıktan sıralama. Varsayılan sıra closedPositions'tan geldiği gibi. */
  const { sorted, sort } = useColumnSort(list, {
    asset:    { value: c => assetMeta(c.asset, fundPrices).label, text: true },
    // "Dönem" hücresi alış–satış aralığını yazar; sıralaması KAPANIŞ gününe göre.
    period:   { value: c => c.lastSell },
    bought:   { value: c => c.bought },
    sold:     { value: c => c.sold },
    realized: { value: c => c.realized },
    xirr:     { value: c => c.xirr },
    since:    { value: c => sinceOf(c) },
  }, { tiebreak: (a, b) => assetMeta(a.asset, fundPrices).label.localeCompare(assetMeta(b.asset, fundPrices).label, 'tr-TR') })

  if (!all.length) return null

  const realizedTotal = list.reduce((s, c) => s + c.realized, 0)

  return (
    <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
      <div className="px-4 sm:px-5 min-h-11 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60">
        <span className="text-sm font-semibold text-foreground/90">Kapanan Pozisyonlar</span>
        <span className={`text-xs tabular-nums font-medium ${pnlColor(realizedTotal)}`}>
          {fmtSigned(realizedTotal)}
        </span>
        <span className="ml-auto text-xs text-muted-foreground hidden sm:block">
          Tamamı satılan varlıklar · geçmiş grafiği için satıra tıkla
        </span>
      </div>

      {list.length === 0 ? (
        <div className="px-5 py-6 text-center text-sm text-muted-foreground">Aramaya uyan kapanmış pozisyon yok.</div>
      ) : (
        <>
        {/* Telefon: her pozisyon bir kart (geniş tablo yana kaymasın) */}
        <div className="sm:hidden divide-y divide-border/40">
          {list.map(c => {
            const meta = assetMeta(c.asset, fundPrices)
            const isOpen = open === c.asset
            return (
              <div key={c.asset} className={isOpen ? 'bg-accent/40' : undefined}>
                <ClosedCard
                  c={c}
                  label={meta.label}
                  subLabel={meta.subLabel}
                  fundPrices={fundPrices}
                  open={isOpen}
                  onToggle={() => setOpen(isOpen ? null : c.asset)}
                />
                {isOpen && narrow && (
                  <div className="px-3 pb-4">
                    <ClosedDetail
                      asset={c.asset}
                      label={meta.label}
                      transactions={transactions}
                      prices={prices}
                      fundPrices={fundPrices}
                      accounts={accounts}
                      onEditTx={onEditTx}
                      onDeleteTx={onDeleteTx}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr className="group/head text-xs font-medium text-muted-foreground">
                <ColTh id="asset"    sort={sort} className="px-5 text-left font-medium">Varlık</ColTh>
                <ColTh id="period"   sort={sort} className="px-3 text-left font-medium" title="Kapanış (son satış) gününe göre sırala">Dönem</ColTh>
                <ColTh id="bought"   sort={sort} align="right" className="px-3 text-right font-medium">Alış</ColTh>
                <ColTh id="sold"     sort={sort} align="right" className="px-3 text-right font-medium">Satış</ColTh>
                <ColTh id="realized" sort={sort} align="right" className="px-3 text-right font-medium">Gerçekleşen K/Z</ColTh>
                <ColTh id="xirr"     sort={sort} align="right" className="px-3 text-right font-medium">Yıllık (XIRR)</ColTh>
                <ColTh id="since"    sort={sort} align="right" className="px-5 text-right font-medium" title="Son satış fiyatından bugüne birim fiyat değişimi — bu sütuna göre sırala">Satıştan beri</ColTh>
              </tr>
            </thead>
            <tbody>
              {sorted.map(c => {
                const meta = assetMeta(c.asset, fundPrices)
                const isOpen = open === c.asset
                const since = sinceOf(c)
                return (
                  <Fragment key={c.asset}>
                    <tr
                      className={`border-t border-border/40 cursor-pointer transition-colors ${isOpen ? 'bg-accent/60' : 'hover:bg-accent/40'}`}
                      onClick={() => setOpen(isOpen ? null : c.asset)}
                    >
                      <td className="px-5 py-2.5">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          className="flex items-center gap-2 text-left"
                          onClick={e => { e.stopPropagation(); setOpen(isOpen ? null : c.asset) }}
                        >
                          <span className="text-xs text-muted-foreground w-3">{isOpen ? '▾' : '▸'}</span>
                          <AssetLogo asset={c.asset} name={meta.subLabel} size={20} />
                          <span className="font-medium text-foreground">{meta.label}</span>
                          {meta.subLabel && (
                            <span className="text-xs text-muted-foreground truncate max-w-[220px]" title={meta.subLabel}>
                              {fundTitleCase(meta.subLabel)}
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDate(c.firstBuy)} – {formatDate(c.lastSell)}
                        <span className="ml-1.5 text-xs">({fmtDuration(c.daysHeld)})</span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-foreground/90">{formatCurrency(c.bought)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-foreground/90">{formatCurrency(c.sold)}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums font-medium ${pnlColor(c.realized)}`}>
                        {fmtSigned(c.realized)}
                        {c.realizedPct !== null && <span className="ml-1.5 text-xs font-normal">{fmtPct(c.realizedPct)}</span>}
                      </td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${c.xirr === null ? 'text-muted-foreground' : pnlColor(c.xirr)}`}>
                        {c.xirr === null ? '—' : fmtPct(c.xirr * 100)}
                      </td>
                      <td className={`px-5 py-2.5 text-right tabular-nums ${since === null ? 'text-muted-foreground' : pnlColor(since)}`}>
                        {since === null ? '—' : fmtPct(since)}
                      </td>
                    </tr>
                    {isOpen && !narrow && (
                      <tr className="border-t border-border/40">
                        <td colSpan={7} className="px-5 py-4 bg-background/40">
                          <ClosedDetail
                            asset={c.asset}
                            label={meta.label}
                            transactions={transactions}
                            prices={prices}
                            fundPrices={fundPrices}
                            accounts={accounts}
                            onEditTx={onEditTx}
                            onDeleteTx={onDeleteTx}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  )
}

/** Telefonda tek kapanan pozisyon: başlık, büyük K/Z, alış · satış · süre. */
function ClosedCard({
  c, label, subLabel, fundPrices, open, onToggle,
}: {
  c:          ClosedPosition
  label:      string
  subLabel?:  string
  fundPrices: Record<string, TefasFundPrice>
  open:       boolean
  onToggle:   () => void
}) {
  const pctLine = [
    c.realizedPct !== null ? fmtPct(c.realizedPct, 1) : null,
    c.xirr !== null ? `yıllık ${fmtPct(c.xirr * 100, 1)}` : null,
  ].filter(Boolean).join(' · ')

  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="w-full text-left px-4 py-4 flex flex-col gap-3"
    >
      <div className="flex items-start gap-3 w-full">
        <AssetLogo asset={c.asset} fundPrices={fundPrices} name={subLabel} size={40} />
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold text-foreground leading-tight">{label}</div>
          {subLabel && (
            <div className="text-xs text-muted-foreground mt-0.5">{fundTitleCase(subLabel)}</div>
          )}
        </div>
        <span className="flex-shrink-0 text-xs font-medium text-muted-foreground bg-secondary rounded-full px-2 py-0.5">
          satıldı
        </span>
      </div>

      <div>
        <div className={`text-2xl font-bold tabular-nums leading-tight ${pnlColor(c.realized)}`}>
          {fmtSigned(c.realized)}
        </div>
        {pctLine && <div className="text-sm text-muted-foreground tabular-nums mt-0.5">{pctLine}</div>}
      </div>

      <div className="w-full border-t border-border/50 pt-3">
        <dl className="grid grid-cols-3 gap-2">
          <CardCell label="Alış" value={formatCurrency(c.bought)} />
          <CardCell label="Satış" value={formatCurrency(c.sold)} />
          <CardCell label="Süre" value={fmtDuration(c.daysHeld)} />
        </dl>
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <span>{formatDate(c.firstBuy)} – {formatDate(c.lastSell)}</span>
          <span className="ml-auto">{open ? 'Detayı gizle ▴' : 'Detay ▾'}</span>
        </div>
      </div>
    </button>
  )
}

function CardCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold text-foreground tabular-nums mt-0.5 whitespace-nowrap">{value}</dd>
    </div>
  )
}

function ClosedDetail({
  asset, label, transactions, prices, fundPrices, accounts, onEditTx, onDeleteTx,
}: {
  asset:        InvestmentTransaction['asset']
  label:        string
  transactions: InvestmentTransaction[]
  prices:       PriceData | null
  fundPrices:   Record<string, TefasFundPrice>
  accounts:     Account[]
  onEditTx:     (tx: InvestmentTransaction) => void
  onDeleteTx:   (id: string) => void
}) {
  const assetTxs = useMemo(() => transactions.filter(t => t.asset === asset), [transactions, asset])
  const qtyTimeline = useMemo(() => qtyTimelineFor(asset, transactions), [asset, transactions])
  const cashFlows = useMemo(() => cashFlowsOf(assetTxs), [assetTxs])
  const buyPoints: BuyPoint[] = useMemo(() => assetTxs
    .filter(t => t.type === 'buy')
    .map(t => ({
      date: t.date,
      description: `${t.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} ${label}`,
      totalCost: t.quantity * t.pricePerUnit,
    })), [assetTxs, label])

  const { group, fundCode } = chartGroupOf(asset)
  // Grafik geçmiş seri biriminde ankrajlanır (altında gram fiyatı) — bkz. buildRows.unitPrice
  const unitPrice = group === 'GOLD' ? (prices?.goldGramTry ?? 0) : getAssetPrice(asset, prices, fundPrices)

  return (
    <div className="flex flex-col gap-4">
      <PriceHistoryChart
        asset={group}
        fundCode={fundCode}
        label={`${label} — Fiyat & Pozisyon Geçmişi`}
        currentValue={0}
        currentPrice={unitPrice || undefined}
        buyPoints={buyPoints}
        qtyTimeline={qtyTimeline}
        cashFlows={cashFlows}
        defaultPeriod="MAX"
        closed
      />
      <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
        <div className="px-5 h-10 flex items-center border-b border-border/60">
          <span className="text-sm font-semibold text-foreground/90">{label} işlemleri</span>
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{assetTxs.length} işlem</span>
        </div>
        <TransactionTable
          transactions={assetTxs}
          fundPrices={fundPrices}
          accounts={accounts}
          onEdit={onEditTx}
          onDelete={onDeleteTx}
          showAsset={false}
        />
      </div>
    </div>
  )
}
