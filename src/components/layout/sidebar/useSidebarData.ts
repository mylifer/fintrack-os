'use client'

import { useMemo, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useShallow } from 'zustand/react/shallow'
import { supabase } from '@/lib/supabase'
import { clearLocalData } from '@/lib/auth'
import { retryDeadLetters, pendingCount } from '@/lib/sync/engine'
import {
  useAccountStore, useInvestmentStore,
  useTransactionStore, useBudgetStore, useCategoryStore, useDebtStore,
} from '@/store'
import { calcNetWorth, calcTotalAssets, calcDebtBurden, calcDebtBurdenAsOf, calcPendingInstallmentsAsOf, withPendingInstallments, computeTransactionEffect, isPosted, isMonthlyCategoryBudget } from '@/lib/utils/calculations'
import { computeHoldings, getAssetPrice, GOLD_GRAMS, valuePortfolio, assetLabel } from '@/store/investment.store'
import { unvaluedCurrencies, valuationGapLabel } from '@/lib/utils/valuation'
import { fxPricesAt, historiesFromCache, makePriceAt } from '@/lib/utils/price-history'
import { useFxHistories } from '@/lib/hooks/useFxHistories'
import { currentMonthYear, prevMonth, monthRange } from '@/lib/utils/date'
import { useCountUp } from '@/lib/hooks/useCountUp'
import { toMinor } from '@/lib/utils/money'
import { useNavBadges } from './useNavBadges'
import { useAccountOrder, applyOrder } from './useSidebarPrefs'

/* Her iki kenar çubuğu varyantının ortak beyni: veri, açılır menü durumu ve
   çıkış akışı burada; varyant dosyaları yalnızca görünümden sorumlu. Aynı anda
   tek varyant render edildiği için bu hesaplar tek kez çalışır. */
export function useSidebarData() {
  const pathname = usePathname()

  const storeAccounts = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  // Kullanıcının sürükleyerek verdiği sıra (Hesaplar paneli) tüm kenar çubuğu
  // görünümlerinde ve favorilerde aynı olsun
  const { order: accOrder } = useAccountOrder()
  const accounts = useMemo(() => applyOrder(storeAccounts, accOrder), [storeAccounts, accOrder])
  const prices      = useInvestmentStore(s => s.prices)
  const fundPrices  = useInvestmentStore(s => s.fundPrices)
  const investTxs   = useInvestmentStore(s => s.transactions)
  // Fiyatı HİÇ bilinmeyen varlık (ne canlı ne cihazda saklı) 0 sayılmaz:
  // toplamdan ve trendin iki ucundan çıkar, altta belirtilir (bkz. valuePortfolio)
  const portfolio = useMemo(
    () => valuePortfolio(computeHoldings(investTxs, prices, fundPrices)),
    [investTxs, prices, fundPrices],
  )
  const investValue = portfolio.value
  const transactions = useTransactionStore(useShallow(s => s.transactions))
  const debts        = useDebtStore(useShallow(s => s.debts))
  // Rozet sayıları (tekrarlayan, ödeme, taslak) mobil "Diğer" sayfasıyla ortak.
  const { dueCount, paymentAlertCount, draftCount, healthCount } = useNavBadges()

  /* "Net Varlık" şeridi borçtan arındırılmıştır — dashboard kartıyla aynı
     değer — ve kredi kartının vadesi gelmemiş taksitlerini de borç sayar
     (kullanıcı talebi, 15 Ara 2026; bkz. withPendingInstallments). */
  const debtBurden      = calcDebtBurden(debts)
  const wealthAccounts  = useMemo(
    () => withPendingInstallments(accounts, transactions),
    [accounts, transactions],
  )
  const totalWealth     = calcNetWorth(wealthAccounts, prices) + investValue - debtBurden
  const animTotalWealth = useCountUp(totalWealth)
  // Kuru ya da fiyatı bilinmediği için toplama katılmayanlar ("AFA fiyatı bekleniyor")
  const valuationNote = valuationGapLabel(portfolio.unpriced.map(assetLabel), unvaluedCurrencies(accounts, prices))

  // Yabancı paralı hesapların geçen ay sonundaki kuru için seri (bkz. fxPricesAt)
  const prevMonthRange = monthRange(prevMonth(currentMonthYear()))
  const histories = useFxHistories(accounts.map(a => a.currency), prevMonthRange.from)

  const trendAmount = useMemo(() => {
    const cutoff = monthRange(prevMonth(currentMonthYear())).to
    const prevTxs = transactions.filter(t => isPosted(t, cutoff))
    const prevAccounts = accounts.map(a => ({
      ...a,
      balance: a.initialBalance + computeTransactionEffect(a, prevTxs),
    }))
    const prevInvestTxs = investTxs.filter(t => t.date <= cutoff)
    // investValue ile AYNI kapı: bugün fiyatı bilinmeyen varlık geçen ay
    // tarafında da sayılmaz; geçmiş seriden fiyatlanırsa trend sahte bir
    // düşüş gösterirdi (denetim #1: −239.098 ₺).
    const unpriced = new Set(portfolio.unpriced)
    /* Geçen ayın portföyü GEÇEN AY SONUNDAKİ fiyatla değerlenir. Eskiden
       bugünkü fiyatla değerleniyordu: portföyün fiyat hareketi karşılaştırmadan
       tamamen düşüyordu — yalnız alım/satım yapıldığında fark oluşuyordu. Bu
       yüzden ağırlığı yatırımda olan ve bu ay işlem görmemiş bir çalışma
       alanında değişim tam olarak sıfır çıkıyordu.

       Geçmiş fiyatlar net varlık grafiğinin çektiği ve localStorage'da
       sakladığı serilerden okunur (aynı çözüm: ileri/geri doldurma + canlı
       fiyata oran ankrajı). Seri yoksa canlı fiyata düşülür — o durumda eski
       davranış sürer, uydurma bir değer üretilmez. */
    const priceAtCutoff = makePriceAt({
      goldGrams: GOLD_GRAMS,
      liveOf: asset => getAssetPrice(asset, prices, fundPrices),
      // Önbellek her hesapta taze okunur (grafik sonradan seri yazmış olabilir);
      // `histories` yeni bir kur serisi düşünce yeniden hesaplatır.
      histories: { ...histories, ...historiesFromCache() },
    })
    // Hesaplar da geçen ay sonundaki KURLA: dolar hesabındaki 1.000 $ kur
    // 34 → 36 olunca bugün 2.000 ₺ fazla eder; bu fark kıyasta görünmeli.
    const prevAccountNetWorth = calcNetWorth(prevAccounts, prices && fxPricesAt(prices, priceAtCutoff, cutoff))
    const prevInvestValue = computeHoldings(prevInvestTxs, prices, fundPrices)
      .filter(h => !unpriced.has(h.asset))
      .reduce((s, h) => s + h.quantity * priceAtCutoff(h.asset, cutoff), 0)
    // Geçen ayın yükümlülüğü de o tarihe göre (bkz. calcDebtBurdenAsOf). Yürüyüş
    // kesimden SONRAKİ ödemeleri geri ekler; bu yüzden prevTxs değil bugüne
    // kadarki tüm işlenmiş satırlar verilir (yoksa bu ayki ödeme kadar sahte düşüş).
    const prevBurden = calcDebtBurdenAsOf(debts, transactions.filter(t => isPosted(t)), cutoff)
    // Geçen ayın taksit yükü de O TARİHE göre: bugün bakiyeye kaymış taksitler
    // kesim gününde hâlâ gelecek taksitti (bkz. calcPendingInstallmentsAsOf).
    // Yoksa taksit vadesi geldikçe trend sahte bir düşüş gösterirdi.
    const prevPending = calcPendingInstallmentsAsOf(accounts, transactions, cutoff)
    return totalWealth - (prevAccountNetWorth + prevInvestValue - prevBurden - prevPending)
  }, [accounts, transactions, investTxs, prices, fundPrices, totalWealth, debts, histories, portfolio])

  // Geçen ay sıfır (veya yoksa) yüzde tanımsız — oran yerine yalnızca tutar gösterilir.
  const prevWealth = totalWealth - trendAmount
  const trendPct   = prevWealth !== 0 ? (trendAmount / Math.abs(prevWealth)) * 100 : null

  // Hesap listesinde kredi kartı, vadesi gelmemiş taksitler DAHİL borçla
  // görünür (ör. -4.252 yerine -19.860): kullanıcı kartın toplam yükünü
  // görmek istiyor. Net Varlık şeridi de aynı listeyi kullanır (yukarıdaki
  // wealthAccounts) — ikisi artık aynı kuralda.
  const navAccounts = wealthAccounts

  // Hesaplar panelinin üstündeki özet: listede görünen bakiyelerle (kartın
  // gelecek taksitleri dahil) TL karşılığı toplam, varlık ve borç. Kuruş
  // üzerinden; borç = toplam − varlık.
  const accountsSummary = useMemo(() => {
    const total  = calcNetWorth(navAccounts, prices)
    const assets = calcTotalAssets(navAccounts, prices)
    return { total, assets, debt: (toMinor(total) - toMinor(assets)) / 100 }
  }, [navAccounts, prices])

  // Hesap başına aylık değişim: bugünkü bakiye − geçen ay sonundaki bakiye
  // (net varlık trendiyle aynı kesim tarihi). Kuruş üzerinden; ham bakiyeyle
  // hesaplanır, kartın gelecek taksitleri değişime girmez. Hesabın para biriminde.
  const accountMonthChange = useMemo(() => {
    const cutoff = monthRange(prevMonth(currentMonthYear())).to
    const prevTxs = transactions.filter(t => isPosted(t, cutoff))
    const m = new Map<string, number>()
    for (const a of accounts) {
      const prev = a.initialBalance + computeTransactionEffect(a, prevTxs)
      m.set(a.id, (toMinor(a.balance) - toMinor(prev)) / 100)
    }
    return m
  }, [accounts, transactions])

  const budgets       = useBudgetStore(useShallow(s => s.budgets.filter(isMonthlyCategoryBudget)))
  const allCategories = useCategoryStore(useShallow(s => s.categories))

  // Bölüme girilince alt liste açılır; çıkınca kullanıcının seçimi korunur.
  // Render sırasında ayarlanır (effect'te bir kare kapalı çiziliyordu).
  const isOnAccounts = pathname === '/accounts' || pathname.startsWith('/accounts/')
  const [accountsOpen, setAccountsOpen] = useState(isOnAccounts)
  const [prevOnAccounts, setPrevOnAccounts] = useState(isOnAccounts)
  if (prevOnAccounts !== isOnAccounts) {
    setPrevOnAccounts(isOnAccounts)
    if (isOnAccounts) setAccountsOpen(true)
  }

  const isOnBudgets = pathname === '/budgets' || pathname.startsWith('/budgets/')
  const [budgetsOpen, setBudgetsOpen] = useState(isOnBudgets)
  const [prevOnBudgets, setPrevOnBudgets] = useState(isOnBudgets)
  if (prevOnBudgets !== isOnBudgets) {
    setPrevOnBudgets(isOnBudgets)
    if (isOnBudgets) setBudgetsOpen(true)
  }

  return {
    pathname,
    accounts: navAccounts,
    accountMonthChange,
    accountsSummary,
    budgets,
    allCategories,
    dueCount,
    paymentAlertCount,
    draftCount,
    healthCount,
    totalWealth,
    animTotalWealth,
    valuationNote,
    trendAmount,
    trendPct,
    isOnAccounts, accountsOpen, setAccountsOpen,
    isOnBudgets,  budgetsOpen,  setBudgetsOpen,
    handleSignOut,
  }
}

export async function handleSignOut() {
  // Çıkış, yerel Dexie'yi VE bekleyen sync kuyruğunu siler — buluta henüz
  // ulaşmamış her kayıt kalıcı olarak yok olur. Önce kuyruğu boşaltmayı
  // dene (dead-letter'lara da son bir şans ver); hâlâ bekleyen varsa
  // kullanıcı açıkça onaylamadan devam etme.
  try {
    await retryDeadLetters()
    const waiting = await pendingCount()
    if (waiting > 0) {
      const ok = window.confirm(
        `${waiting} kayıt henüz buluta senkronlanmadı. Şimdi çıkarsan bu kayıtlar KALICI olarak silinir.\n\nYine de çıkmak istiyor musun?`,
      )
      if (!ok) return
    }
  } catch (err) {
    console.error('[signout:flush]', err)
    const ok = window.confirm(
      'Senkron durumu doğrulanamadı; çıkış, buluta ulaşmamış kayıtları silebilir.\n\nYine de çıkmak istiyor musun?',
    )
    if (!ok) return
  }
  try {
    await clearLocalData()
  } catch (err) {
    // Yerel temizlik başarısız olsa bile oturumu kapat
    console.error('[signout:clearLocalData]', err)
  }
  try {
    // signOut çevrimdışıyken hata fırlatabilir; yönlendirme yine de çalışmalı.
    await supabase.auth.signOut()
  } catch (err) {
    console.error('[signout:supabase]', err)
  } finally {
    // HARD reload (soft router.push değil): bellekteki Zustand store'larını ve
    // DataProvider'ın modül-seviyesi init kilidini sıfırlar. Aksi halde aynı
    // sekmede ikinci kullanıcı, birinci kullanıcının verisini ekranda görürdü.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- bilinçli HARD reload (yukarıdaki not)
    window.location.assign('/login')
  }
}
