'use client'

import { useMemo } from 'react'
import { useTransactionStore } from '@/store'
import { purchaseTotalsByGroup } from '@/lib/utils/installments'

/* Taksit grubu (installGroupId) → alımın toplam tutarı.

   Defterin TAMAMINDAN hesaplanır, listenin süzülmüş satırlarından değil: bir
   taksit ekim ayında, diğerleri başka aylarda görünür; alımın toplamı dönem
   filtresine göre değişmemeli. Bkz. purchaseTotalsByGroup. */
export function useInstallmentPurchaseTotals(): Map<string, number> {
  const transactions = useTransactionStore(s => s.transactions)
  return useMemo(() => purchaseTotalsByGroup(transactions), [transactions])
}
