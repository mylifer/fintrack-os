import { addMonths, format, parseISO } from 'date-fns'
import type { Account, Transaction } from '@/types'
import { calcAvailableCredit } from './calculations'
import { buildForecast, type BuildForecastInput } from './forecast'
import { baseAmount } from './fx'
import { splitInstallments, subMoney, toMajor, toMinor } from './money'

/* ── "Bunu alsam ne olur?" ───────────────────────────────────────────────────
   Alım hiç kaydedilmez: taksitleri İşlem Ekle'nin yazacağı satırlar gibi
   (splitInstallments, ay ay) bellekte kurulur, tahmin (buildForecast, Tüm
   Varlıklar) bir onsuz bir onunla çalıştırılır. Kart limitinden alımın TAMAMI
   ilk gün düşer (calcAvailableCredit kuralı); vadesiz/nakit hesapta bugün
   ödenen kısım bakiyeden düşülür. Yalnız ₺ hesaplar içindir. */

export interface PurchaseSimInput extends Omit<BuildForecastInput, 'horizonMonths' | 'mode'> {
  amount: number
  installments: number
  account: Account
}

export interface PurchaseSim {
  amounts: number[]
  lastDate: string
  /** Ay ay taksit yükü: şu anki + bu alımın payı (alımın bitişine kadar) */
  months: { month: string; current: number; added: number }[]
  /** Kartta kalan limit (limiti girilmiş kartta) */
  limit: { before: number; after: number } | null
  /** Kart dışı hesapta bugünkü bakiye */
  balance: { before: number; after: number } | null
  /** Alımın bittiği ay sonrasına kadar tahmin (tüm hesaplar + yatırımlar) */
  horizonMonths: number
  end: { before: number; after: number }
  lowest: { before: number; after: number; afterDate: string }
  shortfall: { before: string | null; after: string | null }
}

export function simulatePurchase(input: PurchaseSimInput): PurchaseSim {
  const { amount, account, todayStr, transactions = [], ...rest } = input
  const count = Math.max(1, Math.floor(input.installments))
  const amounts = splitInstallments(amount, count)
  const dates = amounts.map((_, i) => format(addMonths(parseISO(todayStr), i), 'yyyy-MM-dd'))
  const rows: Transaction[] = amounts.map((a, i) => ({
    id: `sim-${i}`, type: 'expense', amount: a, currency: 'TRY', date: dates[i], accountId: account.id,
    description: 'Deneme alımı', isInstallment: count > 1, installGroupId: 'sim', installTotal: count, installIndex: i + 1,
    approvalStatus: 'approved', createdAt: '', updatedAt: '',
  }))

  // Bugünkü taksit bakiyeye işlenmiş sayılır (kayıtta da öyle olur)
  const paidToday = rows[0].amount
  const accountsAfter = input.accounts.map(a => (a.id === account.id ? { ...a, balance: subMoney(a.balance, paidToday) } : a))
  const horizonMonths = Math.min(36, Math.max(6, count))
  const base = { ...rest, todayStr, horizonMonths, mode: 'total' as const }
  const before = buildForecast({ ...base, transactions })
  const after = buildForecast({ ...base, accounts: accountsAfter, transactions: [...transactions, ...rows] })
  const low = (pts: typeof before.points) => pts.reduce((m, p) => (p.balance < m.balance ? p : m), pts[0])

  const loadBy = new Map<string, number>()
  for (const t of transactions) {
    if (t.deleted_at || !t.installGroupId || t.type !== 'expense' || t.amount <= 0) continue
    const m = t.date.slice(0, 7)
    loadBy.set(m, (loadBy.get(m) ?? 0) + toMinor(baseAmount(t)))
  }

  const isCard = account.type === 'credit_card'
  const limitBefore = isCard && account.creditLimit ? calcAvailableCredit(account, [...transactions]) : null
  const lowAfter = low(after.points)
  return {
    amounts,
    lastDate: dates.at(-1)!,
    months: dates.map((d, i) => ({ month: d.slice(0, 7), current: toMajor(loadBy.get(d.slice(0, 7)) ?? 0), added: amounts[i] })),
    limit: limitBefore === null ? null : { before: limitBefore, after: subMoney(limitBefore, amount) },
    balance: isCard ? null : { before: account.balance, after: subMoney(account.balance, paidToday) },
    horizonMonths,
    end: { before: before.points.at(-1)!.balance, after: after.points.at(-1)!.balance },
    lowest: { before: low(before.points).balance, after: lowAfter.balance, afterDate: lowAfter.date },
    shortfall: { before: before.shortfallDate, after: after.shortfallDate },
  }
}
