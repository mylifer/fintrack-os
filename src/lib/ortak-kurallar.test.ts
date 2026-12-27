import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Account, Budget, Category, Person, PriceData, RecurringTransaction, Transaction, Trip } from '@/types'
import { activityRowFor } from '@/lib/sync/activity'
import type { BackupData } from '@/lib/backup-sync'
import type { SyncTable } from '@/lib/sync/engine'
import { buildBankFees } from '@/lib/reports/bank-fees'
import { buildYearSummary } from '@/lib/reports/year-summary'
import { parseQuickEntry, type QuickAccount } from '@/lib/quick-entry'
import { setTripMember, sortTrips, tripSummary } from '@/lib/trips'
import { cardCycles, type CardDays, type CycleOverride } from '@/lib/payments/card-cycles'
import {
  calcAvailableCredit, calcMonthlyFlow, calcNetWorth, calcPendingInstallments, computeTransactionEffect,
  enrichBudget, excludeFuture, sumExpenseByKey, sumIncomeByKey, withPendingInstallments,
} from '@/lib/utils/calculations'
import { projectDeposit, type DepositTerms } from '@/lib/utils/deposit'
import { setBaseRates } from '@/lib/utils/fx'
import { deterministicUuid } from '@/lib/utils/id'
import { collapseInstallments } from '@/lib/utils/installments'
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
  quick: { today: string; accounts: QuickAccount[]; places: string[]; lines: string[] }
  /** Yıl Özeti: ana işlemlere eklenen satırlar, kategoriler ve kişiler */
  year: { years: number[]; people: Person[]; categories: Category[]; transactions: Transaction[] }
  /** Seyahatler: kendi işlemleri ve şablonları */
  trips: {
    trips: Trip[]; recurring: RecurringTransaction[]; transactions: Transaction[]
    changes: { trip: string; tx: string; member: boolean }[]
  }
}
const g = JSON.parse(readFileSync(new URL(DIR + 'girdi.json', import.meta.url), 'utf8')) as Input

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(`${g.asOf}T12:00:00`)); setBaseRates(g.rates) })
afterAll(() => { vi.useRealTimers() })

const byKey = (m: Map<string, number>) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)))

/** Yedek dosyasındaki anahtar → bulut tablosu. iPhone'un klasöre yazdığı kopya sitede
 *  geri yüklenir: yedeğe tablo eklenirse tür denetimi burayı, bu da Swift'i kırar. */
const BACKUP_TABLES: Record<keyof BackupData, SyncTable> = {
  accounts: 'accounts', transactions: 'transactions', categories: 'categories', budgets: 'budgets', debts: 'debts',
  investmentTransactions: 'investment_transactions', people: 'people', recurringTransactions: 'recurring_transactions',
  paymentPlans: 'payment_plans', paymentOccurrences: 'payment_occurrences', savingsGoals: 'savings_goals', trips: 'trips',
  transactionRules: 'transaction_rules', workspaces: 'workspaces',
}

function compute() {
  const txs = g.transactions
  const posted = excludeFuture(txs)
  const accounts = g.accounts.map(a => ({ ...a, balance: addMoney(a.initialBalance ?? 0, computeTransactionEffect(a, posted)) }))
  const my = (m: string) => ({ year: +m.slice(0, 4), month: +m.slice(5) })
  const subs = groupSubscriptions(g.subscriptions)
  const settled = settleRecurring(g.recurring, txs, g.asOf)
  const tripInput = { transactions: collapseInstallments(g.trips.transactions), recurring: g.trips.recurring, asOf: g.asOf }
  const yearTxs = [...txs, ...g.year.transactions], yearCats = [...g.categories, ...g.year.categories]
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
    backup: BACKUP_TABLES,
    quick: g.quick.lines.map(line => ({ line, ...parseQuickEntry(line, g.quick.accounts, g.quick.today, new Set(g.quick.places)) })),
    year: g.year.years.map(y => {
      const s = buildYearSummary(yearTxs, y, { categories: yearCats, people: g.year.people, includeRealizedPnl: true, asOf: g.asOf })
      const fees = buildBankFees(yearTxs, y, { categories: yearCats, accounts, asOf: g.asOf })
      return {
        ...s,
        categories: s.categories.map(({ categoryId, amount, share, change }) => ({ categoryId, amount, share, change })),
        largest: s.largest.map(t => t.id),
        fees: { total: fees.total, kinds: fees.kinds },
      }
    }),
    trips: {
      order: sortTrips(g.trips.trips, g.asOf).map(t => t.id),
      summaries: g.trips.trips.map(t => {
        const s = tripSummary(t, tripInput)
        return { ...s, items: s.items.map(x => x.id), skipped: s.skipped.map(x => [x.tx.id, x.reason]) }
      }),
      changes: g.trips.changes.map(c => setTripMember(
        g.trips.trips.find(t => t.id === c.trip)!, tripInput.transactions.find(t => t.id === c.tx)!, c.member, tripInput,
      )),
    },
  }
}

describe('ortak kurallar (web = iPhone)', () => {
  it('aynı girdi aynı sonucu verir', async () => {
    await expect(JSON.stringify(compute(), null, 1) + '\n').toMatchFileSnapshot(DIR + 'sonuc.json')
  })
})
