'use client'

import dynamic from 'next/dynamic'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { useChartsReady } from '@/lib/hooks/useChartsReady'
import { useEffect, useMemo, useState } from 'react'
import { useTransactionStore, useAccountStore, useInvestmentStore, useDebtStore } from '@/store'
import { useShallow } from 'zustand/react/shallow'
import { calcNetWorth, calcNetWorthDelta, netWorthDelta, excludeFuture, calcDebtBurden, buildDebtBurdenSeries, buildPendingInstallmentSeries, withPendingInstallments } from '@/lib/utils/calculations'
import { getAssetPrice, computeHoldings, GOLD_GRAMS, assetLabel, valuePortfolio } from '@/store/investment.store'
import { summarizeMarketMoves, type AssetMove } from '@/lib/utils/market-moves'
import { formatCurrency, formatCompact, formatPercentNumber } from '@/lib/utils/currency'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import type { Transaction, InvestmentAsset, InvestmentTransaction } from '@/types'
import {
  makePriceAt, readHistCache, seriesKeyOf, HIST_CACHE_KEY, type PricePoint,
} from '@/lib/utils/price-history'
import type { NWTxItem } from './_NetWorthChart'
import { tufeLastLabel } from '@/lib/inflation'
import { buildChartPoints } from './nw-series'
import { fetchPriceHistory } from '@/lib/price-history-cache'

const Chart = dynamic(() => import('./_NetWorthChart'), {
  ssr: false,
  loading: () => <ChartSkeleton variant="area" height={240} />,
})

type Range = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'all'

const RANGES: { key: Range; label: string }[] = [
  { key: 'weekly',  label: 'Haftalık'      },
  { key: 'monthly', label: 'Aylık'         },
  { key: 'quarterly', label: '3 Aylık'     },   // kullanıcı talebi (Ara 2026)
  { key: 'yearly',  label: 'Yıllık'        },
  { key: 'all',     label: 'Tüm Zamanlar'  },
]

// Aralık seçimi YALNIZCA gösterilen pencereyi belirler; veri her zaman günlük
// çözünürlükte kalır (tooltip'te gün gün değişim görünür).
const RANGE_DAYS: Record<Range, number | null> = {
  weekly: 7, monthly: 30, quarterly: 91, yearly: 365, all: null,
}

const TREND_LABEL: Record<Range, string> = {
  weekly: 'son 7 günde', monthly: 'son 30 günde', quarterly: 'son 3 ayda', yearly: 'son 1 yılda', all: 'tüm zamanlarda',
}

// Local date string YYYY-MM-DD (avoids UTC offset issues)
function localDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

interface DayPoint { date: string; netWorth: number; delta: number; items: NWTxItem[] }

function fmtQty(q: number): string {
  return q.toLocaleString('tr-TR', { maximumFractionDigits: 4 })
}

// Geçmiş fiyat serileri localStorage'da tutulur ki grafik ilk boyamada doğru
// şekliyle açılsın; taze veri arka planda çekilip önbelleğin üzerine yazılır.
// (Tarihi fiyatlar değişmez — bayatlama riski yalnızca son 1-2 gün, onu da
// ileri doldurma + canlı fiyat oran-ankrajı kapatır.)
/** Özel aralığın kısa etiketi: "3 Kas – 20 Kas 2026". */
function customLabel(from: string, to: string): string {
  const f = parseLocalDate(from), t = parseLocalDate(to)
  const sameYear = f.getFullYear() === t.getFullYear()
  const a = f.toLocaleDateString('tr-TR', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
  const b = t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${a} – ${b}`
}

/** customRange: Ana Sayfa'da "Özel" tarih aralığı seçiliyse grafik yalnız o
 *  aralığı gösterir (kullanıcı talebi, Ara 2026); aralık düğmeleri yerine
 *  aralığın etiketi yazılır, değişim aralığın başı ile sonu arasındadır. */
export function NetWorthChart({ customRange = null }: { customRange?: { from: string; to: string } | null } = {}) {
  const [range, setRange] = useState<Range>('all')
  const chartsReady = useChartsReady()

  const allTransactions = useTransactionStore(s => s.transactions)
  // Bakiye artık gelecek tarihli işlemleri içermiyor — geriye dönük yürüyüş de
  // aynı kümede (sadece işlenmiş işlemler) yapılmalı, yoksa geçmiş günler kayar.
  const transactions = useMemo(() => excludeFuture(allTransactions), [allTransactions])
  const accounts     = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const prices       = useInvestmentStore(s => s.prices)
  const fundPrices   = useInvestmentStore(s => s.fundPrices)
  const investTxs    = useInvestmentStore(s => s.transactions)
  // Fiyatı HİÇ bilinmeyen varlık başlıktan da seriden de çıkar (dashboard kartı
  // ile aynı kural; geçmiş seriden fiyatlanırsa grafik sahte düşüş çizerdi)
  const portfolio    = useMemo(
    () => valuePortfolio(computeHoldings(investTxs, prices, fundPrices)),
    [investTxs, prices, fundPrices],
  )
  const investValue  = portfolio.value

  // Net Varlık borçtan arındırılmıştır (dashboard kartıyla aynı değer) —
  // seri de gün gün o günün yükümlülüğünü düşer, yoksa son nokta başlıkla
  // uyuşmazdı. Ham dizi: kapanmış borçlar geçmişte hâlâ açıktı.
  const debts       = useDebtStore(useShallow(s => s.debts))
  const debtBurden  = calcDebtBurden(debts)
  /* Kredi kartının vadesi gelmemiş taksitleri de borç sayılır (kullanıcı
     talebi, 15 Ara 2026 — başlık dashboard kartıyla, kenar çubuğuyla ve
     Hesaplar sayfasıyla aynı değeri yazsın diye). Seri de gün gün O GÜNÜN
     taksit yükünü düşer; bkz. buildPendingInstallmentSeries. */
  // DİKKAT: taksit yükü GELECEK tarihli satırlardan okunur — `transactions`
  // posted'a süzülmüş olduğu için ham `allTransactions` verilir.
  const currentNW   = calcNetWorth(withPendingInstallments(accounts, allTransactions), prices)
    + investValue - debtBurden

  // ── Geçmiş fiyat serileri ─────────────────────────────────────────
  // Yatırımlar gün gün GÜNÜN fiyatıyla değerlenmeli; bugünkü fiyatla değerleme
  // tüm kazancı alım gününe yığıp (dik sıçrama) sonrasını düz bırakıyordu.
  // İlk yatırım işleminden bugüne günlük seri /api/prices/history'den çekilir.
  const investEarliest = useMemo(() => {
    let min: string | null = null
    for (const tx of investTxs) {
      const key = tx.date.slice(0, 10)
      if (!min || key < min) min = key
    }
    return min
  }, [investTxs])

  const seriesKeys = useMemo(
    () => [...new Set(investTxs.map(tx => seriesKeyOf(tx.asset)))].sort(),
    [investTxs],
  )
  // Effect bağımlılığı DEĞER olarak string: investTxs referansı her store
  // güncellemesinde (Dexie load → bulut senkron pull) değişir; dizi referansına
  // bağlanmak içerik aynıyken bile yarıdaki fetch'i iptal edip baştan başlatıyordu.
  const seriesKeysStr = seriesKeys.join(',')

  // null = henüz hazır değil (ne önbellek ne fetch) → grafik yükleniyor gösterir.
  // Yanlış (canlı-fiyat sabitli) şekli önce çizip sonra düzeltmek kafa karıştırıyordu.
  const [histories, setHistories] = useState<Record<string, PricePoint[]> | null>(null)

  useEffect(() => {
    if (!investEarliest || !seriesKeysStr) return
    const keys = seriesKeysStr.split(',')
    const ctrl = new AbortController()

    // 1) Önbellekten anında doldur — sonraki açılışlar doğru şekliyle başlar.
    // Microtask: effect gövdesinde senkron setState cascading render uyarısı
    // veriyor; davranışça fark yok (fetch saniyeler, bu milisaniyeler sonra).
    Promise.resolve().then(() => {
      if (ctrl.signal.aborted) return
      const cache = readHistCache()
      const hit: Record<string, PricePoint[]> = {}
      for (const key of keys) {
        const entry = cache[key]
        // Önbellek yalnızca istenen aralığın tamamını kapsıyorsa geçerli
        // (daha eski tarihli bir işlem eklendiyse yeniden çekilmeli)
        if (entry && entry.from <= investEarliest && entry.points.length) hit[key] = entry.points
      }
      // Taze fetch sonuçları önbelleğin üzerine yazsın diye mevcut state öncelikli
      if (Object.keys(hit).length) setHistories(h => ({ ...hit, ...(h ?? {}) }))
    })

    // 2) Taze veriyi çek — seri başına BAĞIMSIZ: her seri gelir gelmez grafiğe
    // ve önbelleğe işlenir. Promise.all hepsini en yavaş kaynağa (TEFAS API
    // saniyelerce sürebiliyor) kilitliyordu; altın/döviz artık onu beklemez.
    let pending = keys.length
    for (const key of keys) {
      ;(async () => {
        // İlk ':' grup ayırıcı — hisse/kripto kodunun kendisi de ':' içerir (MARKET:BIST:THYAO)
        const sep   = key.indexOf(':')
        const group = sep < 0 ? key : key.slice(0, sep)
        const code  = sep < 0 ? '' : key.slice(sep + 1)
        const params = new URLSearchParams({ asset: group, from: investEarliest })
        if (code) params.set('code', code)
        try {
          const res = await fetchPriceHistory(`/api/prices/history?${params}`, { signal: ctrl.signal })
          if (!res.ok) return
          const data: PricePoint[] = await res.json()
          if (ctrl.signal.aborted || !Array.isArray(data) || !data.length) return
          setHistories(h => ({ ...(h ?? {}), [key]: data }))
          try {
            const cache = readHistCache()
            cache[key] = { from: investEarliest, points: data }
            localStorage.setItem(HIST_CACHE_KEY, JSON.stringify(cache))
          } catch { /* quota/serialize hatası önbelleksiz devam */ }
        } catch { /* alınamayan seri map'e girmez → canlı fiyat sabitine düşer */ }
        finally {
          // Tüm seriler sonuçlandıysa (hepsi başarısız olsa bile) null→{}
          // geçişiyle yükleniyor durumu kapanır
          if (!ctrl.signal.aborted && --pending === 0) setHistories(h => h ?? {})
        }
      })()
    }
    return () => ctrl.abort()
  }, [investEarliest, seriesKeysStr])

  // Yatırım var ama seriler henüz hazır değil → grafik çizme, yükleniyor göster
  const histLoading = seriesKeys.length > 0 && histories === null

  // Günlük tam geçmiş — bugünden ilk işleme GÜN GÜN geriye yürür. Aylık/haftalık
  // kova yok; aralıklar bu diziden kesit alır. Tooltip delta'sı böylece her
  // aralıkta gerçek gün-gün değişimdir.
  //
  // Seri iki bileşenden kurulur:
  //  1. Nakit: bugünkü hesap bakiyelerinden calcNetWorthDelta ile gün gün geriye
  //     (yatırım alım/satımlarının bağlı gider/gelir kayıtları zaten burada).
  //  2. Yatırım: gün sonu kümülatif miktar × o GÜNÜN fiyatı (geçmiş seri).
  //     Geçmiş seri yoksa canlı fiyat sabitine düşülür (eski davranış).
  const dailyData = useMemo<DayPoint[]>(() => {
    // Tek geçişte gün bazında kovalama — gün başına tüm defteri filtrelemek yerine
    const txByDay = new Map<string, Transaction[]>()
    let earliest: string | null = null

    for (const tx of transactions) {
      const key = tx.date.slice(0, 10)
      const bucket = txByDay.get(key)
      if (bucket) bucket.push(tx); else txByDay.set(key, [tx])
      if (!earliest || key < earliest) earliest = key
    }

    const todayStr = localDateStr(new Date())

    // Gün bazında miktar değişimi (alış +, satış −); gelecek tarihli işlemler hariç
    const qtyDeltaByDay  = new Map<string, Map<InvestmentAsset, number>>()
    const investTxByDay  = new Map<string, InvestmentTransaction[]>()
    for (const tx of investTxs) {
      const key = tx.date.slice(0, 10)
      if (key > todayStr) continue
      let m = qtyDeltaByDay.get(key)
      if (!m) { m = new Map(); qtyDeltaByDay.set(key, m) }
      m.set(tx.asset, (m.get(tx.asset) ?? 0) + (tx.type === 'buy' ? tx.quantity : -tx.quantity))
      const bucket = investTxByDay.get(key)
      if (bucket) bucket.push(tx); else investTxByDay.set(key, [tx])
      if (!earliest || key < earliest) earliest = key
    }
    if (!earliest) return []

    const days: string[] = []
    const cur = parseLocalDate(earliest)
    while (localDateStr(cur) <= todayStr) {
      days.push(localDateStr(cur))
      cur.setDate(cur.getDate() + 1)
    }

    // Varlık başına fiyat çözümü (ileri/geri doldurma, gram çarpanı, canlı
    // fiyata oran ankrajı) ortak modülde: kenar çubuğundaki "geçen aya göre"
    // karşılaştırması da aynı kuralı kullanıyor (bkz. lib/utils/price-history).
    const unpriced = new Set(portfolio.unpriced)
    const assets = [...new Set(investTxs.map(tx => tx.asset))].filter(a => !unpriced.has(a))
    const priceAt = makePriceAt({
      goldGrams: GOLD_GRAMS,
      liveOf: asset => getAssetPrice(asset, prices, fundPrices),
      histories: histories ?? {},
    })
    const priceOf = (asset: InvestmentAsset, i: number): number => priceAt(asset, days[i])

    // Günlük yatırım değeri: ileri yönde kümülatif miktar × günün fiyatı.
    // Aynı turda varlık başına FİYAT HAREKETİ de toplanır: o gün elde TUTULAN
    // miktar (deltalar uygulanmadan önceki) × fiyat farkı. Portföy giriş/çıkışı
    // zaten ayrı kalem olarak günün fiyatıyla yazıldığı için günün değer
    // değişiminin geri kalanı tam olarak budur (bkz. market-moves.ts).
    const investVal = new Array<number>(days.length).fill(0)
    const priceMoves: AssetMove[][] = Array.from({ length: days.length }, () => [])
    if (assets.length) {
      const qty = new Map<InvestmentAsset, number>()
      for (let i = 0; i < days.length; i++) {
        if (i > 0) {
          for (const asset of assets) {
            const held = qty.get(asset)
            if (!held) continue
            const move = held * (priceOf(asset, i) - priceOf(asset, i - 1))
            if (move !== 0) priceMoves[i].push({ asset, amount: move })
          }
        }
        const deltas = qtyDeltaByDay.get(days[i])
        // computeHoldings ile aynı kural: aşırı satış miktarı negatife düşürmez
        if (deltas) for (const [a, dq] of deltas) qty.set(a, Math.max(0, (qty.get(a) ?? 0) + dq))
        let v = 0
        for (const asset of assets) {
          const q = qty.get(asset)
          if (q) v += q * priceOf(asset, i)
        }
        investVal[i] = v
      }
    }

    // Yükümlülük serisi: bugünkü kalan borçtan gün gün geriye (o günden sonra
    // yapılan ödemeler geri eklenir; borç doğmadan — paranın hesaba girdiği
    // günden (debtBirthDate) — önce sayılmaz).
    // Borç ödemesi hem nakdi hem yükümlülüğü aynı tutarda düşürdüğü için net
    // varlık o gün DEĞİŞMEZ — grafikte sahte düşüş oluşmaz.
    const burden = buildDebtBurdenSeries(debts, transactions, days)

    // Taksit yükü serisi: bugünkü vadesi gelmemiş taksitlerden gün gün geriye
    // (o günden sonra vadesi gelen taksitler o gün hâlâ borçtu). Taksit vadesi
    // geldiği gün bakiye ve bu seri aynı tutarda azaldığı için net varlık
    // DEĞİŞMEZ — grafikte sahte düşüş oluşmaz.
    const pending = buildPendingInstallmentSeries(accounts, allTransactions, days)

    // Nakit serisi: bugünkü hesap bakiyelerinden gün gün geriye
    const points: DayPoint[] = new Array(days.length)
    let cash = calcNetWorth(accounts, prices)

    for (let i = days.length - 1; i >= 0; i--) {
      const key = days[i]

      // Günün deltasını açıklayan kalemler: nakit işlemler (calcNetWorthDelta ile
      // aynı kural — TRY-normalize gelir +, gider −, hesaplar arası transfer
      // etkisiz, hedefsiz transfer = borç ödemesi −, mutabakat dahil) + portföy
      // giriş/çıkışları (günün fiyatıyla değerlenmiş) + yükümlülük değişimi.
      const items: NWTxItem[] = []
      for (const t of txByDay.get(key) ?? []) {
        const amount = netWorthDelta(t)
        if (amount !== 0) items.push({
          label: t.description || (t.type === 'income' ? 'Gelir' : t.type === 'expense' ? 'Gider' : 'Borç ödemesi'),
          amount,
          group: 'tx',
        })
      }
      // Borç ödemesi nakdi ve yükümlülüğü aynı tutarda düşürür; borç girişi ikisini
      // birlikte artırır. Yükümlülük tarafı da kalem olarak yazılmazsa o günün
      // farkı "piyasa/kur hareketi" diye açıklanırdı.
      if (i > 0) {
        const burdenMove = Math.round((burden[i - 1] - burden[i]) * 100) / 100
        if (burdenMove !== 0) items.push({ label: burdenMove > 0 ? 'Borç kalanı azaldı' : 'Borç kalanı arttı', amount: burdenMove, group: 'tx' })
        // Taksit yükü tarafı da kalem olarak yazılmazsa, vadesi gelen taksitin
        // bakiye bacağı tek başına görünür ve gün "sahte gider" gibi okunurdu.
        const pendingMove = Math.round((pending[i - 1] - pending[i]) * 100) / 100
        if (pendingMove !== 0) items.push({ label: pendingMove > 0 ? 'Taksit yükü azaldı' : 'Taksit yükü arttı', amount: pendingMove, group: 'tx' })
      }
      if (assets.length) {
        for (const itx of investTxByDay.get(key) ?? []) {
          if (unpriced.has(itx.asset)) continue
          const value = itx.quantity * priceOf(itx.asset, i)
          // Tutar işlemin kendi bedeli DEĞİL, grafiğin o günkü fiyat serisinden
          // değeri. Fiyat serisi gerçeği yansıtmadığında (ör. batan fon, TEFAS
          // fiyatı eski kalır) satış bedelinden çok farklı olabilir; etiket
          // bunu "satış bedeli" diye sunmamalı.
          if (value !== 0) items.push({
            label:  itx.type === 'buy'
              ? `Portföye giriş: ${fmtQty(itx.quantity)} ${assetLabel(itx.asset)} (piyasa değeri)`
              : `Portföyden çıkış: ${fmtQty(itx.quantity)} ${assetLabel(itx.asset)} (piyasa değeri)`,
            amount: itx.type === 'buy' ? value : -value,
            group: 'invest',
          })
        }
      }

      // Günün noktası = gün SONU bakiyesi; sonra günün neti çıkarılıp önceki güne geçilir
      points[i] = { date: key, netWorth: Math.round((cash + investVal[i] - burden[i] - pending[i]) * 100) / 100, delta: 0, items }

      // Ham net (mutabakat ve borç ödemesi DAHİL) — ikisi de ham bakiyeyi gerçekten oynattı
      cash -= calcNetWorthDelta(txByDay.get(key) ?? [])
    }

    for (let i = 1; i < points.length; i++) {
      points[i].delta = Math.round((points[i].netWorth - points[i - 1].netWorth) * 100) / 100
    }

    // Kalemler kırpılmaz: günün tamamı listelenir (tooltip bloklara ayrılıyor,
    // "+n işlem daha" satırı neyin gizlendiğini söylemiyordu). Her blok kendi
    // içinde büyükten küçüğe sıralanır.
    for (let i = 0; i < points.length; i++) {
      const p = points[i]
      p.items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      if (i > 0) {
        // Açıklanamayan kalanın NEREDEN geldiği: altın, fon, dolar… Satırlar
        // varlık bazında hesaplanıp türüne göre gruplanır; artan (hesaplanan
        // hareketlerle kapanmayan) kuruşlar tek satırda kalır.
        const moveItems = summarizeMarketMoves(priceMoves[i], assetLabel).map(m => ({ ...m, group: 'market' as const }))
        p.items.push(...moveItems)
        const explained = p.items.reduce((s, it) => s + it.amount, 0)
        const residual  = Math.round((p.delta - explained) * 100) / 100
        // 5 kuruş eşiği: gün-sonu yuvarlama gürültüsü sahte satır üretmesin
        if (Math.abs(residual) >= 0.05) {
          p.items.push({ label: moveItems.length ? 'Diğer piyasa/kur hareketi' : 'Piyasa/kur hareketi', amount: residual, group: 'market' })
        }
      }
    }

    // Baştaki düz kısmı kırp: net varlığı hiç oynatmayan erken günler (kendi
    // hesapları arası transferler, yatırım alımları vb.) grafiği boş bir yatay
    // çizgiyle başlatır. İlk gerçek harekete kadar olan günleri at; son düz gün,
    // ilk yükselişin çıkış noktası olarak korunur.
    let start = 0
    while (start < points.length - 1 && points[start + 1].delta === 0) start++
    return start > 0 && points.length - start >= 2 ? points.slice(start) : points
  }, [transactions, allTransactions, accounts, investTxs, prices, fundPrices, histories, debts, portfolio])

  const { data, trendLabel } = useMemo(() => {
    if (customRange) {
      const window = dailyData.filter(p => p.date >= customRange.from && p.date <= customRange.to)
      const data = buildChartPoints(window.map(p => ({ date: p.date, value: p.netWorth, delta: p.delta, items: p.items })), true)
      return { data, trendLabel: `${customLabel(customRange.from, customRange.to)} arasında` }
    }
    const windowDays = RANGE_DAYS[range]
    const window = windowDays ? dailyData.slice(-windowDays) : dailyData

    const data = buildChartPoints(window.map(p => ({ date: p.date, value: p.netWorth, delta: p.delta, items: p.items })), true)

    return { data, trendLabel: TREND_LABEL[range] }
  }, [dailyData, range, customRange])

  // Özel aralık geçmişte bitebilir: değişim aralığın SON günüyle ölçülür,
  // başlıktaki tutar da o günün net varlığıdır.
  const last    = customRange ? data[data.length - 1] : undefined
  const endNW   = last?.netWorth ?? currentNW
  const first   = data[0]?.netWorth ?? endNW
  const trend   = endNW - first
  const pct     = first !== 0 ? (trend / Math.abs(first)) * 100 : 0
  const up      = trend >= 0
  // Gerçek (enflasyondan arındırılmış) değişim: başlangıç değeri bugünün parasına
  // çevrilir; bugünkü değer zaten bugünün parası (kullanıcı seçimi A, Ara 2026)
  const firstReal = data[0]?.real
  const endReal   = last ? (last.real ?? last.netWorth) : currentNW
  const realPct   = firstReal !== undefined && firstReal !== 0 ? ((endReal - firstReal) / Math.abs(firstReal)) * 100 : null
  const hasReal   = data.some(d => d.real !== undefined)
  // Seriler yüklenirken trend sayıları da yanlış (canlı-fiyat sabitli) seriden
  // gelir — grafiğiyle birlikte gizlenir
  const hasData = data.length >= 2 && !histLoading

  // Kartta overflow-hidden YOK: grafiğin tooltip'i kartın sınırını aşabilmeli —
  // uzun kalem listesi kartın altından taşıyor ve kesiliyordu.
  return (
    <Card className="min-w-0 overflow-visible">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2 mb-2">
          <p className="text-xs font-medium text-muted-foreground">Net Varlık</p>
          {customRange ? (
            <span className="px-2 py-0.5 rounded text-xs font-medium bg-primary text-primary-foreground" data-testid="nw-custom-range">
              {customLabel(customRange.from, customRange.to)}
            </span>
          ) : (
          <div className="flex gap-1">
            {RANGES.map(r => (
              <button
                key={r.key}
                onClick={() => setRange(r.key)}
                className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
                  range === r.key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          )}
        </div>

        {/* Sağdaki değişim bloğu (3 satır) veri gelince belirir; yeri baştan
            ayrılır ki kart o anda büyümesin. */}
        <div className="flex min-h-[72px] items-end justify-between gap-2">
          <p className="text-2xl font-semibold tabular-nums leading-none">
            {formatCurrency(endNW)}
          </p>
          {hasData && trend !== 0 && (
            <div className={`text-right shrink-0 animate-in fade-in-0 duration-300 ${up ? 'text-green-500' : 'text-destructive'}`}>
              <p className="text-sm font-semibold tabular-nums">
                {up ? '+' : ''}{formatCompact(trend)}
              </p>
              <p className="text-xs opacity-75">
                {pct >= 0 ? '+' : '−'}%{formatPercentNumber(Math.abs(pct), 1)}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">{trendLabel}</p>
              {realPct !== null && (
                <p className="text-xs text-muted-foreground" data-testid="nw-real-change">
                  enflasyondan arındırılmış{' '}
                  <span className={`font-medium tabular-nums ${realPct >= 0 ? 'text-green-500' : 'text-destructive'}`}>
                    {realPct >= 0 ? '+' : '−'}%{formatPercentNumber(Math.abs(realPct), 1)}
                  </span>
                </p>
              )}
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {histLoading || !chartsReady ? (
          <ChartSkeleton variant="area" height={240} />
        ) : (
          <>
            <Chart data={data} />
            {hasData && hasReal && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 pb-4 text-xs text-muted-foreground" data-testid="nw-legend">
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-primary" />Net varlık</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted-foreground/60" />Bugünün parasıyla</span>
                <span>TÜFE {tufeLastLabel()}&apos;a kadar</span>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
