'use client'

import { useEffect } from 'react'
import { useAccountStore, useDebtStore, usePaymentsStore, useRecurringStore, useTransactionStore } from '@/store'
import { useNotificationsStore } from '@/store/notifications.store'
import { VAPID_PUBLIC_KEY, syncReminders } from '@/lib/push/client'

/** Telefon bildirimi hatırlatmalarını veri değiştikçe (ve gün dönünce) sunucuya
 *  yazar. Sessiz çalışır: abonelik yoksa ya da liste aynıysa ağ çağrısı yok.
 *  Yazma 4 sn bekletilir — toplu içe aktarmada yüzlerce kez çalışmasın. */
export function PushReminderSync() {
  const recurring    = useRecurringStore(s => s.recurring)
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(s => s.accounts)
  const debts        = useDebtStore(s => s.debts)
  const plans        = usePaymentsStore(s => s.plans)
  const occurrences  = usePaymentsStore(s => s.occurrences)
  const dayTick      = useNotificationsStore(s => s.dayTick)

  useEffect(() => {
    if (!VAPID_PUBLIC_KEY || accounts.length === 0) return
    const id = window.setTimeout(() => { void syncReminders() }, 4000)
    return () => window.clearTimeout(id)
  }, [recurring, transactions, accounts, debts, plans, occurrences, dayTick])

  return null
}
