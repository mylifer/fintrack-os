'use client'

import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore, useInvestmentStore, useTransactionStore } from '@/store'
import { computeHoldings } from '@/store/investment.store'
import { computeFinancialHealth, liquidCash, monthlyAverages, type FinancialHealth } from '@/lib/utils/financial-health'
import { today } from '@/lib/utils/date'

/* Ana sayfadaki "Durum" kartının tek veri kaynağı: masaüstü (HealthCard) ve
   telefon (HealthStrip) aynı sayıları göstersin. Hesap bakiyeleri store'da
   recomputeBalances ile hazır olduğundan burada yalnız ortalama ve oran
   hesaplanır. */
export function useFinancialHealth(monthsBack?: number): { health: FinancialHealth; ready: boolean } {
  const accounts    = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  const accountsReady = useAccountStore(s => s.ready)
  const transactions = useTransactionStore(s => s.transactions)
  const txReady      = useTransactionStore(s => s.ready)
  const prices       = useInvestmentStore(s => s.prices)
  const fundPrices   = useInvestmentStore(s => s.fundPrices)
  const investTxs    = useInvestmentStore(s => s.transactions)

  const holdings = useMemo(
    () => (prices ? computeHoldings(investTxs, prices, fundPrices) : []),
    [investTxs, prices, fundPrices],
  )

  const averages = useMemo(
    () => monthlyAverages(transactions, accounts, monthsBack, today()),
    [transactions, accounts, monthsBack],
  )

  const health = useMemo(() => computeFinancialHealth({
    cash: liquidCash(accounts, prices),
    monthlyIncome: averages.income,
    monthlyExpense: averages.expense,
    holdings,
  }), [accounts, prices, averages, holdings])

  return { health, ready: accountsReady && txReady }
}
