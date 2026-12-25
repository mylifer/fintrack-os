import type { Transaction } from '@/types'
import { addMonths, format, parseISO } from 'date-fns'
import { baseAmount } from './fx'
import { stripInstallmentSuffix } from './forecast-installments'
import { toMajor, toMinor } from './money'

/* ── "Taksitlerin ne zaman bitiyor?" ─────────────────────────────────────────
   Bugünden sonraki taksit satırları alım alım toplanır, son taksidinin ayına
   göre gruplanır. Bir alım Mart'ta bitiyorsa ferahlama Nisan'da başlar: o
   aydan itibaren son taksidi kadar daha az taksit ödenir. Süre seçiminden
   bağımsızdır (son taksite kadar bakar). Tutarlar ₺, kuruş üzerinden. */

export interface InstallmentEnd {
  groupId: string
  name: string
  accountId: string
  installTotal: number | null
  lastDate: string
  /** Kalan taksit sayısı ve toplamı */
  left: number
  leftTotal: number
  /** Son taksidin tutarı = bitince aydan düşen yük */
  monthly: number
}

export interface InstallmentEndMonth {
  month: string          // son taksitlerin ayı, yyyy-MM
  reliefMonth: string    // rahatlamanın başladığı ay
  ends: InstallmentEnd[]
  /** Bu ay bitenlerin aylık toplamı */
  relief: number
  /** İzleyen ayda kalan toplam taksit yükü */
  loadAfter: number
}

export interface InstallmentEnds {
  months: InstallmentEndMonth[]
  count: number
  leftTotal: number
  /** Taksidi olan ilk ayın yükü */
  firstLoad: number
}

export function installmentEnds(transactions: readonly Transaction[], todayStr: string): InstallmentEnds {
  const groups = new Map<string, Transaction[]>()
  const load = new Map<string, number>()
  for (const t of transactions) {
    if (t.deleted_at || !t.installGroupId || t.type !== 'expense' || t.amount <= 0) continue
    const d = t.date.slice(0, 10)
    if (d <= todayStr) continue
    const g = groups.get(t.installGroupId)
    if (g) g.push(t); else groups.set(t.installGroupId, [t])
    load.set(d.slice(0, 7), (load.get(d.slice(0, 7)) ?? 0) + toMinor(baseAmount(t)))
  }

  const byMonth = new Map<string, InstallmentEnd[]>()
  let leftMinor = 0
  for (const [groupId, rows] of groups) {
    rows.sort((a, b) => a.date.localeCompare(b.date))
    const last = rows.at(-1)!
    const minor = rows.reduce((s, t) => s + toMinor(baseAmount(t)), 0)
    leftMinor += minor
    const month = last.date.slice(0, 7)
    const end: InstallmentEnd = {
      groupId,
      name: stripInstallmentSuffix(last.description || last.merchant || '') || 'Taksitli alım',
      accountId: last.accountId,
      installTotal: last.installTotal ?? null,
      lastDate: last.date.slice(0, 10),
      left: rows.length,
      leftTotal: toMajor(minor),
      monthly: baseAmount(last),
    }
    const list = byMonth.get(month)
    if (list) list.push(end); else byMonth.set(month, [end])
  }

  const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, ends]) => {
    const reliefMonth = format(addMonths(parseISO(`${month}-01`), 1), 'yyyy-MM')
    return {
      month, reliefMonth,
      ends: ends.sort((a, b) => b.monthly - a.monthly),
      relief: toMajor(ends.reduce((s, e) => s + toMinor(e.monthly), 0)),
      loadAfter: toMajor(load.get(reliefMonth) ?? 0),
    }
  })
  const first = [...load.keys()].sort()[0]
  return { months, count: groups.size, leftTotal: toMajor(leftMinor), firstLoad: first ? toMajor(load.get(first)!) : 0 }
}
