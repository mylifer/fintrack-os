'use client'

import {
  useAccountStore, useTransactionStore, useCategoryStore,
  useBudgetStore, useDebtStore, useInvestmentStore, usePeopleStore,
  useRecurringStore, usePaymentsStore, useGoalsStore, useTripsStore, useWorkspaceStore,
} from '@/store'
import { useRulesStore } from '@/store/rules.store'
import { runCategoryRestructurePass } from '@/lib/category-restructure'
import { withLocalOnlyPulls, type SyncTable } from '@/lib/sync/engine'
import { pruneActivityLog } from '@/store/activity-log.store'
import { resetChartsReady } from '@/lib/hooks/useChartsReady'
import { isAllWorkspaces } from '@/lib/workspace-context'

/* Tüm veri store'larını (fiyat feed'i / sync altyapısı HARİÇ — bunlar
   workspace'e özgü değil, uygulama ömrü boyunca bir kez kurulur) yeniden
   yükler. Hem DataProvider'ın ilk açılış akışı hem de çalışma alanı
   değiştirildiğinde (workspace.store.ts) kullanılır — ayrı bir "yerelden
   yükle" yolu icat etmeye gerek yok: reconcilingPull zaten aktif çalışma
   alanına göre filtreliyor (bkz. src/lib/sync/engine.ts). */
export async function reloadAllStores(opts: { localOnly?: boolean } = {}): Promise<void> {
  // Yerel-önce açılış: store'lar yalnız bu cihazdaki veriyle doldurulur (buluta
  // gidilmez). Tek seferlik geçişler ve temizlik gerçek çekişten sonra koşar.
  if (opts.localOnly) {
    await withLocalOnlyPulls(loadStores)
    const { transactions } = useTransactionStore.getState()
    useAccountStore.getState().recomputeBalances(transactions)
    return
  }
  await loadStores()

  // Tek seferlik kategori düzeni geçişi — işlem/bütçe/tekrarlayan bağlarını da
  // taşıdığı için Faz 2'den SONRA koşmalı. Hatası açılışı yarıda kesmesin.
  await runCategoryRestructurePass().catch(err => console.error('[category-restructure]', err))

  const { transactions } = useTransactionStore.getState()
  useAccountStore.getState().recomputeBalances(transactions)

  // İşlem kaydının 90 günden eski yerel satırları — arka planda, sessiz.
  void pruneActivityLog()
}

async function loadStores(): Promise<void> {
  const { load: loadAccounts } = useAccountStore.getState()
  const { load: loadCategories, initDefaults: initCategories } = useCategoryStore.getState()
  const { load: loadDebts } = useDebtStore.getState()
  const { load: loadPeople } = usePeopleStore.getState()
  const { load: loadTransactions } = useTransactionStore.getState()
  const { load: loadBudgets } = useBudgetStore.getState()
  const { load: loadInvestments } = useInvestmentStore.getState()
  const { load: loadRecurring } = useRecurringStore.getState()
  const { load: loadPayments } = usePaymentsStore.getState()
  const { load: loadGoals } = useGoalsStore.getState()
  const { load: loadTrips } = useTripsStore.getState()
  const { load: loadRules } = useRulesStore.getState()

  // Phase 1: FK parent tabloları — child'lar yüklenmeden önce hazır olmalı.
  // Yeni/boş bir çalışma alanı için initCategories() varsayılan kategorileri
  // otomatik oluşturur (initDefaults zaten var olanları atlar — idempotent).
  await Promise.all([
    loadAccounts(),
    loadCategories().then(initCategories),
    loadDebts(),
    loadPeople(),
  ])

  // Phase 2: FK child tabloları.
  await Promise.all([
    loadTransactions(),
    loadBudgets(),
    loadInvestments(),
    loadRecurring(),
    loadPayments(),   // ödeme takibi: hesaplara/borçlara/işlemlere referans verir
    loadGoals(),      // birikim hedefleri: hesaplara referans verir
    loadTrips(),      // seyahatler: elle eklenen/çıkarılan işlemlere referans verir
    loadRules(),      // işlem kuralları: hesaplara/kategorilere/alıcılara referans verir
  ])
}

/** Çalışma alanı değişirken veri store'larını ilk açılıştaki "yükleniyor"
 *  hâline döndürür: eski alanın verisi ekranda kalıp yenisi gelince birden
 *  değişmez; sayfalar ilk açılıştaki iskelet animasyonlarını gösterir.
 *  Fiyat beslemesi (yatırım fiyatları) çalışma alanına özgü değil, korunur. */
export function resetDataStores(): void {
  useAccountStore.setState({ accounts: [], ready: false })
  useTransactionStore.setState({ transactions: [], ready: false })
  useCategoryStore.setState({ categories: [], ready: false })
  useBudgetStore.setState({ budgets: [], ready: false })
  useDebtStore.setState({ debts: [], ready: false })
  usePeopleStore.setState({ people: [], ready: false })
  useRecurringStore.setState({ recurring: [], ready: false })
  usePaymentsStore.setState({ plans: [], occurrences: [], ready: false })
  useGoalsStore.setState({ goals: [], ready: false })
  useTripsStore.setState({ trips: [], ready: false })
  useRulesStore.setState({ rules: [], ready: false })
  useInvestmentStore.setState({ transactions: [], ready: false })
  resetChartsReady()
}

/** Tek bir tablonun store'unu yeniden yükler — canlı senkron (sync/realtime)
 *  başka cihazdaki bir değişikliği bildirdiğinde. Bakiyeler hesap ya da işlem
 *  değişince yeniden hesaplanır; aktif çalışma alanı düştüyse hepsi yenilenir. */
export async function reloadTable(table: SyncTable): Promise<void> {
  const recompute = () =>
    useAccountStore.getState().recomputeBalances(useTransactionStore.getState().transactions)

  switch (table) {
    case 'transactions':
      await useTransactionStore.getState().load()
      recompute()
      break
    case 'accounts':
      await useAccountStore.getState().load()
      recompute()
      break
    case 'categories':
      await useCategoryStore.getState().load()
      // "Tüm alanlar": kategori birleştirme eşlemesi değişmiş olabilir; ona
      // bağlı işlem ve tekrarlayanlar yeniden yönlendirilsin.
      if (isAllWorkspaces()) {
        await Promise.all([useTransactionStore.getState().load(), useRecurringStore.getState().load()])
        recompute()
      }
      break
    case 'budgets':                await useBudgetStore.getState().load(); break
    case 'debts':                  await useDebtStore.getState().load(); break
    case 'investment_transactions': await useInvestmentStore.getState().load(); break
    case 'people':                 await usePeopleStore.getState().load(); break
    case 'recurring_transactions': await useRecurringStore.getState().load(); break
    case 'payment_plans':
    case 'payment_occurrences':    await usePaymentsStore.getState().load(); break
    case 'savings_goals':          await useGoalsStore.getState().load(); break
    case 'trips':                  await useTripsStore.getState().load(); break
    case 'transaction_rules':      await useRulesStore.getState().load(); break
    // Geçmiş açılışta belleğe YÜKLENMEZ, talep üzerine okunur (kullanıcı bir
    // kaydın geçmişini açınca — bkz. store/transaction-history.store.ts).
    // Dolayısıyla canlı senkron bildirimi gelince yenilenecek bir store yok.
    case 'transaction_history':    break
    // İşlem Kaydı da talep üzerine okunur (Ayarlar → İşlem Kaydı).
    case 'activity_log':           break
    case 'workspaces': {
      const before = useWorkspaceStore.getState().activeId
      await useWorkspaceStore.getState().load()
      // Aktif alan silindi/erişim kalktı: eski alanın verisi ekranda kalmasın
      // (setActive ile aynı sıra)
      if (useWorkspaceStore.getState().activeId !== before) {
        resetDataStores()
        await reloadAllStores()
      }
      break
    }
  }
}
