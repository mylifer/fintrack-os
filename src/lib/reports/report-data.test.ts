import { describe, it, expect } from 'vitest'
import {
  buildCategoryData, buildIncomeCategoryData, buildTagExpenseData, buildPeriodComparison, buildCategoryTrendData, FUND_GAIN_SLICE_ID, buildDrilldownSummary,
} from './report-data'
import { format } from 'date-fns'
import type { Transaction } from '@/types'

const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: Math.random().toString(36), type: 'expense', amount: 100, currency: 'TRY', date: '2026-07-10',
  accountId: 'a1', description: 'x', isInstallment: false,
  createdAt: '2026-07-10T00:00:00.000Z', updatedAt: '2026-07-10T00:00:00.000Z',
  ...over,
})
const cats = [{ id: 'c1', name: 'Market', color: '#111' }, { id: 'c2', name: 'Kira', color: '#222' }]

describe('buildCategoryData', () => {
  it('kategori başına toplar, net ≤ 0 kategoriyi atar, büyükten küçüğe sıralar', () => {
    const d = buildCategoryData([
      tx({ categoryId: 'c1', amount: 100 }), tx({ categoryId: 'c2', amount: 300 }),
      tx({ amount: 50 }), tx({ categoryId: 'c3', amount: -20 }),
    ], cats)
    expect(d.map(s => [s.categoryId, s.name, s.amount])).toEqual([['c2', 'Kira', 300], ['c1', 'Market', 100], [null, 'Kategorisiz', 50]])
    expect(d.reduce((s, x) => s + x.percent, 0)).toBeCloseTo(100)
  })
})

describe('buildIncomeCategoryData', () => {
  it('pozitif fon getirisi ayrı dilim olur, yüzdeler yeniden hesaplanır', () => {
    const d = buildIncomeCategoryData([tx({ type: 'income', categoryId: 'c1', amount: 300 })], cats, 100)
    expect(d.map(s => [s.categoryId, s.amount, s.percent])).toEqual([['c1', 300, 75], [FUND_GAIN_SLICE_ID, 100, 25]])
  })
  it('fon getirisi yoksa yalnız kategorili gelir', () => {
    expect(buildIncomeCategoryData([tx({ type: 'income', categoryId: 'c1' })], cats, 0)).toHaveLength(1)
  })
})

describe('buildTagExpenseData', () => {
  it('her etikete tam tutar yazılır, büyük/küçük harf birleştirilir', () => {
    const d = buildTagExpenseData([
      tx({ amount: 100, tags: ['Tatil', 'yemek'] }), tx({ amount: 50, tags: ['tatil'] }), tx({ amount: 70 }),
    ])
    expect(d.map(s => [s.name, s.amount])).toEqual([['Tatil', 150], ['yemek', 100]])
  })
})

describe('buildPeriodComparison', () => {
  it('cari ve önceki dönemi kategori başına karşılaştırır', () => {
    const rows = buildPeriodComparison([
      tx({ categoryId: 'c1', amount: 150, date: '2026-07-05' }),
      tx({ categoryId: 'c1', amount: 100, date: '2026-06-05' }),
      tx({ categoryId: 'c2', amount: 80, date: '2026-06-07' }),
    ], cats, { from: '2026-07-01', to: '2026-07-31' }, 'all', { from: '2026-06-01', to: '2026-06-30' })
    expect(rows.map(r => [r.categoryId, r.current, r.prev, r.pct])).toEqual([['c1', 150, 100, 50], ['c2', 0, 80, -100]])
  })
})

describe('buildCategoryTrendData', () => {
  it('hesap filtresine uyar (karşılaştırma tablosuyla aynı kapsam)', () => {
    const d = format(new Date(), 'yyyy-MM-dd')
    const txs = [
      tx({ categoryId: 'c1', amount: 100, date: d, accountId: 'kart' }),
      tx({ categoryId: 'c1', amount: 40,  date: d, accountId: 'vadesiz' }),
    ]
    expect(buildCategoryTrendData(txs, 'c1').at(-1)!.amount).toBe(140)
    expect(buildCategoryTrendData(txs, 'c1', 'kart').at(-1)!.amount).toBe(100)
  })

  it('kuruş-exact toplar', () => {
    const d = format(new Date(), 'yyyy-MM-dd')
    const txs = [0.1, 0.2].map(amount => tx({ categoryId: 'c1', amount, date: d }))
    expect(buildCategoryTrendData(txs, 'c1').at(-1)!.amount).toBe(0.3)
  })
})

describe('buildDrilldownSummary', () => {
  it('sayı, toplam, kuruşa yuvarlanmış ortalama ve en büyük tutar', () => {
    const s = buildDrilldownSummary([
      tx({ id: 'a', categoryId: 'c1', amount: 10.1, description: 'Bakkal' }),
      tx({ id: 'b', categoryId: 'c1', amount: 0.2, description: 'Simit' }),
      tx({ id: 'c', categoryId: 'c1', amount: 20, description: 'Migros' }),
    ], 'c1')
    expect(s).toEqual({ count: 3, total: 30.3, average: 10.1, largest: { amount: 20, description: 'Migros' } })
  })

  it('bölünmüş işlemde yalnız kategorinin payı sayılır, işlem bir kez', () => {
    const s = buildDrilldownSummary([
      tx({ id: 'a', categoryId: 'c2', amount: 100, description: 'Karışık',
        categorySplits: [{ categoryId: 'c2', amount: 70 }, { categoryId: 'c1', amount: 30 }] }),
      tx({ id: 'b', categoryId: 'c1', amount: 25, description: 'Market' }),
    ], 'c1')
    expect(s).toEqual({ count: 2, total: 55, average: 27.5, largest: { amount: 30, description: 'Karışık' } })
  })

  it('kategorisiz ve boş liste', () => {
    expect(buildDrilldownSummary([tx({ amount: 40 }), tx({ categoryId: 'c1', amount: 9 })], null).total).toBe(40)
    expect(buildDrilldownSummary([], 'c1')).toEqual({ count: 0, total: 0, average: 0, largest: null })
  })
})

describe('buildCategoryTrendData — gelir', () => {
  it('type income yalnız gelirleri toplar', () => {
    const d = format(new Date(), 'yyyy-MM-dd')
    const pts = buildCategoryTrendData([
      tx({ type: 'income', categoryId: 'c1', amount: 500, date: d }),
      tx({ type: 'expense', categoryId: 'c1', amount: 80, date: d }),
    ], 'c1', 'all', 'income')
    expect(pts.at(-1)!.amount).toBe(500)
  })
})
