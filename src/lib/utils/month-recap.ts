import type { MonthYear, Transaction } from '@/types'
import { monthRange, prevMonth } from './date'

/* ── Ay sonu özeti: ne zaman gösterilir? ─────────────────────────────────
   Yeni ayın ilk 7 günü, ana sayfa açılınca GEÇEN AYIN özeti bir kez
   gösterilir (Aylık Özet sayfası da bu günlerde geçen ayı açar). Gösterilen
   ay çalışma alanı başına saklanır; kapatınca o ay bir daha çıkmaz.

   Gösterilmez:
   • geçen ay 3'ten az kayıt varsa (özetlenecek bir şey yok),
   • uygulama geçen ay hiç kullanılmamışsa — bütün kayıtlar bu ay eklendiyse
     (yeni kurulum, toplu içe aktarma, test verisi) "geçen ayın özeti"
     kullanıcıya bir şey anlatmaz. */

export const RECAP_DAYS = 7
export const RECAP_MIN_TXS = 3

/** Bugünün tarihine göre özeti gösterilecek ay ya da null. */
export function recapMonthFor(
  todayStr: string,
  lastShown: string | null,
  transactions: readonly Pick<Transaction, 'date' | 'createdAt' | 'deleted_at'>[],
): MonthYear | null {
  const day = Number(todayStr.slice(8, 10))
  if (day > RECAP_DAYS) return null
  const cur: MonthYear = { year: Number(todayStr.slice(0, 4)), month: Number(todayStr.slice(5, 7)) }
  const prev = prevMonth(cur)
  if (lastShown === recapKey(prev)) return null
  const { from, to } = monthRange(prev)
  const thisMonthStart = monthRange(cur).from
  let count = 0
  let usedBefore = false
  for (const t of transactions) {
    if (t.deleted_at) continue
    const d = t.date.slice(0, 10)
    if (d >= from && d <= to) count++
    if (t.createdAt && t.createdAt.slice(0, 10) < thisMonthStart) usedBefore = true
  }
  return count >= RECAP_MIN_TXS && usedBefore ? prev : null
}

export function recapKey(my: MonthYear): string {
  return `${my.year}-${String(my.month).padStart(2, '0')}`
}

export const recapStorageKey = (workspaceId: string | null) => `fintrack-month-recap:${workspaceId ?? 'default'}`
