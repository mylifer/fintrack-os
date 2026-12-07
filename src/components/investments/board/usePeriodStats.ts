'use client'

import { useMemo } from 'react'
import { GOLD_GRAMS, getAssetPrice } from '@/store/investment.store'
import { periodPnl } from '@/lib/utils/period-pnl'
import { chartGroupOf, historyUnitMultiplier, prevAssetPrice, type AssetRow } from './shared'
import { useHistories, histKey, type HistorySpec } from './useAssetHistory'
import { assetPeriodStats, dayBefore, lastPriceOnOrBefore, type AssetPeriodStats } from './period'
import type { InvestmentAsset, InvestmentTransaction, PriceData, TefasFundPrice } from '@/types'

/* ── Yatırımlar sayfasının dönem hesabı ──────────────────────────────────────
 * Seçili dönem [from, to] için varlık başına dönem istatistiği (period.ts) ve
 * toplamlar. Dönem başı/sonu fiyatları /api/prices/history serilerinden gelir
 * (paylaşılan önbellek: grafiklerle aynı istekler). Süren dönemin sonu canlı
 * fiyattır; "bugün" (Günlük, gezinmesiz) seri beklemeden canlı önceki
 * kapanışla hesaplanır — üstteki "Bugün" ile aynı kaynak.
 *
 * Ziynet altınları (çeyrek, yarım…) için geçmiş kotasyon yok: seri gram
 * fiyatıdır. Gram × gram-karşılığı, bugünkü kotasyon/gram oranıyla
 * (işçilik payı) ölçeklenir; yoksa sırf kaynak farkı dönem K/Z'si gibi
 * görünürdü.
 * ------------------------------------------------------------------------- */

export interface PeriodTotals {
  value: number
  cost: number
  pnl: number
  pnlPct: number | null
}

export interface PeriodResult {
  stats: Map<InvestmentAsset, AssetPeriodStats>
  totals: PeriodTotals
  loading: boolean
  /** Dönemle ilgili olup fiyatı bulunamayan varlık sayısı (toplamlara katılmaz). */
  missing: number
}

/** Seri isteği dönem başından biraz önce başlar: tatil/hafta sonu kapanışı. */
const LEAD_DAYS = 10

export function usePeriodStats(opts: {
  enabled: boolean
  transactions: InvestmentTransaction[]
  prices: PriceData | null
  fundPrices: Record<string, TefasFundPrice>
  from: string
  to: string
  todayStr: string
  /** Günlük + bugün: dönem başı fiyatı canlı önceki kapanış. */
  liveDaily: boolean
}): PeriodResult {
  const { enabled, transactions, prices, fundPrices, from, to, todayStr, liveDaily } = opts
  const endsInPast = to < todayStr
  const endDate = endsInPast ? to : todayStr

  const assets = useMemo(
    () => [...new Set(transactions.filter(t => t.date <= to).map(t => t.asset))],
    [transactions, to],
  )

  const seriesFrom = useMemo(() => {
    const [y, m, d] = from.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d - LEAD_DAYS)).toISOString().slice(0, 10)
  }, [from])

  const specs: HistorySpec[] = useMemo(() => {
    if (!enabled || (liveDaily && !endsInPast)) return []
    const seen = new Map<string, HistorySpec>()
    for (const a of assets) {
      const spec = { ...chartGroupOf(a), from: seriesFrom }
      seen.set(histKey(spec), spec)
    }
    return [...seen.values()]
  }, [enabled, liveDaily, endsInPast, assets, seriesFrom])

  const { series, loading } = useHistories(specs)

  return useMemo(() => {
    const stats = new Map<InvestmentAsset, AssetPeriodStats>()
    const empty: PeriodResult = { stats, totals: { value: 0, cost: 0, pnl: 0, pnlPct: null }, loading: false, missing: 0 }
    if (!enabled) return empty

    const gramLive = prices?.goldGramTry ?? 0
    let missing = 0
    for (const asset of assets) {
      const liveRaw = getAssetPrice(asset, prices, fundPrices)
      const live = liveRaw > 0 ? liveRaw : undefined
      const mult = historyUnitMultiplier(asset)
      // Ziynet işçilik payı: bugünkü kotasyon ÷ (gram × gram karşılığı)
      const premium = asset in GOLD_GRAMS && live && gramLive > 0 ? live / (gramLive * mult) : 1
      const points = series[histKey({ ...chartGroupOf(asset), from: seriesFrom })]
      const hist = (date: string) => {
        if (!points?.length) return undefined
        const p = lastPriceOnOrBefore(points, date)
        return p === undefined ? undefined : p * mult * premium
      }
      // Baz yoksa (seri dönem başından sonra başlıyor) dönem içi ilk kapanış
      const firstWithin = () => {
        const p = points?.find(x => x.date >= from && x.date <= to)
        return p ? p.price * mult * premium : undefined
      }

      const start = liveDaily && !endsInPast
        ? (prevAssetPrice(asset, prices, fundPrices) ?? undefined)
        : (hist(dayBefore(from)) ?? firstWithin())
      const end = endsInPast ? hist(to) : live

      const s = assetPeriodStats(asset, transactions, from, to, { start, end }, endDate)
      if (s) { stats.set(asset, s); continue }
      // İlgisiz mi, fiyatı mı yok? Fiyat varmış gibi sor
      if (assetPeriodStats(asset, transactions, from, to, { start: 1, end: 1 }, endDate)) missing++
    }

    let value = 0, cost = 0, startValue = 0
    const flows = []
    for (const s of stats.values()) {
      value += s.valueEnd
      cost  += s.costEnd
      startValue += s.valueStart
      flows.push(...s.flows)
    }
    const { pnl, pct } = periodPnl({ startDate: dayBefore(from), startValue, endDate, endValue: value, flows })
    return { stats, totals: { value, cost, pnl, pnlPct: pct }, loading, missing: loading ? 0 : missing }
  }, [enabled, assets, prices, fundPrices, series, seriesFrom, from, to, transactions, liveDaily, endsInPast, endDate, loading])
}

/** Satırların K/Z alanlarını dönem değerleriyle değiştirir. Süren dönemde
 *  satır kümesi aynı (eldeki varlıklar); geçmiş dönemde dönem sonunda elde
 *  olanlar, dönem sonu fiyat ve miktarıyla. */
export function applyPeriodToRows(
  rows: AssetRow[],
  stats: Map<InvestmentAsset, AssetPeriodStats>,
  endsInPast: boolean,
  makePastRow: (s: AssetPeriodStats) => AssetRow,
): AssetRow[] {
  if (!endsInPast) {
    return rows.map(r => {
      const s = stats.get(r.asset)
      return { ...r, pnl: s?.pnl ?? 0, pnlPercent: s?.pnlPct ?? 0 }
    })
  }
  const out = [...stats.values()].filter(s => s.qtyEnd > 0).map(makePastRow)
  const total = out.reduce((sum, r) => sum + r.currentValue, 0)
  return out.map(r => ({ ...r, weight: total > 0 ? r.currentValue / total : 0 }))
}
