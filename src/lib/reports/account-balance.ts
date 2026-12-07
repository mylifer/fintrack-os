import { addDays, format, parseISO } from 'date-fns'
import { excludeFuture } from '@/lib/utils/calculations'
import { baseAmount, fromBaseTry } from '@/lib/utils/fx'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { Account, Transaction } from '@/types'

/* ── Tek hesabın gün gün bakiyesi ───────────────────────────────────────────
   Hesap detayındaki bakiye grafiği (ana sayfadaki net varlık grafiğinin hesap
   özelindeki karşılığı; kullanıcı talebi, Ara 2026). Bugünkü bakiyeden (yalnız
   işlenmiş işlemleri içerir) gün gün geriye yürünür; her günün değişimi o günün
   işlemleriyle açıklanır. Etki kuralları Raporlar → Hesap Bakiye Trendi ile
   aynıdır (balance-trend.ts): bakiye hesabın KENDİ para biriminde; çapraz kur
   transferinin gelen bacağı çevrilmiş tutarla. Toplamalar kuruş üzerinden. */

export interface AccountDayItem { label: string; amount: number }
export interface AccountDay { date: string; balance: number; delta: number; items: AccountDayItem[] }

/** İşlemin bu hesabın bakiyesine etkisi (hesabın para biriminde); etkisizse 0. */
export function accountEffect(tx: Transaction, account: Account): number {
  if (tx.type === 'income' && tx.accountId === account.id) return tx.amount
  if (tx.type === 'expense' && tx.accountId === account.id) return -tx.amount
  if (tx.type === 'transfer') {
    let e = 0
    if (tx.accountId === account.id) e -= tx.amount
    if (tx.toAccountId === account.id) {
      e += tx.currency === account.currency ? tx.amount : fromBaseTry(baseAmount(tx), account.currency)
    }
    return e
  }
  return 0
}

export function accountDailyBalance(account: Account, transactions: Transaction[], todayStr: string): AccountDay[] {
  const byDay = new Map<string, { tx: Transaction; effect: number }[]>()
  let earliest: string | null = null
  for (const tx of excludeFuture(transactions, todayStr)) {
    const effect = accountEffect(tx, account)
    if (effect === 0) continue
    const d = tx.date.slice(0, 10)
    const list = byDay.get(d)
    if (list) list.push({ tx, effect }); else byDay.set(d, [{ tx, effect }])
    if (!earliest || d < earliest) earliest = d
  }
  if (!earliest) return []

  // İlk işlemden BİR gün önce: açılış bakiyesi (çizgi ilk hareketle yükselsin)
  const days: string[] = []
  for (let d = addDays(parseISO(earliest), -1); ; d = addDays(d, 1)) {
    const s = format(d, 'yyyy-MM-dd')
    if (s > todayStr) break
    days.push(s)
  }

  const out: AccountDay[] = new Array(days.length)
  let balMinor = toMinor(account.balance)
  for (let i = days.length - 1; i >= 0; i--) {
    const rows = byDay.get(days[i]) ?? []
    const deltaMinor = rows.reduce((s, r) => s + toMinor(r.effect), 0)
    out[i] = {
      date: days[i],
      balance: toMajor(balMinor),
      delta: toMajor(deltaMinor),
      items: rows
        .map(r => ({ label: r.tx.description || (r.tx.type === 'income' ? 'Gelir' : r.tx.type === 'expense' ? 'Gider' : 'Transfer'), amount: r.effect }))
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
    }
    balMinor -= deltaMinor
  }
  return out
}
