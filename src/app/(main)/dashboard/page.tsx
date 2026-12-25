'use client'

import { dueRecurring, useSettledRecurring } from '@/store/recurring-settled'
import { amountAt } from '@/lib/utils/recurring-amount'
import { TagBadges } from '@/components/transactions/TagBadges'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import {
  useTransactionStore, useAccountStore, useUIStore,
  useInvestmentStore, useBudgetStore, useCategoryStore,
  useDebtStore, usePeopleStore, useSettingsStore,
} from '@/store'
import { format, parseISO, startOfMonth, subDays, differenceInDays } from 'date-fns'
import { calcNetWorth, calcTotalAssets, calcPeriodFlow, calcDebtBurden, calcDebtBurdenAsOf, calcPendingInstallmentsAsOf, withPendingInstallments, computeTransactionEffect, isPosted, isRealizedInvestmentPnlTx, resolveBudgetCategories } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { computeHoldings, getAssetPrice, GOLD_GRAMS, valuePortfolio, assetLabel } from '@/store/investment.store'
import { unvaluedCurrencies, valuationGapLabel } from '@/lib/utils/valuation'
import { fxPricesAt, historiesFromCache, makePriceAt } from '@/lib/utils/price-history'
import { useFxHistories } from '@/lib/hooks/useFxHistories'
import { useToday } from '@/lib/hooks/useToday'
import { addMoney, sumBy } from '@/lib/utils/money'
import { clipToElapsed } from '@/lib/utils/period-compare'
import { tefasCodesIn } from '@/lib/tefas'
import { calcFundPeriodGain, calcFundRealizedGain, fundIncomeGain, type FundPricePoint } from '@/lib/utils/fund-period-gain'
import { formatCurrency, formatCompact } from '@/lib/utils/currency'
import { getPeriodRangeAt, formatPeriodLabel, formatDateShort, formatDate, daysUntil, isOverdue, today } from '@/lib/utils/date'
import { approveRecurring } from '@/lib/utils/recurring-actions'
import dynamic from 'next/dynamic'
import { useCountUp } from '@/lib/hooks/useCountUp'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { Header } from '@/components/layout/Header'
import { PeriodTabs } from '@/components/ui/PeriodTabs'
import { SmoothHeight } from '@/components/ui/SmoothHeight'
import { ChartSkeleton } from '@/components/ui/ChartSkeleton'
import { FundGainToggle } from '@/components/dashboard/FundGainToggle'
import { MonthRecap } from '@/components/dashboard/MonthRecap'
import { HealthCard } from '@/components/dashboard/HealthCard'
import { MobileDashboard } from '@/components/dashboard/MobileDashboard'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import type { PeriodType } from '@/types'
import { everyMinute } from '@/lib/price-snapshot'
import { recentTransactions } from '@/lib/utils/recent'
import { RecentFutureToggle } from '@/components/dashboard/RecentFutureToggle'
import { fetchPriceHistory } from '@/lib/price-history-cache'

/* Grafik kartı kodu gelene kadar: gerçek kartın iskeleti (aynı başlık düzeni,
   aynı grafik yüksekliği), böylece kart yerine geçerken boyu değişmez. */
function CashflowPlaceholder() {
  return (
    <Card className="overflow-hidden gap-0 py-0">
      <CardHeader className="flex-row items-center justify-between px-5 py-4 border-b border-border/50">
        <span className="text-sm font-semibold text-foreground/90">Nakit Akışı</span>
        <span className="h-7" />
      </CardHeader>
      <CardContent className="p-0">
        <ChartSkeleton variant="bars" height={244} />
        <div className="px-5 pb-4 h-9" />
      </CardContent>
    </Card>
  )
}
function NetWorthPlaceholder() {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <p className="mb-2 h-6 text-xs font-medium text-muted-foreground">Net Varlık</p>
        <div className="flex min-h-[54px] items-end"><div className="h-6 w-36 rounded-md bg-muted" /></div>
      </CardHeader>
      <CardContent className="p-0"><ChartSkeleton variant="area" height={240} /></CardContent>
    </Card>
  )
}
const CashflowChart = dynamic(
  () => import('@/components/dashboard/CashflowChart').then(m => ({ default: m.CashflowChart })),
  { ssr: false, loading: () => <CashflowPlaceholder /> },
)
const NetWorthChart = dynamic(
  () => import('@/components/dashboard/NetWorthChart').then(m => ({ default: m.NetWorthChart })),
  { ssr: false, loading: () => <NetWorthPlaceholder /> },
)

/* Liste kartları veri gelene kadar gerçek satırla aynı boyda iskelet satırlar
   gösterir (kenar ışını grafik iskeletleriyle aynı dil). */
function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="Yükleniyor">
      <span className="skel-beam" aria-hidden><span /></span>
      <ul className="skel-breathe divide-y divide-border" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-6 py-3">
            <span className="size-7 shrink-0 rounded-md bg-muted" />
            <div className="flex h-9 flex-1 flex-col justify-center gap-2">
              <div className="h-3 rounded bg-muted" style={{ width: `${40 + ((i * 37) % 35)}%` }} />
              <div className="h-2.5 w-1/4 rounded bg-muted" />
            </div>
            <div className="h-3 w-16 shrink-0 rounded bg-muted" />
          </li>
        ))}
      </ul>
    </div>
  )
}

const PERIOD_LABEL: Record<PeriodType, string> = {
  daily: 'Bugün', weekly: 'Bu Hafta', monthly: 'Bu Ay',
  yearly: 'Bu Yıl', all: 'Tüm Zamanlar',
}

// Gelir kartındaki fon getirisi satırının dönem sıfatı ('Tüm Zamanlar'da
// yalnız gerçekleşmemiş K/Z — satış kârları zaten gelir işlemi olarak sayılır)
const FUND_GAIN_LABEL: Record<PeriodType, string> = {
  daily: 'günlük', weekly: 'bu haftaki', monthly: 'bu ayki',
  yearly: 'bu yılki', all: 'toplam',
}

const ACCOUNT_TYPE: Record<string, string> = {
  cash: 'Nakit', checking: 'Vadesiz', savings: 'Vadeli',
  credit_card: 'Kredi Kartı', investment: 'Yatırım', loan: 'Kredi',
}

/* Telefon ve masaüstü ana sayfası ayrı bileşenler: telefonda masaüstünün
   dönem akışı, önceki dönem net varlığı (tüm işlemler × hesaplar), son
   eklenenler sıralaması ve TEFAS geçmiş istekleri hiç çalışmaz. Sunucu
   render'ında genişlik bilinmediği için masaüstü ağacı CSS ile de gizlenir. */
export default function DashboardPage() {
  return useIsMobile() ? <MobileHome /> : <DesktopDashboard />
}

/* Telefon: yalnız MobileDashboard'ın istediği üç değer hesaplanır. */
function MobileHome() {
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const prices       = useInvestmentStore(s => s.prices)
  const fundPrices   = useInvestmentStore(s => s.fundPrices)
  const investTxs    = useInvestmentStore(s => s.transactions)
  const fetchPrices  = useInvestmentStore(s => s.fetchPrices)
  const allDebts     = useDebtStore(s => s.debts)
  const includeFundGain = useSettingsStore(s => s.includeFundGain)
  useEffect(() => {
    fetchPrices()
    return everyMinute(fetchPrices)
  }, [fetchPrices])
  // Fiyatı hiç bilinmeyen varlık / kuru bilinmeyen hesap toplama katılmaz ve
  // kartta belirtilir (masaüstü Net Varlık kartıyla aynı kural)
  const portfolio = useMemo(
    () => valuePortfolio(computeHoldings(investTxs, prices, fundPrices)),
    [investTxs, prices, fundPrices],
  )
  const investValue = portfolio.value
  const valuationNote = valuationGapLabel(portfolio.unpriced.map(assetLabel), unvaluedCurrencies(accounts, prices))
  const reportTxs = useMemo(() => collapseInstallments(transactions), [transactions])
  const flowTxs = useMemo(
    () => includeFundGain ? reportTxs : reportTxs.filter(t => !isRealizedInvestmentPnlTx(t)),
    [reportTxs, includeFundGain],
  )
  // Net Varlık her yerde "her şey dahil": kredi kartının vadesi gelmemiş
  // taksitleri de borç sayılır (bkz. withPendingInstallments).
  const netWorth = useMemo(
    () => calcNetWorth(withPendingInstallments(accounts, transactions), prices) + investValue - calcDebtBurden(allDebts),
    [accounts, transactions, prices, investValue, allDebts],
  )
  return (
    <>
      <MonthRecap />
      <MobileDashboard netWorth={netWorth} valuationNote={valuationNote} flowTxs={flowTxs} reportTxs={reportTxs} />
    </>
  )
}

function DesktopDashboard() {
  const openModal      = useUIStore(s => s.openModal)
  const periodType     = useUIStore(s => s.periodType)
  const selectedPeriod = useUIStore(s => s.selectedPeriod)

  const transactions = useTransactionStore(s => s.transactions)
  const txReady      = useTransactionStore(s => s.ready)
  const accountsReady = useAccountStore(s => s.ready)
  const statsReady = txReady && accountsReady
  const allAccounts  = useAccountStore(s => s.accounts)
  const accounts     = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const categories   = useCategoryStore(s => s.categories)
  const people       = usePeopleStore(s => s.people)
  const prices       = useInvestmentStore(s => s.prices)
  const fundPrices   = useInvestmentStore(s => s.fundPrices)
  const investTxs    = useInvestmentStore(s => s.transactions)
  const fetchPrices  = useInvestmentStore(s => s.fetchPrices)

  // Yatırımlar sayfasındaki polling'in aynısı: açılıştaki tek fetch sessizce
  // başarısız olursa fon/FX fiyatları dashboard'da da kendini toparlasın
  useEffect(() => {
    fetchPrices()
    // Dakika başında: iOS ile aynı anda yenilensin (ortak fiyat kaydı)
    return everyMinute(fetchPrices)
  }, [fetchPrices])
  // Fiyatı HİÇ bilinmeyen varlık 0 sayılmaz: toplamdan ve önceki dönem
  // kıyasından çıkar, kartta belirtilir (bkz. valuePortfolio)
  const portfolio    = useMemo(
    () => valuePortfolio(computeHoldings(investTxs, prices, fundPrices)),
    [investTxs, prices, fundPrices],
  )
  const investValue  = portfolio.value
  const valuationNote = valuationGapLabel(portfolio.unpriced.map(assetLabel), unvaluedCurrencies(accounts, prices))
  const getBudgets   = useBudgetStore(s => s.getMonthBudgets)
  const getActive    = useDebtStore(s => s.getActive)
  // Ham dizi: geçmiş yükümlülük yürüyüşü kapanmış borçları da görmek zorunda
  // (dün hâlâ ödenmemişlerdi) — getActive() onları filtreliyor.
  const allDebts     = useDebtStore(s => s.debts)
  const settledRec   = useSettledRecurring()

  // Özel (custom) tarih aralığı — sayfa-yerel; global periodType'a dokunmaz.
  // Raporlar sayfasındaki 'custom' preset ile aynı mantık: girilmemiş uçlar için
  // varsayılan ay başı → bugün. Aktifken PeriodTabs sekmeleri highlight'ı kaybeder.
  const [customActive, setCustomActive] = useState(false)
  const [customFrom,   setCustomFrom]   = useState('')
  const [customTo,     setCustomTo]     = useState('')

  // Dönem gezintisi (hesap detayındaki ile aynı): 0 = içinde bulunulan dönem,
  // −1 = önceki ay/hafta/yıl. Offset ait olduğu dönem türüyle birlikte tutulur;
  // tür değişince türev olarak 0'a döner (efektle sıfırlamaya gerek kalmadan) —
  // Aylık'ta Mart'a gidip Yıllık'a geçmek 2021'de bırakmasın.
  const [navState, setNavState] = useState<{ type: PeriodType; offset: number }>({ type: periodType, offset: 0 })
  const periodOffset = navState.type === periodType ? navState.offset : 0
  const setPeriodOffset = (offset: number) => setNavState({ type: periodType, offset })

  // Gün değişince (açık kalan PWA'da gece yarısı / ay dönümü) dönem yenilensin.
  const todayStr = useToday()
  const { from, to } = useMemo(() => {
    if (customActive) {
      return {
        from: customFrom || format(startOfMonth(new Date()), 'yyyy-MM-dd'),
        to:   customTo   || todayStr,
      }
    }
    return getPeriodRangeAt(periodType, periodOffset)
    // todayStr: getPeriodRangeAt "şimdi"den hesaplar; gün değişince yeniden hesaplansın
  }, [customActive, customFrom, customTo, periodType, periodOffset, todayStr])

  // Net varlık grafiği özel aralıkta yalnız o aralığı gösterir; nesne her
  // render'da yeniden kurulmasın (grafiğin useMemo'su boşa çalışmasın).
  const nwCustomRange = useMemo(() => customActive ? { from, to } : null, [customActive, from, to])

  // Gezinti/özel aralık yokken (offset 0) canlı dönem — fon getirisinde 'Bugün'
  // kısayolu yalnız burada geçerli, geçmiş günler tarihsel seriden hesaplanır.
  const isCurrentPeriod = !customActive && periodOffset === 0

  // Seçili dönemin TEFAS fon getirisi. Dönem başı kapanışı için fon başına
  // günlük seri bir kez çekilir (kod+dönem anahtarıyla; tarihi veri değişmez).
  // 'Bugün' son iki kapanış farkını, 'Tüm Zamanlar' gerçekleşmemiş K/Z'yi
  // kullandığından ikisi de seri gerektirmez.
  const fundCodes = useMemo(() => tefasCodesIn(investTxs.map(t => t.asset)), [investTxs])
  const [fundHistory, setFundHistory] = useState<Record<string, FundPricePoint[]>>({})
  const histRequested = useRef(new Set<string>())
  useEffect(() => {
    // Özel aralık her zaman sınırlı bir dönemdir → 'daily'/'all' atlamasına takılmaz.
    // Geçmiş bir gün (offset ≠ 0) de seri ister: 'Bugün' kısayolu son iki kapanışı
    // kullandığından yalnız içinde bulunulan gün için geçerlidir.
    if (!customActive && ((periodType === 'daily' && periodOffset === 0) || periodType === 'all')) return
    // Baz fiyat dönem içindeki ilk kapanış; seri yine de 10 gün geriden istenir
    // (fazla noktalar yok sayılır — anahtar `kod:from` olduğundan cache bozulmaz)
    const histFrom = new Date(new Date(from + 'T00:00:00Z').getTime() - 10 * 86_400_000)
      .toISOString().slice(0, 10)
    for (const code of fundCodes) {
      const key = `${code}:${from}`
      if (histRequested.current.has(key)) continue
      histRequested.current.add(key)
      fetchPriceHistory(`/api/prices/history?asset=TEFAS&code=${code}&from=${histFrom}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then((pts: FundPricePoint[] | null) => {
          if (Array.isArray(pts) && pts.length) setFundHistory(h => ({ ...h, [key]: pts }))
          else histRequested.current.delete(key)
        })
        .catch(() => histRequested.current.delete(key))
    }
  }, [fundCodes, from, periodType, customActive, periodOffset])

  // Seçili dönemin işaretli fon getirisi (checkbox açıkken Gelir/Net'e eklenir).
  const fundPeriodNet = useMemo(() => {
    const hist: Record<string, FundPricePoint[]> = {}
    for (const code of fundCodes) {
      const pts = fundHistory[`${code}:${from}`]
      if (pts) hist[code] = pts
    }
    return calcFundPeriodGain(investTxs, fundPrices, hist, from, to, isCurrentPeriod && periodType === 'daily')
  }, [fundCodes, fundHistory, investTxs, fundPrices, from, to, periodType, isCurrentPeriod])
  // "Fon getirileri dahil" (sağ üst checkbox): açıkken dönemin POZİTİF fon getirisi
  // Gelir/Net kartına eklenir, kapalıyken hariç tutulur — kullanıcı isteğine göre
  // fonlu/fonsuz geliri görebilsin. Negatif dönem getirisi gelire yansıtılmaz (gelir
  // nakdin altına inmesin); yalnız bilgi satırında gösterilir.
  const includeFundGain = useSettingsStore(s => s.includeFundGain)
  // Kırpma "dönem getirisi + dönemin satış kârı" toplamına uygulanır (denetim #5):
  // önceki ay eklenen kâğıt kazanç satışla gerçekleşince iki kez sayılmasın.
  const fundRealized = useMemo(() => calcFundRealizedGain(investTxs, from, to), [investTxs, from, to])
  const fundGain = includeFundGain ? fundIncomeGain(fundPeriodNet, fundRealized) : 0
  // Anahtar KAPALIYKEN gelir/net "fon-sız" olmalı: gerçekleşmemiş fon getirisi
  // (fundGain=0) YANINDA gerçekleşen "… Satış Kârı/Zararı" satırları da akıştan
  // düşülür. Açıkken mevcut davranış (hepsi dahil) korunur.
  // collapseInstallments: taksitli alışverişler Raporlar/İstatistikler ile AYNI
  // "satın alma ayına toplu yaz" mantığıyla sayılır — aksi halde bu KPI kartları
  // ile Raporlar aynı ay için farklı gider/gelir gösteriyordu.
  const reportTxs = useMemo(() => collapseInstallments(transactions), [transactions])
  const flowTxs = useMemo(
    () => includeFundGain ? reportTxs : reportTxs.filter(t => !isRealizedInvestmentPnlTx(t)),
    [reportTxs, includeFundGain],
  )
  const { income, expense, net } = useMemo(
    () => calcPeriodFlow(flowTxs, from, to),
    [flowTxs, from, to],
  )
  // Net Varlık borçtan ARINDIRILMIŞTIR (varlıklar − kalan borç); Toplam Varlık
  // brüt varlığı göstermeye devam eder — ikisi arasındaki fark budur.
  const debtBurden  = calcDebtBurden(allDebts)
  // Kredi kartının vadesi gelmemiş taksitleri de borç sayılır — bkz.
  // withPendingInstallments (kullanıcı talebi, 15 Ara 2026). Toplam Varlık
  // etkilenmez: taksit kartın borcunu büyütür, varlığı değil.
  const wealthAccounts = useMemo(
    () => withPendingInstallments(accounts, transactions),
    [accounts, transactions],
  )
  const netWorth    = calcNetWorth(wealthAccounts, prices) + investValue - debtBurden
  const totalAssets = calcTotalAssets(accounts, prices) + investValue
  // Gezinilen dönemde "Bu Ay" yanıltıcı olur → gerçek dönem adı ("Temmuz 2026")
  const periodLabel = formatPeriodLabel(periodType, periodOffset)
  const prefix      = customActive ? 'Seçili Dönem' : isCurrentPeriod ? PERIOD_LABEL[periodType] : periodLabel
  const fundGainLabel = customActive ? 'seçili dönem' : isCurrentPeriod ? FUND_GAIN_LABEL[periodType] : periodLabel

  const totalOwed = sumBy(getActive().filter(d => d.direction === 'owe'), d => d.remainingAmount)

  const incomeTotal = addMoney(income, fundGain)
  // Net kartı Gelir kartıyla aynı tabanı kullanır: Gelir fon getirisini içerdiğinde
  // Net de içermeli, aksi halde ekranda Gelir − Gider ≠ Net görünür.
  const netTotal = addMoney(net, fundGain)

  // Veri hazır değilken hedef 0: sayaçlar iskeletin altında ara değerlere
  // (ör. bakiyeler hesaplanmadan açılış bakiyesine) doğru saymasın; hazır
  // olunca ilk açılıştaki gibi 0'dan gerçek değere sayılır.
  const z = (n: number) => (statsReady ? n : 0)
  const animExpense     = useCountUp(z(expense))
  const animIncome      = useCountUp(z(incomeTotal))
  const animNetWorth    = useCountUp(z(Math.abs(netWorth)))
  const animTotalAssets = useCountUp(z(totalAssets))
  const animNet         = useCountUp(z(Math.abs(netTotal)))
  const animTotalOwed   = useCountUp(totalOwed)

  // Previous period comparison
  // Özel aralıkta önceki dönem = hemen öncesindeki eşit uzunlukta pencere
  // (Raporlar'daki buildPeriodComparison ile aynı kural).
  const prevRange = useMemo(() => {
    if (customActive) {
      const f    = parseISO(from)
      const days = differenceInDays(parseISO(to), f) + 1
      return { from: format(subDays(f, days), 'yyyy-MM-dd'), to: format(subDays(f, 1), 'yyyy-MM-dd') }
    }
    // Gezinti sırasında karşılaştırma da kayar: Temmuz'a bakarken trend Haziran'a göre
    if (periodType === 'all') return null
    return getPeriodRangeAt(periodType, periodOffset - 1)
    // todayStr: "şimdi"ye göre hesaplanır, gün değişince yenilensin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customActive, from, to, periodType, periodOffset, todayStr])
  const prevFlow = useMemo(() => {
    if (!prevRange) return null
    // flowTxs: anahtar kapalıyken önceki dönem de fon-sız tabana oturur → trend
    // ('önceki dönemden') farkı aynı temele göre hesaplanır.
    // Süren dönem (1–10 Ara) önceki dönemin AYNI kesitiyle kıyaslanır (1–10 Kas);
    // tam Kasım'la kıyas her ay başında sahte "▼" gösteriyordu. Net varlık (stok)
    // kıyası aşağıda kırpılmamış prevRange'in sonuyla yapılır.
    const r = clipToElapsed({ from, to }, prevRange, todayStr)
    return calcPeriodFlow(flowTxs, r.from, r.to)
  }, [flowTxs, prevRange, from, to, todayStr])
  const fxHistories = useFxHistories(accounts.map(a => a.currency), prevRange?.from ?? null)
  const prevWorth = useMemo(() => {
    if (!prevRange) return null
    const prevTxs = transactions.filter(t => isPosted(t, prevRange.to))
    const prevAccounts = accounts.map(a => ({
      ...a,
      balance: a.initialBalance + computeTransactionEffect(a, prevTxs),
    }))
    const prevInvestTxs = investTxs.filter(t => t.date <= prevRange.to)
    // Önceki dönem, kenar çubuğundaki "geçen aya göre" ile AYNI kuralla
    // değerlenir: portföy ve yabancı paralı hesaplar o tarihteki fiyat/kurla
    // (seri yoksa canlı fiyat). Bugünkü fiyatla değerleme fiyat ve kur
    // hareketini kıyastan tamamen düşürüyordu.
    const priceAt = makePriceAt({
      goldGrams: GOLD_GRAMS,
      liveOf: asset => getAssetPrice(asset, prices, fundPrices),
      histories: { ...fxHistories, ...historiesFromCache() },
    })
    // Bugün fiyatı bilinmeyen varlık önceki tarafta da sayılmaz (sahte düşüş olmasın)
    const unpriced = new Set(portfolio.unpriced)
    const prevInvestValue = computeHoldings(prevInvestTxs, prices, fundPrices)
      .filter(h => !unpriced.has(h.asset))
      .reduce((s, h) => s + h.quantity * priceAt(h.asset, prevRange.to), 0)
    const prevPrices = prices && fxPricesAt(prices, priceAt, prevRange.to)
    // Önceki dönemin yükümlülüğü de O TARİHE göre: bugünden geriye yürünür,
    // yoksa trend oku borcu iki kez saymış olur. Yürüyüş o tarihten SONRAKİ
    // ödemeleri geri eklediği için bugüne kadarki TÜM işlenmiş satırları ister;
    // prevTxs verilince bu ayki ödeme görünmüyor, önceki net varlık ödeme kadar
    // şişiyor ve kart sahte bir "▼" gösteriyordu.
    const prevBurden = calcDebtBurdenAsOf(allDebts, transactions.filter(t => isPosted(t)), prevRange.to)
    // Taksit yükü de O TARİHE göre: bugün bakiyeye kaymış taksitler önceki
    // dönemin sonunda hâlâ gelecek taksitti (bkz. calcPendingInstallmentsAsOf).
    const prevPending = calcPendingInstallmentsAsOf(accounts, transactions, prevRange.to)
    return {
      netWorth: calcNetWorth(prevAccounts, prevPrices) + prevInvestValue - prevBurden - prevPending,
      totalAssets: calcTotalAssets(prevAccounts, prevPrices) + prevInvestValue,
    }
  }, [accounts, transactions, investTxs, prices, fundPrices, prevRange, allDebts, fxHistories, portfolio])

  // Son eklenenler: işlem tarihinden bağımsız, ekleme zamanına (createdAt) göre
  // Gelecek tarihli (planlı) işlemler kutu işaretlenmedikçe gizli (Telefonla aynı ayar)
  const recentShowFuture = useSettingsStore(s => s.recentShowFuture)
  const recent  = useMemo(
    () => recentTransactions(transactions, 8, recentShowFuture),
    [transactions, recentShowFuture],
  )
  // Bütçeler geç yüklenince de yeniden hesaplanır (store'daki liste bağımlılıkta)
  const budgetRows = useBudgetStore(s => s.budgets)
  const budgets = useMemo(
    () => { void budgetRows; return getBudgets(selectedPeriod, reportTxs).slice(0, 5) },
    [selectedPeriod, reportTxs, getBudgets, budgetRows],
  )
  // Vadesi yakın olan üstte; vadesiz borçlar listenin sonunda
  const activeDebts = getActive()
    .sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31'))
  const pending = dueRecurring(settledRec)

  const [generatingId, setGeneratingId] = useState<string | null>(null)

  async function handleGenerate(id: string) {
    const r = pending.find(x => x.id === id)
    if (!r || generatingId) return
    setGeneratingId(id)
    try {
      // Paylaşılan onay mantığı: catch-up (tüm kaçırılan dönemler) + deterministik
      // id'ler — recurring sayfası ve bildirim paneliyle birebir aynı davranış.
      await approveRecurring(r, today())
    } catch (err) {
      console.error('[dashboard:generate]', err)
    } finally {
      setGeneratingId(null)
    }
  }

  return (
    <div className="hidden lg:contents">
      <MonthRecap />
      <Header title="Ana Sayfa" action={{ label: 'İşlem Ekle', onClick: () => openModal('add-transaction') }} />
      <PeriodTabs
        rightSlot={<FundGainToggle />}
        // Özel aralık açıkken gezinti bir şeyi değiştirmez → gizlenir
        nav={customActive ? undefined : {
          offset:   periodOffset,
          label:    periodLabel,
          onChange: setPeriodOffset,
        }}
        custom={{
          active: customActive,
          from: customFrom,
          to: customTo,
          onActivate: () => { setCustomActive(true); setPeriodOffset(0) },
          // Her dönem sekmesi tıklamasında çalışır; "bugüne dön" demektir (aynı
          // sekmeye basmak da gezintiyi sıfırlasın — tür değişmediğinde türev
          // sıfırlama devreye girmez)
          onExit: () => { setCustomActive(false); setPeriodOffset(0) },
          onChange: ({ from: f, to: t }) => {
            if (f !== undefined) setCustomFrom(f)
            if (t !== undefined) setCustomTo(t)
          },
        }}
      />

      <div className="p-6 space-y-6">

        {/* ── Stat Cards ─────────────────────────────────────── */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          {((): { label: string; value: string; sub: string; ok: boolean; trendDiff: number | null; betterWhenHigher: boolean }[] => [
            {
              label: `${prefix} · Gider`,
              value: formatCompact(animExpense),
              sub: expense === 0 ? 'işlem yok' : `${formatCompact(incomeTotal)} gelir`,
              ok: false,
              trendDiff: prevFlow ? expense - prevFlow.expense : null,
              betterWhenHigher: false,
            },
            {
              label: `${prefix} · Gelir`,
              value: formatCompact(animIncome),
              // Fon getirisi satırı yalnız toggle açıkken; kapalıyken fon
              // hesaba katılmadığından ham gelir/gider bilgisi gösterilir.
              sub: !includeFundGain
                ? (income === 0 ? 'işlem yok' : `${formatCompact(expense)} gider`)
                : fundGain > 0.005 // yarım kuruş eşiği: float tozu "±₺0" satırı üretmesin
                  ? `${formatCompact(fundGain)} ${fundGainLabel} fon getirisi dahil`
                  : fundGain < -0.005
                  ? `−${formatCompact(Math.abs(fundGain))} ${fundGainLabel} fon değişimi dahil (satış kârına karşılık)`
                  : fundPeriodNet < -0.005
                    ? `−${formatCompact(Math.abs(fundPeriodNet))} ${fundGainLabel} fon değişimi (gelire eklenmedi)`
                    : income === 0 ? 'işlem yok' : `${formatCompact(expense)} gider`,
              ok: incomeTotal >= 0,
              // Trend aynı tabanda: önceki dönemin fon getirisi hesaplanmadığından
              // fundGain iki taraftan da hariç tutulur (yoksa fark fon getirisi kadar şişer).
              trendDiff: prevFlow ? income - prevFlow.income : null,
              betterWhenHigher: true,
            },
            {
              label: 'Net Varlık',
              value: (netWorth < 0 ? '−' : '') + formatCompact(animNetWorth),
              // Borç düşüldüğü GÖRÜNSÜN — sessizce küçülen bir sayı bırakmayız.
              sub: valuationNote
                ? `${valuationNote} · hariç`
                : debtBurden > 0
                  ? `${accounts.length} hesap · −${formatCompact(debtBurden)} borç`
                  : `${accounts.length} hesap`,
              ok: netWorth >= 0,
              trendDiff: prevWorth ? netWorth - prevWorth.netWorth : null,
              betterWhenHigher: true,
            },
            {
              label: 'Toplam Varlık',
              value: formatCompact(animTotalAssets),
              sub: valuationNote
                ? `${valuationNote} · hariç`
                : investValue > 0 ? `${formatCompact(investValue)} yatırım` : 'hesaplar + yatırımlar',
              ok: true,
              trendDiff: prevWorth ? totalAssets - prevWorth.totalAssets : null,
              betterWhenHigher: true,
            },
            {
              label: `${prefix} · Net`,
              value: (netTotal >= 0 ? '+' : '−') + formatCompact(animNet),
              sub: netTotal > 0 ? 'fazla tasarruf' : netTotal < 0 ? 'bütçe açığı' : 'başabaş',
              ok: netTotal >= 0,
              trendDiff: prevFlow ? net - prevFlow.net : null, // fundGain hariç (Gelir ile aynı)
              betterWhenHigher: true,
            },
          ])().map(({ label, value, sub, ok, trendDiff, betterWhenHigher }) => {
            const isPositiveTrend = trendDiff !== null && (betterWhenHigher ? trendDiff >= 0 : trendDiff <= 0)
            // Veri hazır değilken (ilk açılış, çalışma alanı geçişi) ara değerler
            // gösterilmez: metin aynı boyda saydam kalır, üstünde nefes alan iskelet.
            const loadingCls = statsReady ? '' : 'skel-breathe rounded-md bg-foreground/[0.08] text-transparent'
            return (
              <Card key={label} className="gap-2">
                <CardHeader className="@container px-4 sm:px-6 pb-2">
                  <CardDescription>{label}</CardDescription>
                  <p className={`kpi-value font-normal tabular-nums ${ok ? 'text-green-600' : 'text-destructive'}`}>
                    <span className={loadingCls}>{value}</span>
                  </p>
                </CardHeader>
                {/* Trend satırının yeri her zaman ayrılır: veri gelince satır
                    eklenip kart büyümesin. Kalan farkı SmoothHeight yumuşatır. */}
                <SmoothHeight>
                  <CardContent className="space-y-1">
                    {statsReady && trendDiff !== null && trendDiff !== 0 ? (
                      <p className={`text-xs font-semibold tabular-nums animate-in fade-in-0 duration-300 ${isPositiveTrend ? 'text-green-500' : 'text-destructive'}`}>
                        {trendDiff > 0 ? '▲' : '▼'} {formatCompact(Math.abs(trendDiff))}
                        <span className="font-normal text-muted-foreground ml-1">önceki dönemden</span>
                      </p>
                    ) : (
                      <p className="text-xs invisible" aria-hidden>·</p>
                    )}
                    <p className="text-xs text-muted-foreground"><span className={loadingCls}>{sub}</span></p>
                  </CardContent>
                </SmoothHeight>
              </Card>
            )
          })}
        </div>

        {/* ── Charts ─────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <CashflowChart
            periodType={periodType}
            customRange={customActive ? { from, to } : null}
            periodLabel={prefix}
          />
          <NetWorthChart customRange={nwCustomRange} />
        </div>

        {/* ── Accounts + Recent Transactions ──────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

          {/* Accounts */}
          <Card className="gap-0">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle>Hesaplar</CardTitle>
                <Link href="/accounts" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Yönet →
                </Link>
              </div>
            </CardHeader>
            <CardContent className="p-0"><SmoothHeight>
              {!accountsReady ? (
                <ListSkeleton rows={5} />
              ) : accounts.length === 0 ? (
                <p className="px-6 py-4 text-sm text-muted-foreground">Henüz hesap yok.</p>
              ) : (
                <ul className="divide-y divide-border animate-in fade-in-0 duration-300">
                  {accounts.map(a => (
                    <li key={a.id}>
                      <Link href={`/accounts/${a.id}`} className="flex items-center gap-3 px-6 py-3 hover:bg-muted/50 transition-colors">
                        <AccountAvatar account={a} size="sm" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{a.name}</p>
                          <p className="text-xs text-muted-foreground">{ACCOUNT_TYPE[a.type] ?? a.type}</p>
                        </div>
                        <span className={`text-sm tabular-nums shrink-0 text-foreground ${a.balance < 0 ? 'font-bold' : ''}`}>
                          {formatCurrency(a.balance, a.currency)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </SmoothHeight></CardContent>
          </Card>

          {/* Recent Transactions */}
          <Card className="gap-0">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle>Son İşlemler</CardTitle>
                <span className="flex items-center gap-4">
                  <RecentFutureToggle />
                  <Link href="/transactions" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                    Tümü →
                  </Link>
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-0"><SmoothHeight>
              {!txReady || !accountsReady ? (
                <ListSkeleton rows={8} />
              ) : recent.length === 0 ? (
                <p className="px-6 py-4 text-sm text-muted-foreground">Henüz işlem yok.</p>
              ) : (
                <ul className="divide-y divide-border animate-in fade-in-0 duration-300">
                  {recent.map(tx => {
                    const cat       = categories.find(c => c.id === tx.categoryId)
                    const account   = allAccounts.find(a => a.id === tx.accountId)
                    const recipient = tx.recipientId    ? people.find(p => p.id === tx.recipientId)    : null
                    const family    = tx.familyMemberId ? people.find(p => p.id === tx.familyMemberId) : null
                    const person    = recipient ?? family
                    const isIncome   = tx.type === 'income'
                    const isTransfer = tx.type === 'transfer'
                    const isRefund   = tx.type === 'expense' && tx.amount < 0
                    // Transferde ikon, paranın gittiği hesabın logosu
                    const toAccount  = isTransfer && tx.toAccountId ? allAccounts.find(a => a.id === tx.toAccountId) : undefined
                    return (
                      <li key={tx.id} className="flex items-center gap-3 px-6 py-3">
                        {toAccount ? (
                          <AccountAvatar account={toAccount} size="sm" className="shrink-0" />
                        ) : person ? (
                          <PersonAvatar person={person} size="sm" className="shrink-0" />
                        ) : cat ? (
                          <span
                            className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                            style={{ background: cat.color ? `${cat.color}20` : 'rgba(255,255,255,0.06)' }}
                          >
                            <CategoryIcon icon={cat.icon} color={cat.color} size={15} />
                          </span>
                        ) : (
                          <span className="text-base w-7 text-center shrink-0 select-none">
                            {tx.icon ?? (isTransfer ? '↔' : '·')}
                          </span>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">
                            {tx.description}
                            {isRefund && (
                              <span className="ml-1.5 align-middle rounded-sm bg-green-500/10 px-1 py-px text-xs font-medium text-green-600">
                                İade
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateShort(tx.date)} · {account?.name ?? '—'}
                            {tx.createdAt && <> · eklendi {formatDate(tx.createdAt, 'd MMM HH:mm')}</>}
                          </p>
                          <TagBadges tags={tx.tags} className="mt-1" />
                        </div>
                        <span className={`text-sm tabular-nums shrink-0 font-medium ${isIncome || isRefund ? 'text-green-600' : isTransfer ? 'text-primary' : 'text-foreground'}`}>
                          {isIncome || isRefund ? '+' : isTransfer ? '↔' : '−'}{formatCurrency(Math.abs(tx.amount), tx.currency)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </SmoothHeight></CardContent>
          </Card>
        </div>

        {/* ── Pending Recurring ───────────────────────────────── */}
        {pending.length > 0 && (
          <Card className="gap-0">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                  Bekleyen Tekrarlayan İşlemler
                  <Badge variant="warning" className="ml-1">{pending.length}</Badge>
                </CardTitle>
                <Link href="/recurring" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Tümü →
                </Link>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y divide-border">
                {pending.slice(0, 5).map(r => {
                  const cat     = categories.find(c => c.id === r.categoryId)
                  const account = allAccounts.find(a => a.id === r.accountId)
                  return (
                    <li key={r.id} className="flex items-center gap-2.5 sm:gap-3 px-4 sm:px-6 py-3">
                      {cat ? (
                        <span
                          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                          style={{ background: cat.color ? `${cat.color}20` : 'rgba(255,255,255,0.06)' }}
                        >
                          <CategoryIcon icon={cat.icon} color={cat.color} size={15} />
                        </span>
                      ) : (
                        <span className="text-base w-7 text-center shrink-0 select-none">↻</span>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{r.name}</p>
                        {account && <p className="text-xs text-muted-foreground truncate">{account.name}</p>}
                      </div>
                      <span className={`text-sm tabular-nums shrink-0 font-medium ${r.type === 'income' ? 'text-green-600' : 'text-destructive'}`}>
                        {r.type === 'income' ? '+' : '−'}{formatCurrency(amountAt(r, r.nextDueDate), r.currency)}
                      </span>
                      <Button variant="outline" size="sm" onClick={() => handleGenerate(r.id)} disabled={!!generatingId} className="shrink-0">
                        {generatingId === r.id ? '…' : 'Kaydet'}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </CardContent>
          </Card>
        )}

        {/* ── Budget + Debt + Durum ───────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

          {/* Budget */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Bütçe Durumu</CardTitle>
                <Link href="/budgets" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Tümü →
                </Link>
              </div>
              <CardDescription>Bu ay harcama limitleri</CardDescription>
            </CardHeader>
            <CardContent>
              {budgets.length === 0 ? (
                <p className="text-sm text-muted-foreground">Bu ay için bütçe tanımlı değil.</p>
              ) : (
                <div className="space-y-4">
                  {budgets.map(b => {
                    // Çoklu kategorili bütçe categoryId'de JSON dizi saklar → düz
                    // find boş etiket veriyordu; bütçeler sayfasıyla aynı çözümleyici.
                    const { cats, label } = resolveBudgetCategories(b, categories)
                    const cat = cats[0]
                    return (
                      <div key={b.id} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-sm font-medium min-w-0">
                            {cat && <CategoryIcon icon={cat.icon} color={cat.color} size={14} />}
                            <span className="truncate">{label}</span>
                          </span>
                          <span className="text-sm tabular-nums text-muted-foreground">
                            {formatCurrency(b.spent, 'TRY')} / {formatCurrency(b.limit, 'TRY')}
                          </span>
                        </div>
                        <ProgressBar percent={b.percentUsed} status={b.status} showLabel />
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Debt Summary */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Borç Takibi</CardTitle>
                <Link href="/debts" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                  Tümü →
                </Link>
              </div>
              <CardDescription>Aktif borçlar ve toplam borç</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-normal tabular-nums">{formatCurrency(animTotalOwed)}</span>
                <span className="text-sm text-muted-foreground">toplam borç</span>
              </div>
              <Separator />
              {activeDebts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aktif borç yok.</p>
              ) : (
                <div className="space-y-3">
                  {activeDebts.map(debt => {
                    const overdue = debt.dueDate && isOverdue(debt.dueDate)
                    const days    = debt.dueDate ? daysUntil(debt.dueDate) : null
                    return (
                      <div key={debt.id} className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{debt.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {debt.counterparty && `${debt.counterparty} · `}
                            {debt.dueDate && formatDate(debt.dueDate, 'd MMM yyyy')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm tabular-nums font-medium">
                            {formatCurrency(debt.monthlyPayment ?? debt.remainingAmount)}
                          </span>
                          {overdue ? (
                            <Badge variant="danger">Gecikmiş</Badge>
                          ) : days !== null && days <= 7 ? (
                            <Badge variant="warning">{days}g</Badge>
                          ) : days !== null ? (
                            <Badge variant="default">{days}g</Badge>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Durum — özgürlük ayı, tasarruf oranı, en büyük tek varlık */}
          <HealthCard />

        </div>
      </div>
    </div>
  )
}
