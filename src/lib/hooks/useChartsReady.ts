'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  useAccountStore, useTransactionStore, useCategoryStore, useDebtStore, useInvestmentStore,
} from '@/store'

/* ── Grafikler ne zaman çizilebilir? ─────────────────────────────────────────
   Sayfa açılırken veri parça parça gelir: önce hesaplar, sonra işlemler, sonra
   yatırım fiyatları. Grafik her parçada yeniden çizilip "azalıp artıyordu".
   Bu kanca, grafiğin dayandığı her şey ilk kez hazır olana kadar false döner;
   grafikler o sürede animasyonlu iskelet gösterir (bkz. ChartSkeleton).

   - Çekirdek: hesap, işlem, kategori, borç ve yatırım işlemleri yüklendi.
   - Yatırım varsa: ilk piyasa fiyatı isteği sonuçlandı, fon ve hisse/kripto
     fiyat istekleri bitti (başarısız olsa bile — hata da "sonuç"tur).
   - Ağ takılırsa sonsuza dek beklenmez: GIVE_UP_MS sonra eldeki veriyle çizilir.

   Bir kez hazır olunca oturum boyunca hazır kalır: 60 sn'lik fiyat yoklaması
   yükleniyor bayraklarını açıp kapatır, grafik her seferinde iskelete dönmez. */

const GIVE_UP_MS = 10_000

// Oturum boyu kilit — küçük bir dış depo: render içinde değiştirilmez,
// hazır olunduğunda effect'ten açılır ve tüm grafikler aynı anda haber alır.
let latched = false
const listeners = new Set<() => void>()
function latch() {
  if (latched) return
  latched = true
  listeners.forEach(l => l())
}
const subscribeLatch = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }

export function useChartsReady(): boolean {
  // Her kanca koşulsuz çağrılır (&& ile zincirlemek kanca sırasını bozar).
  const accounts   = useAccountStore(s => s.ready)
  const txs        = useTransactionStore(s => s.ready)
  const categories = useCategoryStore(s => s.ready)
  const debts      = useDebtStore(s => s.ready)
  const invest     = useInvestmentStore(s => s.ready)
  const core = accounts && txs && categories && debts && invest
  const hasInvest = useInvestmentStore(s => s.transactions.length > 0)
  const pricesDone = useInvestmentStore(s => s.pricesSettled && !s.fundPricesLoading && !s.marketPricesLoading)
  const [gaveUp, setGaveUp] = useState(false)
  const isLatched = useSyncExternalStore(subscribeLatch, () => latched, () => false)

  const ready = isLatched || gaveUp || (core && (!hasInvest || pricesDone))

  useEffect(() => { if (ready) latch() }, [ready])

  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setGaveUp(true), GIVE_UP_MS)
    return () => clearTimeout(t)
  }, [ready])

  return ready
}

/** Kilidi sıfırlar: çalışma alanı değişince grafikler yeniden iskeletle
 *  başlasın (bkz. resetDataStores). Testler de kullanır. */
export function resetChartsReady() { latched = false; listeners.forEach(l => l()) }
export const resetChartsReadyForTests = resetChartsReady
