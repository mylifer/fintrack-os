'use client'

import type { RecurringTransaction, Transaction } from '@/types'
import { settleRecurring, type SettledRecurring } from '@/lib/utils/recurring-settle'
import { today } from '@/lib/utils/date'
import { useRecurringStore } from './recurring.store'
import { useTransactionStore } from './transactions.store'

/* Şablonların, defterdeki ödemeler düşülmüş hâli (bkz. lib/utils/recurring-settle):
   nextDueDate ilk ÖDENMEMİŞ dönemdir. "Bekleyen" sayan ve gösteren her yer bunu
   okur; şablonu DÜZENLEYEN yerler store'daki ham kaydı kullanır (türetilmiş
   tarih geri yazılmasın). Tek sonuç önbelleğe alınır: aynı girdilerle zil,
   menü ve sayfalar yeniden hesaplamaz. */

let last: { r: RecurringTransaction[]; t: Transaction[]; day: string; value: SettledRecurring } | null = null

function compute(r: RecurringTransaction[], t: Transaction[]): SettledRecurring {
  const day = today()
  if (last && last.r === r && last.t === t && last.day === day) return last.value
  const value = settleRecurring(r, t, day)
  last = { r, t, day, value }
  return value
}

const isDue = (r: RecurringTransaction, asOf: string) =>
  r.isActive && !(r.endDate && r.nextDueDate > r.endDate) && r.nextDueDate <= asOf

export function getSettledRecurring(): SettledRecurring {
  return compute(useRecurringStore.getState().recurring, useTransactionStore.getState().transactions)
}

export function useSettledRecurring(): SettledRecurring {
  const r = useRecurringStore(s => s.recurring)
  const t = useTransactionStore(s => s.transactions)
  return compute(r, t)
}

/** Vadesi gelmiş ve ödenmemiş şablonlar. */
export function dueRecurring(s: SettledRecurring, asOf: string = today()): RecurringTransaction[] {
  return s.recurring.filter(r => isDue(r, asOf))
}
