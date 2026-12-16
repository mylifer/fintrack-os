'use client'

import { useState, useMemo } from 'react'
import { Header }        from '@/components/layout/Header'
import { PeriodTabs }    from '@/components/ui/PeriodTabs'
import { useAccountStore, useTransactionStore, useInvestmentStore, useDebtStore } from '@/store'
import { useShallow }    from 'zustand/react/shallow'
import { formatCurrency, formatCompact } from '@/lib/utils/currency'
import { calcNetWorth, calcDebtBurden, withPendingInstallments } from '@/lib/utils/calculations'
import { unvaluedCurrencies, valuationGapLabel } from '@/lib/utils/valuation'
import { computeHoldings, valuePortfolio, assetLabel } from '@/store/investment.store'
import { getPeriodRange } from '@/lib/utils/date'
import { AccountFormModal } from '@/components/accounts/AccountFormModal'
import { EmptyState }    from '@/components/ui/EmptyState'
import { Button }        from '@/components/ui/button'
import { useCountUp }    from '@/lib/hooks/useCountUp'
import { enrichAccounts } from '@/components/accounts/views/shared'
import { useAccountOrder, applyOrder } from '@/components/layout/sidebar/useSidebarPrefs'
import { ReconcileOverview } from '@/components/accounts/ReconcileOverview'
import { GridView }     from '@/components/accounts/views/GridView'
import { OverviewView } from '@/components/accounts/views/OverviewView'
import type { Account, PeriodType }  from '@/types'

// ─── Alternatif görünümler (kullanıcı seçecek) ──────────────────────────────
const VIEWS = [
  { id: 'grid',     label: 'Izgara' },
  { id: 'overview', label: 'Genel Bakış' },
] as const

type ViewId = typeof VIEWS[number]['id']

export default function AccountsPage() {
  const storeAccounts = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  // Kenar çubuğunda sürükleyerek verilen sıra burada da geçerli
  const { order: accOrder } = useAccountOrder()
  const accounts = useMemo(() => applyOrder(storeAccounts, accOrder), [storeAccounts, accOrder])
  const transactions  = useTransactionStore(s => s.transactions)
  const prices        = useInvestmentStore(s => s.prices)
  const fundPrices    = useInvestmentStore(s => s.fundPrices)
  const investTxs     = useInvestmentStore(s => s.transactions)
  // Fiyatı hiç bilinmeyen varlık / kuru bilinmeyen hesap toplama katılmaz ve belirtilir
  const portfolio     = useMemo(
    () => valuePortfolio(computeHoldings(investTxs, prices, fundPrices)),
    [investTxs, prices, fundPrices],
  )
  const investValue   = portfolio.value
  const debts         = useDebtStore(useShallow(s => s.debts))

  /* Dönem bu sayfaya ÖZEL ve her açılışta "Tüm Zamanlar": listedeki gelir/gider
     sütunları hesabın tamamını özetlesin, "bu ay hareket yok" diye boş
     görünmesin. Sayfaya özel olduğu için seçim global dönemi (İşlemler,
     Raporlar) değiştirmez; sayfadan çıkıp dönünce yine Tüm Zamanlar açılır. */
  const [periodType, setPeriodType] = useState<PeriodType>('all')
  const { from, to } = useMemo(() => getPeriodRange(periodType), [periodType])

  /* "toplam net varlık" başlığı borçtan arındırılmıştır (dashboard'daki Net
     Varlık kartıyla aynı değer olsun diye — bkz. calcDebtBurden) ve kredi
     kartının vadesi gelmemiş taksitlerini de borç sayar (bkz.
     withPendingInstallments). Eskiden ham bakiyeyle hesaplanıyordu: aşağıdaki
     Genel Bakış kutucukları taksitleri sayarken başlıktaki toplam saymıyor,
     sayfa kendi kendiyle çelişiyordu. */
  const debtBurden = calcDebtBurden(debts)
  const netWorth   = useMemo(
    () => calcNetWorth(withPendingInstallments(accounts, transactions), prices),
    [accounts, transactions, prices],
  )
  const netTotal   = netWorth + investValue - debtBurden
  const valuationNote = valuationGapLabel(portfolio.unpriced.map(assetLabel), unvaluedCurrencies(accounts, prices))

  const animTotal = useCountUp(netTotal)
  const animInvest = useCountUp(investValue)
  const animBurden = useCountUp(debtBurden)

  const [view, setView] = useState<ViewId>('grid')
  const [showForm, setShowForm]             = useState(false)
  const [editingAccount, setEditingAccount] = useState<Account | undefined>()

  const rows = useMemo(
    () => enrichAccounts(accounts, transactions, from, to),
    [accounts, transactions, from, to],
  )

  const openEdit = (account: Account) => { setEditingAccount(account); setShowForm(true) }

  return (
    <>
      <Header title="Hesaplar" action={{ label: 'Yeni Hesap', onClick: () => setShowForm(true) }} />

      <PeriodTabs value={periodType} onChange={setPeriodType} />

      {/* Net worth summary */}
      <div className="px-6 lg:px-8 py-5 border-b border-border bg-card flex flex-wrap items-baseline gap-x-3 gap-y-1 flex-shrink-0">
        <span className={`text-3xl tabular-nums text-foreground ${netTotal >= 0 ? 'font-normal' : 'font-bold'}`}>
          {formatCurrency(animTotal)}
        </span>
        <span className="text-xs font-medium text-muted-foreground">toplam net varlık</span>
        <span className="ml-auto flex items-baseline gap-3">
          {investValue > 0 && (
            <span className="text-xs text-muted-foreground">
              Yatırım: {formatCompact(animInvest)}
            </span>
          )}
          {debtBurden > 0 && (
            <span className="text-xs text-muted-foreground" title="Kalan borçlar net varlıktan düşüldü">
              Borç: −{formatCompact(animBurden)}
            </span>
          )}
        </span>
        {/* Fiyatı/kuru hiç bilinmeyen kalem toplama katılmadı — ayrı satırda */}
        {valuationNote && (
          <span className="basis-full text-xs text-muted-foreground">
            {valuationNote}; bunlar toplama katılmadı.
          </span>
        )}
      </div>

      <div className="p-6 overflow-auto flex-1">
        {accounts.length === 0 ? (
          <EmptyState
            icon="▣"
            title="Henüz hesap yok"
            description="İlk hesabını ekleyerek başla."
            action={<Button size="sm" onClick={() => setShowForm(true)}>Hesap Ekle</Button>}
          />
        ) : (
          <>
            {/* Mutabakat durumu — hangi hesap doğrulanmayı bekliyor */}
            <ReconcileOverview accounts={accounts} />

            {/* Görünüm seçici (segmented control) */}
            <div className="flex items-center gap-1 mb-5 p-1 rounded-xl bg-secondary/60 w-fit">
              {VIEWS.map(v => (
                <button
                  key={v.id}
                  onClick={() => setView(v.id)}
                  className={`px-3 h-8 rounded-lg text-xs font-semibold transition-colors ${
                    view === v.id
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            {view === 'grid'     && <GridView     rows={rows} onEdit={openEdit} />}
            {view === 'overview' && <OverviewView rows={rows} onEdit={openEdit} />}
          </>
        )}
      </div>

      {showForm && (
        <AccountFormModal
          key={editingAccount?.id ?? 'new'}
          open
          account={editingAccount}
          onClose={() => { setShowForm(false); setEditingAccount(undefined) }}
        />
      )}
    </>
  )
}
