'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Card } from '@/components/ui/card'
import { formatCompact, formatCurrency, formatPercentNumber } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'
import { AreaChart, Area, XAxis, YAxis, Tooltip } from 'recharts'
import { PortalTooltip } from '@/components/charts/PortalTooltip'
import type { AssetGroup, PricePoint } from '@/app/api/prices/history/route'
import { periodPnl, type CashFlow } from '@/lib/utils/period-pnl'
import { fetchPriceHistory } from '@/lib/price-history-cache'

// ── Constants ──────────────────────────────────────────────────────

const COLORS: Record<AssetGroup, string> = {
  GOLD:  '#d97706',
  USD:   '#2563eb',
  EUR:   '#7c3aed',
  GBP:   '#0891b2',
  TEFAS: '#e11d48',
  MARKET: '#0d9488',
}

const RAW_PRICE_LABEL: Record<AssetGroup, string> = {
  GOLD:  'Gram fiyatı',
  USD:   'USD/TRY kuru',
  EUR:   'EUR/TRY kuru',
  GBP:   'GBP/TRY kuru',
  TEFAS: 'Birim pay fiyatı',
  MARKET: 'Birim fiyat',
}

// Each series is independently normalized to its own vertical band on a shared Y-axis.
// Portfolio occupies the upper band (55–100), unit price the lower band (0–45).
const UPPER_MIN = 55
const UPPER_MAX = 100
const LOWER_MIN = 0
const LOWER_MAX = 45

const PRICE_COLOR = 'var(--color-green-600, #16a34a)'

const TR_MONTHS = ['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara']
const TR_DAYS   = ['Paz','Pzt','Sal','Çar','Per','Cum','Cts']

function fmtAxisDate(iso: string, period: Period): string {
  const parts = iso.split('-')
  const y = parseInt(parts[0])
  const m = parseInt(parts[1])
  const d = parseInt(parts[2])
  if (period === '1H') return TR_DAYS[new Date(y, m - 1, d).getDay()] ?? ''
  if (period === '1A') return `${d} ${TR_MONTHS[m - 1] ?? ''}`
  if (period === '3A' || period === '1Y') return TR_MONTHS[m - 1] ?? ''
  return `${y}` // MAX
}

function fmtTooltipDate(iso: string) {
  const p = iso.split('-')
  return `${parseInt(p[2])} ${TR_MONTHS[parseInt(p[1]) - 1] ?? ''}`
}

// Yalnızca birim fiyatlar için (altın gramı, kur, fon payı) — portföy değerleri
// sayfanın geri kalanıyla (özet kartları) birebir aynı görünsün diye formatCompact kullanır
function fmtPrice(n: number) {
  // Fon pay fiyatları ₺1-10 aralığında olabildiğinden küçük değerlerde 4 hane göster
  return n.toLocaleString('tr-TR', { maximumFractionDigits: n >= 1000 ? 0 : n < 10 ? 4 : 2 })
}

const CHART_H = 170

// ── Period ─────────────────────────────────────────────────────────

export type Period = '1H' | '1A' | '3A' | '1Y' | 'MAX'

const PERIODS: { key: Period; days: number }[] = [
  { key: '1H',  days: 7    },
  { key: '1A',  days: 30   },
  { key: '3A',  days: 90   },
  { key: '1Y',  days: 365  },
  { key: 'MAX', days: 1095 },
]

const TICK_GAP: Record<Period, number> = {
  '1H':  2,
  '1A':  28,
  '3A':  48,
  '1Y':  25,
  'MAX': 60,
}

// ── Public types ───────────────────────────────────────────────────

export interface BuyPoint {
  date:        string
  description: string
  totalCost:   number
}

// Cumulative quantity held after all transactions on each date (sorted asc).
// Used to compute correct portfolio value at every historical point.
export interface QtyPoint {
  date: string
  qty:  number
}

interface Props {
  asset:            AssetGroup
  fundCode?:        string   // asset === 'TEFAS' iken fon kodu (AFA); 'MARKET' iken tam varlık ('BIST:THYAO')
  label:            string
  currentValue?:    number
  currentPrice?:    number
  currentPrevPrice?: number  // canlı feed'deki bir önceki kapanış (fp.prevPrice) — bugünkü barın günlük değişimini kartla hizalar
  buyPoints?:       BuyPoint[]
  qtyTimeline?:     QtyPoint[]
  /** Alım (+) / satış (−) tutarları — dönem K/Z'sinden düşülür (bkz. period-pnl). */
  cashFlows?:       CashFlow[]
  /** Açılıştaki dönem (varsayılan 3A). Kapanan pozisyonlar MAX ile açılır. */
  defaultPeriod?:   Period
  /** Pozisyon tamamen satıldı: başlıkta ₺0 yerine "Pozisyon kapandı" yazılır. */
  closed?:          boolean
  /** Sayfanın dönem filtresi. Verilirse grafiğin kendi dönem düğmeleri gizlenir
   *  ve grafik bu aralığı çizer; 'all' = ilk alımdan bugüne. */
  range?:           ChartRange
}

export type ChartRange = { from: string; to: string } | 'all'

const DAY_MS = 86_400_000

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Dış aralığın uzunluğuna göre eksen biçimi için en yakın iç dönem. */
function periodForSpan(from: string, to: string): Period {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS
  if (days <= 10) return '1H'
  if (days <= 45) return '1A'
  if (days <= 120) return '3A'
  if (days <= 400) return '1Y'
  return 'MAX'
}

// ── Chart data row ─────────────────────────────────────────────────

// Sabit boş dizi: `?? []` her render'da yeni kimlik üretip chartData useMemo'sunu boşa koştururdu
const NO_POINTS: PricePoint[] = []
const NO_FLOWS: CashFlow[] = []

/** Recharts'ın dot/activeDot render fonksiyonuna verdiği alanlardan kullanılanlar. */
interface ChartDotProps {
  cx?: number
  cy?: number
  payload?: { date?: string }
}

interface ChartRow {
  date:         string
  value:        number
  rawPrice:     number
  realValue:    number
  realRawPrice: number
  // Bugünkü (canlı ankraj) nokta için günlük değişim, resmi son iki kapanıştan
  // (fp.price − fp.prevPrice) hesaplanır — dashboard "günlük getiri" kartıyla ve
  // aracı kurum ekranıyla birebir aynı olsun diye. Geçmiş noktalarda undefined
  // kalır; onlar ardışık seri farkını kullanmaya devam eder.
  dayValOverride?: number
  dayPctOverride?: number
}

// ── Component ─────────────────────────────────────────────────────

export function PriceHistoryChart({
  asset, fundCode, label, currentValue, currentPrice, currentPrevPrice, buyPoints = [], qtyTimeline = [], cashFlows = NO_FLOWS,
  defaultPeriod = '3A', closed = false, range,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [chartW, setChartW] = useState(400)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width
      if (w && w > 0) setChartW(Math.floor(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ── Period ──────────────────────────────────────────────────────
  const [ownPeriod, setPeriod] = useState<Period>(defaultPeriod)
  // Sayfa aralığı (varsa) iç dönemi ezer; 'all' MAX gibi davranır.
  // Ebeveyn her render'da yeni nesne verebilir: kimlik dizgelere bağlanır.
  const fixedFrom = range && range !== 'all' ? range.from : null
  const fixedTo   = range && range !== 'all' ? range.to : null
  const fixed = useMemo(
    () => (fixedFrom && fixedTo ? { from: fixedFrom, to: fixedTo } : null),
    [fixedFrom, fixedTo],
  )
  const period: Period = range === 'all' ? 'MAX' : fixed ? periodForSpan(fixed.from, fixed.to) : ownPeriod
  const todayLocal = today()
  // Aralık geçmişte bittiyse canlı fiyat/değer yerine aralık sonundaki kapanış gösterilir.
  const endsInPast = !!fixed && fixed.to < todayLocal

  // İlk hareket (ilk alım) tarihi — qtyTimeline artan sıralı, ilk elemanı ilk
  // işlemdir; boşsa buyPoints tarihlerinin en küçüğüne düşülür.
  const firstActivityDate = useMemo(() => {
    if (qtyTimeline.length) return qtyTimeline[0].date
    if (buyPoints.length) return buyPoints.reduce((m, b) => (b.date < m ? b.date : m), buyPoints[0].date)
    return null
  }, [qtyTimeline, buyPoints])

  // Kısa dönemler bugüne göre geriye sayar. MAX ise ilk alım tarihinden başlar —
  // böylece alım öncesi boş (portföy = 0) bölge çizilmez. İlk alım bilinmiyorsa
  // 1095 günlük geri-bakışa düşülür.
  const fetchFrom = useMemo(() => {
    // Dış aralık: başlangıçtan önceki son kapanış dayanak olsun diye birkaç gün
    // (hafta sonu/tatil payı) geriden istenir; fazlası chartData'da kırpılır.
    if (fixed) return shiftDate(fixed.from, -10)
    if (period === 'MAX' && firstActivityDate) return firstActivityDate
    const days = PERIODS.find(p => p.key === period)!.days
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - days)
    return d.toISOString().split('T')[0]
  }, [period, firstActivityDate, fixed])

  // NOT: Alım işaretçileri buradan değil, chartData hesaplandıktan sonra
  // en yakın satıra tutturularak (buyMarkers) türetilir — alım tarihi seride
  // birebir bulunmayabilir (hafta sonu/tatil, eksik CDN verisi).

  // ── Fetch ───────────────────────────────────────────────────────
  // Yanıt, hangi isteğe ait olduğunu (key) taşır: yükleniyor durumu "son yanıt
  // güncel isteğe ait değil" diye TÜRETİLİR — effect başında state sıfırlamaya
  // gerek kalmaz. Yeni istek sürerken önceki seri ekranda kalır (eski davranış).
  const requestKey = `${asset}|${fundCode ?? ''}|${fetchFrom}`
  const [result, setResult] = useState<{ key: string; data: PricePoint[]; error: boolean } | null>(null)
  const priceHistory = result?.data ?? NO_POINTS
  const loading = result?.key !== requestKey
  const error   = !loading && !!result?.error

  useEffect(() => {
    // Abort: hızlı periyot/varlık değişiminde eski yanıt yenisini ezmesin,
    // unmount sonrası setState olmasın
    const ctrl = new AbortController()
    const params = new URLSearchParams({ asset, from: fetchFrom })
    if (fundCode) params.set('code', fundCode)
    fetchPriceHistory(`/api/prices/history?${params}`, { signal: ctrl.signal })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((d: PricePoint[]) => setResult({ key: requestKey, data: d, error: false }))
      .catch(() => {
        if (!ctrl.signal.aborted) setResult(prev => ({ key: requestKey, data: prev?.data ?? [], error: true }))
      })
    return () => ctrl.abort()
  }, [asset, fundCode, fetchFrom, requestKey])

  // ── Chart data ───────────────────────────────────────────────────
  // currentValue may be 0 (all sold) — show flat portfolio line at 0.
  // currentValue undefined means prices not loaded yet — skip drawing.
  // qtyTimeline drives portfolio value: qty × historicalPrice at every point,
  // so multiple purchases/sells are reflected correctly.
  const chartData = useMemo((): ChartRow[] => {
    // Kapanan pozisyonda canlı fiyat şart değil: son kapanış ankraj olur
    const anchorPrice = currentPrice || (closed ? priceHistory[priceHistory.length - 1]?.price : undefined)
    if (!priceHistory.length || !anchorPrice || currentValue === undefined) return []

    // Yerel gün — işlem tarihleri (today() util) ile aynı sözleşme; UTC gün
    // TR saatiyle 00:00-03:00 arasında bir gün geride kalıp bugünkü alımı
    // grafiğin dışında bırakıyordu.
    const todayStr = today()

    // Quantity held at a given date (qtyTimeline sorted asc by date).
    // Returns 0 before any purchase and tracks each buy/sell accurately.
    const qtyAt = (date: string): number => {
      let qty = 0
      for (const e of qtyTimeline) {
        if (e.date > date) break
        qty = e.qty
      }
      return qty
    }

    const portfolioAt = (date: string, price: number): number => qtyAt(date) * price

    // Satırlar ham (tarih, fiyat, değer) kurulur. Bugün seride YOKSA canlı
    // kotasyon ankraj olarak eklenir; seride VARSA üzerine yazılmaz — geçmiş
    // seri (fawazahmed spot türevi / TEFAS) ile canlı kaynak (Kapalıçarşı,
    // ziynet premium'lu store değeri) farklı fiyat evrenleri: karışım son
    // noktada her gün suni sıçrama ve tooltip'te sahte günlük % üretiyordu.
    let points = priceHistory
    if (fixed) {
      // Aralık içi kapanışlar + başlangıçtan önceki son kapanış (dönem dayanağı)
      const before = points.filter(p => p.date < fixed.from)
      const inside = points.filter(p => p.date >= fixed.from && p.date <= fixed.to)
      points = before.length ? [before[before.length - 1], ...inside] : inside
    }
    const rows = points.map(p => ({ date: p.date, price: p.price, value: portfolioAt(p.date, p.price) }))
    if ((!fixed || fixed.to >= todayStr) && !rows.some(r => r.date === todayStr)) {
      rows.push({ date: todayStr, price: anchorPrice, value: currentValue })
    }

    const allPrices     = rows.map(r => r.price)
    const allPortfolios = rows.map(r => r.value)

    // Portföy bandı yalnızca pozisyonun açık olduğu (değer > 0) günlere normalize
    // edilir. Alım öncesi 0'lar banda girince pencere içinde açılmış pozisyonlarda
    // minP=0 oluyor ve günlük oynamalar piksel-altına sıkışıyordu — çizgi yalnız
    // alım sıçramalarında hareket ediyor gibi görünüyordu. 0 bölgesi clamp ile
    // bandın tabanında (UPPER_MIN) kalır.
    const activePortfolios = allPortfolios.filter(v => v > 0)
    const minP = activePortfolios.length ? Math.min(...activePortfolios) : 0
    const maxP = activePortfolios.length ? Math.max(...activePortfolios) : 0
    const minR = Math.min(...allPrices),     maxR = Math.max(...allPrices)

    const scaleP = (v: number) =>
      maxP === minP ? (UPPER_MIN + UPPER_MAX) / 2
                    : UPPER_MIN + Math.min(1, Math.max(0, (v - minP) / (maxP - minP))) * (UPPER_MAX - UPPER_MIN)

    const scaleR = (v: number) =>
      maxR === minR ? (LOWER_MIN + LOWER_MAX) / 2
                    : LOWER_MIN + ((v - minR) / (maxR - minR)) * (LOWER_MAX - LOWER_MIN)

    const makeRow = (date: string, price: number, realVal: number): ChartRow => ({
      date,
      value:        scaleP(realVal),
      rawPrice:     scaleR(price),
      realValue:    realVal,
      realRawPrice: price,
    })

    return rows.map(r => {
      const base = makeRow(r.date, r.price, r.value)
      // Bugünkü nokta: günlük değişimi resmi son iki kapanıştan türet (kart ile
      // aynı). Grafiğin geçmiş serisi canlı feed'e göre bir gün bayat olduğunda
      // ankrajın bir önceki noktaya farkı birden fazla günü kapsayıp barı
      // şişiriyordu — override bunu tek-günlük close-to-close'a sabitler.
      if (r.date === todayStr && currentPrevPrice && currentPrevPrice > 0 && currentPrice) {
        const qtyToday = qtyAt(todayStr)
        base.dayValOverride = qtyToday * (currentPrice - currentPrevPrice)
        base.dayPctOverride = ((currentPrice - currentPrevPrice) / currentPrevPrice) * 100
      }
      return base
    })
  }, [priceHistory, currentValue, currentPrice, currentPrevPrice, qtyTimeline, closed, fixed])

  // Her alımı grafikteki ilk >= tarihli satıra tuttur; satır yoksa son satıra.
  // Böylece tarihi seride birebir olmayan alımlar da işaretçi alır.
  const buyMarkers = useMemo(() => {
    const map = new Map<string, BuyPoint[]>()
    if (!chartData.length) return map
    const first = chartData[0].date
    for (const bp of buyPoints) {
      if (bp.date < fetchFrom) continue
      if (fixed && (bp.date <= first || bp.date > fixed.to)) continue
      const row = chartData.find(r => r.date >= bp.date) ?? chartData[chartData.length - 1]
      const arr = map.get(row.date)
      if (arr) arr.push(bp)
      else map.set(row.date, [bp])
    }
    return map
  }, [buyPoints, fetchFrom, chartData, fixed])

  // MAX'ta seri iki yıldan kısaysa (kapanan pozisyonlar çoğu zaman öyle)
  // yalnız yıl yazmak eksende "2026 2026 2026…" tekrarı yapıyordu: ay + yıl.
  const firstDate = chartData[0]?.date
  const lastDate  = chartData[chartData.length - 1]?.date
  const shortMax  = period === 'MAX' && !!firstDate && !!lastDate
    && (Date.parse(lastDate) - Date.parse(firstDate)) / 86_400_000 < 730
  const monthLabeled = period === '3A' || period === '1Y' || shortMax
  // Ay etiketli görünümlerde yalnız her ayın ilk günü etiketlenir; MAX'ta
  // etiketler sığsın diye gerekirse her N ayda bir (etiket ~70 px).
  const labelDates = useMemo((): Set<string> => {
    if (!monthLabeled) return new Set()
    const firsts: string[] = []
    const seen = new Set<string>()
    for (const row of chartData) {
      const monthKey = row.date.slice(0, 7)
      if (!seen.has(monthKey)) { seen.add(monthKey); firsts.push(row.date) }
    }
    const step = shortMax ? Math.max(1, Math.ceil(firsts.length / Math.max(1, Math.floor(chartW / 70)))) : 1
    const picked = firsts.filter((_, i) => i % step === 0)
    // Serinin en baştaki noktası eksenin tam kenarında: ortalanan etiket
    // yarısı dışarıda kesiliyordu ("ğu 26"). Yeterli etiket varsa atlanır.
    if (shortMax && picked.length >= 3 && picked[0] === chartData[0]?.date) picked.shift()
    return new Set(picked)
  }, [monthLabeled, shortMax, chartData, chartW])

  // ── Tick formatter (closed over period) ─────────────────────────
  // useMemo yok: React Compiler kendisi önbellekler (elle memo derlemeyi bozuyordu)
  const tickFmt = ((): ((iso: string) => string) => {
    if (shortMax) {
      return (iso: string) => {
        if (!labelDates.has(iso)) return ''
        const [y, m] = iso.split('-')
        return `${TR_MONTHS[parseInt(m) - 1] ?? ''} ${y.slice(2)}`
      }
    }
    if (!monthLabeled) {
      return (iso: string) => fmtAxisDate(iso, period)
    }
    return (iso: string) => labelDates.has(iso) ? fmtAxisDate(iso, period) : ''
  })()

  // ── Derived display values ───────────────────────────────────────
  const color  = COLORS[asset]
  const gradId = `grad-${asset}${fundCode ? `-${fundCode}` : ''}`

  // Dönem K/Z'si: değer farkından dönemdeki alımlar çıkarılır, satışlar geri
  // eklenir — satış portföyü küçültür ama kâr/zarar değildir.
  const pnlUntil = (row: ChartRow) => chartData.length
    ? periodPnl({
        startDate: chartData[0].date, startValue: chartData[0].realValue,
        endDate: row.date, endValue: row.realValue, flows: cashFlows,
      })
    : null
  const lastRow = chartData[chartData.length - 1]
  const periodResult = lastRow && currentValue !== undefined ? pnlUntil(lastRow) : null
  const up = (periodResult?.pnl ?? 0) >= 0

  const lastRaw  = (endsInPast ? undefined : currentPrice) || chartData[chartData.length - 1]?.realRawPrice
  const shownValue = endsInPast ? lastRow?.realValue : currentValue
  const firstRaw = chartData[0]?.realRawPrice
  const rawPct   = firstRaw && lastRaw ? ((lastRaw - firstRaw) / firstRaw) * 100 : null
  const rawUp    = rawPct !== null && rawPct >= 0

  return (
    <Card className="overflow-hidden gap-0 py-0">

      {/* ── Header ────────────────────────────────────────────────── */}
      <div className="px-5 pt-4 pb-2 flex items-start justify-between gap-3">
        {/* flex-1 şart: @container (container-type:inline-size) içsel genişliğe
            katkı vermez — flex item olarak 0'a çöker, başlık 2. satıra kayar. */}
        <div className="@container min-w-0 flex-1">
          <span className="text-xs font-bold text-muted-foreground block mb-1.5">
            {label}
          </span>

          {closed ? (
            <div className="text-sm font-semibold text-muted-foreground leading-none">Pozisyon kapandı</div>
          ) : shownValue !== undefined ? (
            /* Sabit 22px dar kolonda tutarı kırpıyordu — bkz. globals.css .kpi-value */
            /* Bakiye kısaltılmaz: kuruşuna kadar tam yazılır (formatCurrency).
               Uzun tutarlar 13cqi clamp'i ile kart genişliğine göre küçülür. */
            <div className="text-[clamp(0.8125rem,13cqi,1.375rem)] font-black tabular tracking-tight text-foreground leading-none">
              {formatCurrency(shownValue)}
            </div>
          ) : loading ? (
            <div className="h-7 w-28 bg-muted rounded animate-pulse" />
          ) : null}

          {periodResult && (
            <div className={`text-xs font-bold tabular mt-1 ${up ? 'text-green-600' : 'text-destructive'}`}>
              {up ? '↑ +' : '↓ −'}{formatCurrency(Math.abs(periodResult.pnl))}
              {periodResult.pct !== null && ` (%${formatPercentNumber(Math.abs(periodResult.pct), 2)})`}
              <span className="font-medium text-muted-foreground"> bu dönemde K/Z</span>
            </div>
          )}
        </div>

        {/* Period selector — sayfa filtresi varken gizli */}
        {!range && <div className="flex gap-px flex-shrink-0 mt-0.5">
          {PERIODS.map(p => (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key)}
              className={[
                'px-2 py-1 min-h-9 lg:min-h-0 text-xs font-bold rounded transition-colors leading-none',
                period === p.key ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground/60',
              ].join(' ')}
            >
              {p.key}
            </button>
          ))}
        </div>}
      </div>

      {/* ── Legend ────────────────────────────────────────────────── */}
      {!loading && chartData.length > 1 && (
        <div className="px-5 pb-2 flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <svg width="20" height="8">
              <line x1="0" y1="4" x2="20" y2="4" stroke={color} strokeWidth="2" />
            </svg>
            <span className="text-xs text-muted-foreground font-medium">Portföy</span>
          </div>
          <div className="flex items-center gap-1.5">
            <svg width="20" height="8">
              <line x1="0" y1="4" x2="20" y2="4" stroke={PRICE_COLOR} strokeWidth="1.5" strokeDasharray="4 2" />
            </svg>
            <span className="text-xs text-muted-foreground font-medium">
              {RAW_PRICE_LABEL[asset]}
              {lastRaw && (
                <span className="ml-1 tabular">
                  ₺{fmtPrice(lastRaw)}
                  {rawPct !== null && (
                    <span className={rawUp ? ' text-green-600' : ' text-destructive'}>
                      {' '}{rawUp ? '↑' : '↓'}%{formatPercentNumber(Math.abs(rawPct), 2)}
                    </span>
                  )}
                </span>
              )}
            </span>
          </div>
        </div>
      )}

      {/* ── Chart ─────────────────────────────────────────────────── */}
      <div ref={containerRef} style={{ width: '100%', height: CHART_H }}>

        {loading && (
          <div className="flex items-end px-5 pb-4 gap-1" style={{ height: CHART_H }}>
            {Array.from({ length: 14 }).map((_, i) => (
              <div
                key={i}
                className="flex-1 bg-muted rounded-sm animate-pulse"
                style={{ height: `${32 + Math.sin(i * 0.8) * 22 + 28}%`, animationDelay: `${i * 55}ms` }}
              />
            ))}
          </div>
        )}

        {error && (
          <div className="flex items-center justify-center" style={{ height: CHART_H }}>
            <span className="text-xs text-muted-foreground">Veri alınamadı</span>
          </div>
        )}

        {!loading && !error && chartData.length > 1 && (
          <AreaChart
            width={chartW}
            height={CHART_H}
            data={chartData}
            // Üst boşluk alım işaretçisi halesini (r=10–11) barındıracak kadar geniş
            // olmalı — yoksa zirvedeki işaretçiler SVG sınırında kesiliyor
            margin={{ top: 14, right: 12, left: 12, bottom: 0 }}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%"   stopColor={color} stopOpacity={0.18} />
                <stop offset="100%" stopColor={color} stopOpacity={0}    />
              </linearGradient>
            </defs>

            <YAxis domain={['auto', 'auto']} width={0} />

            <XAxis
              dataKey="date"
              tick={{ fill: '#71717a', fontSize: 12, fontFamily: 'inherit' }}
              tickLine={false}
              axisLine={false}
              tickFormatter={tickFmt}
              interval={monthLabeled ? 0 : 'preserveStartEnd'}
              minTickGap={monthLabeled ? 0 : TICK_GAP[period]}
            />

            <Tooltip
              cursor={{ stroke: color, strokeWidth: 1, strokeOpacity: 0.25 }}
              // Kutu PortalTooltip ile kartın dışına çizilir (kart ve tablo
              // kapsayıcıları onu alttan kesiyordu); recharts'ın kendi
              // sarmalayıcısı boş kalır.
              wrapperStyle={{ visibility: 'hidden' }}
              content={({ active, payload, label: lbl, coordinate }) => {
                if (!active || !payload?.length || !coordinate) return null
                const date = lbl as string
                const buys = buyMarkers.get(date)
                const rowIdx = chartData.findIndex(r => r.date === date)
                const row = rowIdx >= 0 ? chartData[rowIdx] : undefined
                // Günlük değişim: bir önceki seri noktasına göre birim fiyat farkı.
                // Bugünkü nokta override taşıyorsa (resmi son iki kapanış) onu kullan —
                // kart/aracı kurum ile birebir; aksi halde ardışık seri farkı.
                const prevRow = rowIdx > 0 ? chartData[rowIdx - 1] : undefined
                const override = row?.dayValOverride !== undefined
                const dayPct = override
                  ? row!.dayPctOverride!
                  : row && prevRow?.realRawPrice
                    ? ((row.realRawPrice - prevRow.realRawPrice) / prevRow.realRawPrice) * 100
                    : null
                // Portföy değerinin güne göre değişimi (alım günlerinde alımı da içerir)
                const dayVal = override
                  ? row!.dayValOverride!
                  : row && prevRow ? row.realValue - prevRow.realValue : null
                const dayValPct = override
                  ? row!.dayPctOverride!
                  : dayVal !== null && prevRow!.realValue > 0
                    ? (dayVal / prevRow!.realValue) * 100
                    : null
                // Önceki günün portföy kapanışı: bugünkü kapanış − günlük değişim.
                // Override'lı bugünkü noktada resmi son iki kapanışla (qty × prevPrice),
                // geçmiş noktalarda ardışık seri farkıyla hizalanır.
                const prevClose = dayVal !== null ? row!.realValue - dayVal : null
                // Dönem başından bu güne K/Z (alım/satış akışları hariç)
                const rowPnl = row && rowIdx > 0 ? pnlUntil(row) : null

                return (
                  <PortalTooltip anchor={containerRef} x={coordinate.x ?? 0} y={coordinate.y ?? 0}>
                  <div style={{
                    background: '#ffffff', border: '1px solid #e4e4e7',
                    borderRadius: 6, padding: '8px 12px', minWidth: 155,
                  }}>
                    <div style={{ fontSize: 12, color: '#71717a', marginBottom: 5 }}>
                      {fmtTooltipDate(date)}
                    </div>

                    {row && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <svg width="12" height="6"><line x1="0" y1="3" x2="12" y2="3" stroke={color} strokeWidth="2" /></svg>
                          <div>
                            <div style={{ fontSize: 12, color: '#71717a', marginBottom: 1 }}>Portföy</div>
                            <div style={{ fontSize: 14, fontWeight: 700, color: '#18181b', fontVariantNumeric: 'tabular-nums' }}>
                              {formatCompact(row.realValue)}
                              {dayVal !== null && dayVal !== 0 && (
                                <span style={{ marginLeft: 5, fontSize: 12, fontWeight: 700, color: dayVal >= 0 ? 'var(--color-green-600, #16a34a)' : '#dc2626' }}>
                                  {dayVal >= 0 ? '▲' : '▼'}{formatCompact(Math.abs(dayVal))}
                                  {dayValPct !== null && ` (%${formatPercentNumber(Math.abs(dayValPct), 2)})`}
                                </span>
                              )}
                            </div>
                            {prevClose !== null && (
                              <div style={{ fontSize: 12, color: '#71717a', fontVariantNumeric: 'tabular-nums', marginTop: 1 }}>
                                Önceki gün kapanış: <span style={{ fontWeight: 600, color: '#52525b' }}>{formatCompact(prevClose)}</span>
                              </div>
                            )}
                            {rowPnl && (
                              <div style={{ fontSize: 12, color: '#71717a', fontVariantNumeric: 'tabular-nums', marginTop: 1 }}>
                                Dönem K/Z:{' '}
                                <span style={{ fontWeight: 700, color: rowPnl.pnl >= 0 ? 'var(--color-green-600, #16a34a)' : '#dc2626' }}>
                                  {rowPnl.pnl >= 0 ? '+' : '−'}{formatCurrency(Math.abs(rowPnl.pnl))}
                                  {rowPnl.pct !== null && ` (%${formatPercentNumber(Math.abs(rowPnl.pct), 2)})`}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <svg width="12" height="6"><line x1="0" y1="3" x2="12" y2="3" stroke={PRICE_COLOR} strokeWidth="1.5" strokeDasharray="3 2" /></svg>
                          <div>
                            <div style={{ fontSize: 12, color: '#71717a', marginBottom: 1 }}>{RAW_PRICE_LABEL[asset]}</div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: '#18181b', fontVariantNumeric: 'tabular-nums' }}>
                              ₺{fmtPrice(row.realRawPrice)}
                              {dayPct !== null && dayPct !== 0 && (
                                <span style={{ marginLeft: 5, fontSize: 12, fontWeight: 700, color: dayPct >= 0 ? 'var(--color-green-600, #16a34a)' : '#dc2626' }}>
                                  {dayPct >= 0 ? '▲' : '▼'}%{formatPercentNumber(Math.abs(dayPct), 2)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {buys && (
                      <div style={{ borderTop: '1px solid #e4e4e7', marginTop: 7, paddingTop: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {buys.map((b, i) => (
                          <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                            <span style={{ fontSize: 12, marginTop: 1 }}>🛒</span>
                            <div>
                              <div style={{ fontSize: 12, color: '#71717a', fontWeight: 600, lineHeight: 1.3 }}>{b.description}</div>
                              <div style={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color }}>
                                {formatCompact(b.totalCost)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  </PortalTooltip>
                )
              }}
            />

            {/* Portfolio — solid filled area, buy markers */}
            <Area
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              fill={`url(#${gradId})`}
              dot={(props: ChartDotProps) => {
                const { cx = 0, cy = 0, payload } = props
                const date = payload?.date ?? ''
                if (!buyMarkers.has(date)) {
                  return <circle key={`nd-${date}`} cx={cx} cy={cy} r={0} fill="none" />
                }
                return (
                  <g key={`buy-${date}`}>
                    <circle cx={cx} cy={cy} r={10} fill={color} fillOpacity={0.12} />
                    <circle cx={cx} cy={cy} r={4}  fill={color} stroke="#ffffff" strokeWidth={2} />
                  </g>
                )
              }}
              activeDot={(props: ChartDotProps) => {
                const { cx = 0, cy = 0, payload } = props
                const date = payload?.date ?? ''
                const isBuy = buyMarkers.has(date)
                return (
                  <g key={`active-v-${date}`}>
                    {isBuy && <circle cx={cx} cy={cy} r={11} fill={color} fillOpacity={0.2} />}
                    <circle cx={cx} cy={cy} r={isBuy ? 5 : 4} fill={color} stroke="#ffffff" strokeWidth={2} />
                  </g>
                )
              }}
            />

            {/* Unit price — dashed green line, no fill */}
            <Area
              type="monotone"
              dataKey="rawPrice"
              stroke={PRICE_COLOR}
              strokeWidth={1.5}
              strokeDasharray="5 3"
              fill="none"
              dot={false}
              activeDot={{ r: 3, fill: PRICE_COLOR, stroke: 'none' }}
            />
          </AreaChart>
        )}

        {!loading && !error && chartData.length <= 1 && (
          <div className="flex items-center justify-center" style={{ height: CHART_H }}>
            <span className="text-xs text-muted-foreground">Yeterli veri yok</span>
          </div>
        )}
      </div>
    </Card>
  )
}
