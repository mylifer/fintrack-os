import { describe, it, expect } from 'vitest'
import type { Account, Category, Transaction } from '@/types'
import { installmentEnds } from './installment-ends'
import { simulatePurchase } from './purchase-sim'
import { expectedRefunds, parseExpectedRefund, withExpectedRefund } from './expected-refund'
import { buildBankFees, feeKindOf } from '@/lib/reports/bank-fees'
import { buildYearSummary } from '@/lib/reports/year-summary'

let n = 0
const tx = (o: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-01', accountId: 'a', description: '',
  isInstallment: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '', ...o,
})
const plan = (g: string, amount: number, dates: string[]) => dates.map((date, i) =>
  tx({ amount, date, installGroupId: g, isInstallment: true, installIndex: i + 1, installTotal: dates.length, description: `${g} (${i + 1}/${dates.length})` }))
const acc = (o: Partial<Account>): Account => ({ id: 'a', name: 'Banka', type: 'checking', currency: 'TRY', balance: 10000, initialBalance: 0, isArchived: false, createdAt: '', ...o } as Account)
const asOf = '2026-12-22'

describe('installmentEnds', () => {
  it('bitiş ayına göre gruplar, sonraki ayın rahatlamasını ve kalan yükü verir', () => {
    const r = installmentEnds([
      ...plan('TV', 1000, ['2026-12-10', '2027-01-10', '2027-02-10']),
      ...plan('Koltuk', 500.5, ['2027-01-05', '2027-02-05', '2027-03-05']),
      ...plan('Biten', 900, ['2026-10-10', '2026-11-10']),
    ], asOf)
    expect(r.count).toBe(2)
    expect(r.months.map(m => [m.month, m.reliefMonth, m.relief, m.loadAfter])).toEqual([['2027-02', '2027-03', 1000, 500.5], ['2027-03', '2027-04', 500.5, 0]])
    expect(r.months[0].ends[0]).toMatchObject({ name: 'TV', left: 2, leftTotal: 2000 })
    expect(r.firstLoad).toBe(1500.5)
    expect(r.leftTotal).toBe(3501.5)
  })
})

describe('simulatePurchase', () => {
  const card = acc({ id: 'k', type: 'credit_card', balance: -2000, creditLimit: 20000 })
  const base = { recurring: [], debts: [], prices: null, todayStr: asOf }
  it('kartta limitin tamamı düşer, taksitler ay ay eklenir, kuruş kaybolmaz', () => {
    const s = simulatePurchase({ ...base, accounts: [acc({}), card], account: card, amount: 10000, installments: 3, transactions: plan('TV', 1000, ['2026-12-10', '2027-01-10']).map(t => ({ ...t, accountId: 'k' })) })
    expect(s.amounts.reduce((a, b) => a + Math.round(b * 100), 0)).toBe(1000000)
    expect(s.limit).toEqual({ before: 17000, after: 7000 })
    expect(s.balance).toBeNull()
    expect(s.months.map(m => [m.month, m.current])).toEqual([['2026-12', 1000], ['2027-01', 1000], ['2027-02', 0]])
    expect(Math.round((s.end.before - s.end.after) * 100)).toBe(1000000)
  })
  it('hesaptan peşin: bakiye düşer, eksiye düşme tarihi bulunur; girdiler değişmez', () => {
    const a = acc({})
    const s = simulatePurchase({ ...base, accounts: [a], account: a, amount: 12000, installments: 1, transactions: [] })
    expect(s.balance).toEqual({ before: 10000, after: -2000 })
    expect(s.shortfall.before).toBeNull()
    expect(s.lowest.after).toBe(-2000)
    expect(a.balance).toBe(10000)
  })
})

describe('bankalara ödenenler', () => {
  const o = { bankCategory: false, card: false }
  it('banka masrafını tanır; muhasebe ücreti ve apartman aidatını saymaz', () => {
    const k = (description: string, x = o, merchant?: string) => feeKindOf({ description, merchant }, x)
    expect(k('Gecikme Faizi')).toBe('interest')
    expect(k('Dönem Faizi')).toBe('interest')
    expect(k('KKDF + BSMV')).toBe('tax')
    expect(k('Kredi Kartı Aidatı')).toBe('card')
    expect(k('Kart Aidatı')).toBe('card')
    expect(k('EFT Ücreti')).toBe('service')
    expect(k('MKK komisyonu', o, 'MKK komisyonu')).toBe('service')
    expect(k('Yıllık Üyelik Ücreti', { bankCategory: false, card: true })).toBe('card')
    for (const d of ['Muhasebe ücreti', 'Daire 17 Aidat Ödemesi', 'Aidat', 'Stopaj', 'Kargo ücreti', 'Yıllık Üyelik Ücreti', 'Spor salonu üyelik aidatı']) expect(k(d)).toBeNull()
    expect(k('Muhtelif', { bankCategory: true, card: false })).toBe('service')
  })
  it('yıl, tür, hesap ve ay toplamları; iade düşer, geçen yıl aynı güne kadar', () => {
    const categories = [{ id: 'b', name: 'Banka Giderleri', scope: 'expense' }] as Category[]
    const r = buildBankFees([
      tx({ description: 'Kart Aidatı', amount: 900, date: '2026-03-05', accountId: 'k' }),
      tx({ description: 'Kart Aidatı iadesi', amount: -400, date: '2026-04-05', accountId: 'k' }),
      tx({ description: 'Bir şey', categoryId: 'b', amount: 50.25, date: '2026-04-09' }),
      tx({ description: 'Gecikme Faizi', amount: 70, date: '2025-05-01' }),
      tx({ description: 'Gecikme Faizi', amount: 999, date: '2025-12-30' }),
      tx({ description: 'Market', amount: 5000, date: '2026-05-01' }),
    ], 2026, { categories, accounts: [{ id: 'k', type: 'credit_card' }], asOf })
    expect(r.total).toBe(550.25)
    expect(r.prevTotal).toBe(70)
    expect(r.kinds).toEqual([{ kind: 'card', amount: 500 }, { kind: 'service', amount: 50.25 }])
    expect(r.accounts[0]).toEqual({ accountId: 'k', amount: 500 })
    expect(r.months[3]).toBe(-349.75)
    expect(r.years).toEqual([2026, 2025])
  })
})

describe('buildYearSummary', () => {
  const run = (t: Transaction[], year = 2026) => buildYearSummary(t, year, { categories: [{ id: 'm', name: 'Market', color: '#111' }], people: [{ id: 'p', name: 'Migros' }], includeRealizedPnl: false, asOf })
  it('toplamlar, en pahalı ay, yerler ve geçen yılla kıyas', () => {
    const s = run([
      tx({ type: 'income', amount: 10000, date: '2026-01-15' }), tx({ type: 'income', amount: 10000, date: '2026-02-15' }),
      tx({ amount: 3000, date: '2026-01-20', categoryId: 'm', recipientId: 'p' }), tx({ amount: 4000, date: '2026-02-20', categoryId: 'm', merchant: 'migros' }),
      tx({ amount: 2000, date: '2025-02-20', categoryId: 'm' }), tx({ amount: 9999, date: '2025-12-30', categoryId: 'm' }),
      tx({ amount: 777, date: '2026-12-28' }),
    ])
    expect(s.current).toMatchObject({ income: 20000, expense: 7000, net: 13000, savingsRate: 65 })
    expect(s.previous).toMatchObject({ expense: 2000 })
    expect(s.topMonth).toEqual({ month: '2026-02', expense: 4000 })
    expect(s.bestMonth).toEqual({ month: '2026-01', net: 7000 })
    expect(s.places).toEqual([{ key: 'migros', name: 'Migros', amount: 7000, count: 2 }])
    expect(s.categories[0]).toMatchObject({ name: 'Market', amount: 7000, change: 250 })
  })
  it('geçen yıl kaydı yoksa kıyas yok; kayıt ortada başladıysa ortalama o aydan', () => {
    const s = run([tx({ amount: 600, date: '2026-11-05' }), tx({ amount: 600, date: '2026-12-05' })])
    expect(s.previous).toBeNull()
    expect(s.avgExpense).toBe(600)
  })
})

describe('beklenen iade', () => {
  const mark = (since: string, amount: number, notes?: string) => withExpectedRefund(notes, { since, amount })
  it('nota yazılır, okunur, kaldırılır; öteki not korunur', () => {
    const w = mark('2026-12-01', 1250.5, 'Kargoya verdim')
    expect(w).toBe('Kargoya verdim\nİade bekleniyor: 01.12.2026 · 1.250,50')
    expect(parseExpectedRefund(w)).toEqual({ since: '2026-12-01', amount: 1250.5 })
    expect(withExpectedRefund(w, { since: '2026-12-05', amount: 10 }).match(/İade/g)).toHaveLength(1)
    expect(withExpectedRefund(w, null)).toBe('Kargoya verdim')
  })
  it('iade gelince kapanır; kısmi iadede kalan sürer; 14 gün sonra gecikmiş', () => {
    const buy = tx({ id: 'b', amount: 1000, date: '2026-11-20', merchant: 'Trendyol', notes: mark('2026-12-05', 1000) })
    expect(expectedRefunds([buy], asOf)[0]).toMatchObject({ remaining: 1000, days: 17, late: true })
    const part = tx({ amount: -300, refundOfId: 'b', date: '2026-12-10', createdAt: '2026-12-10' })
    expect(expectedRefunds([buy, part], asOf)[0]).toMatchObject({ received: 300, remaining: 700 })
    // Kalan tutar bağsız ama aynı işyerinden gelirse de kapanır
    const rest = tx({ amount: -700, merchant: 'Trendyol', date: '2026-12-12', createdAt: '2026-12-12' })
    expect(expectedRefunds([buy, part, rest], asOf)).toEqual([])
    // İşaretlemeden önce girilmiş ya da başka işyerinden iade sayılmaz
    const old = tx({ amount: -1000, merchant: 'Trendyol', createdAt: '2026-11-30' })
    const other = tx({ amount: -1000, merchant: 'Başka', createdAt: '2026-12-10' })
    expect(expectedRefunds([buy, old, other], asOf)).toHaveLength(1)
  })
  it('taksitli alımda grubun herhangi bir satırına bağlı iade sayılır; bir iade iki beklentiyi kapatmaz', () => {
    const g = plan('TV', 500, ['2026-12-01', '2027-01-01'])
    g[0].notes = mark('2026-12-02', 1000)
    expect(expectedRefunds([...g, tx({ amount: -1000, refundOfId: g[1].id, createdAt: '2026-12-10' })], asOf)).toEqual([])
    const two = [1, 2].map(() => tx({ amount: 90, merchant: 'X', notes: mark('2026-12-02', 90) }))
    expect(expectedRefunds([...two, tx({ amount: -90, merchant: 'X', createdAt: '2026-12-10' })], asOf)).toHaveLength(1)
  })
})
