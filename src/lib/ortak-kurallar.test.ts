import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Account, Budget, Category, PriceData, RecurringTransaction, Transaction } from '@/types'
import { activityRowFor } from '@/lib/sync/activity'
import { cardCycles, type CardDays, type CycleOverride } from '@/lib/payments/card-cycles'
import {
  calcAvailableCredit, calcMonthlyFlow, calcNetWorth, calcPendingInstallments, computeTransactionEffect,
  enrichBudget, excludeFuture, sumExpenseByKey, sumIncomeByKey, withPendingInstallments,
} from '@/lib/utils/calculations'
import { projectDeposit, type DepositTerms } from '@/lib/utils/deposit'
import { setBaseRates } from '@/lib/utils/fx'
import { deterministicUuid } from '@/lib/utils/id'
import { splitInterest } from '@/lib/utils/interest-tax'
import { addMoney } from '@/lib/utils/money'
import { nextDueAfter, recurringOccurrences } from '@/lib/utils/recurrence'
import { settleRecurring } from '@/lib/utils/recurring-settle'
import { nextRenewals, subscriptionCalendarMonth } from '@/lib/utils/subscription-renewals'
import { groupSubscriptions } from '@/lib/utils/subscriptions'

/* ── Web ile iPhone'un ORTAK test seti ───────────────────────────────────────
   Aynı girdi (girdi.json) iki uygulamada da hesaplanır, aynı sonuç
   (sonuc.json) beklenir. iPhone tarafı: SharedRulesTests.swift.
   Bir kural bilerek değişiyorsa: `npx vitest run src/lib/ortak-kurallar.test.ts -u`
   sonuç dosyasını yeniler; dosya ios/ altında olduğu için iPhone denetimi de
   çalışır ve aynı kural Swift'e taşınana kadar kırmızı kalır. */
const DIR = '../../ios/FinTrackKit/Tests/FinTrackCoreTests/Golden/'
interface Input {
  asOf: string; rates: PriceData; accounts: Account[]; categories: Category[]; months: string[]; budgets: Budget[]
  deposits: (DepositTerms & { principal: number })[]
  interest: { amount: number; rate: number; mode: 'gross' | 'net' }[]
  cards: (CardDays & { overrides?: Record<string, CycleOverride> })[]; cardRange: [string, string]
  recurring: RecurringTransaction[]; horizon: string; transactions: Transaction[]
  activity: { table: string; prev: Record<string, unknown> | null; next: Record<string, unknown> }[]
  subscriptions: Transaction[]
}
const g = JSON.parse(readFileSync(new URL(DIR + 'girdi.json', import.meta.url), 'utf8')) as Input

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(`${g.asOf}T12:00:00`)); setBaseRates(g.rates) })
afterAll(() => { vi.useRealTimers() })

const byKey = (m: Map<string, number>) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)))

function compute() {
  const txs = g.transactions
  const posted = excludeFuture(txs)
  const accounts = g.accounts.map(a => ({ ...a, balance: addMoney(a.initialBalance ?? 0, computeTransactionEffect(a, posted)) }))
  const my = (m: string) => ({ year: +m.slice(0, 4), month: +m.slice(5) })
  const subs = groupSubscriptions(g.subscriptions)
  const settled = settleRecurring(g.recurring, txs, g.asOf)
  return {
    accounts: accounts.map(a => ({
      id: a.id, balance: a.balance, pending: calcPendingInstallments(a, txs), available: calcAvailableCredit(a, txs),
    })),
    netWorth: calcNetWorth(accounts),
    netWorthAll: calcNetWorth(withPendingInstallments(accounts, txs)),
    flows: g.months.map(m => ({ month: m, ...calcMonthlyFlow(txs, my(m)) })),
    expenseByCategory: byKey(sumExpenseByKey(posted, t => t.categoryId ?? '')),
    incomeByCategory: byKey(sumIncomeByKey(posted, t => t.categoryId ?? '')),
    budgets: g.months.flatMap(m => g.budgets.map(b => {
      const e = enrichBudget(b, txs, my(m), g.categories)
      return { id: b.id, month: m, spent: e.spent, carryover: e.carryover, limit: e.limit, remaining: e.remaining, status: e.status }
    })),
    deposits: g.deposits.map(d => projectDeposit(d.principal, d, g.asOf)),
    interest: g.interest.map(i => splitInterest(i.amount, i.rate, i.mode)),
    cards: g.cards.map(({ overrides, ...days }) =>
      cardCycles(days, new Map(Object.entries(overrides ?? {})), g.cardRange[0], g.cardRange[1])
        .map(c => `${c.month} ${c.from} ${c.closing} ${c.dueDate ?? '-'} ${c.closingShifted} ${c.dueShifted} ${c.invalid}`)),
    recurring: g.recurring.map((r, i) => ({
      id: r.id, occurrences: recurringOccurrences(r, g.horizon), after: nextDueAfter(r, g.asOf),
      firstId: deterministicUuid(`recur:${r.id}:${r.nextDueDate}`),
      settledNext: settled.recurring[i].nextDueDate, settledPeriods: settled.settled.get(r.id)?.periods ?? 0,
    })),
    activity: g.activity.map(a => activityRowFor(a.table, String(a.next.id), a.prev, a.next, { device: 'iPhone' }, g.asOf, 'k1', 'g1')),
    // Abonelik yenileme takvimi: r2 (Netflix) şablondan, ötekiler son ödemeden
    subscriptions: {
      calendar: ['2026-12', '2027-01', '2027-02'].flatMap(m => subscriptionCalendarMonth(subs, g.recurring, m, g.asOf))
        .map(i => ({ id: i.id, group: i.groupKey, amount: i.amount, amountTry: i.amountTry, kind: i.kind })),
      next: Object.fromEntries([...nextRenewals(subs, g.recurring, g.asOf)].map(([k, i]) => [k, i.date])),
    },
  }
}

describe('ortak kurallar (web = iPhone)', () => {
  it('aynı girdi aynı sonucu verir', async () => {
    await expect(JSON.stringify(compute(), null, 1) + '\n').toMatchFileSnapshot(DIR + 'sonuc.json')
  })
})
