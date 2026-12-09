import { describe, it, expect } from 'vitest'
import { buildCategoryStories, storyLabels } from './category-stories'
import type { Transaction } from '@/types'

const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: Math.random().toString(36), type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-10',
  accountId: 'a1', description: 'x', isInstallment: false,
  createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
  ...over,
})
const many = (n: number, over: Partial<Transaction>) => Array.from({ length: n }, () => tx(over))
const cats = [
  { id: 'm', name: 'Market', color: '#111' },
  { id: 'r', name: 'Restoran', color: '#222' },
  { id: 'u', name: 'Ulaşım', color: '#333' },
  { id: 'f', name: 'Faturalar', color: '#444' },
]

describe('buildCategoryStories', () => {
  it('daha sık harcama: kez ve ortalama doğru, sebep "more-often"', () => {
    const prev = many(14, { categoryId: 'm', amount: 310 })
    const cur  = many(19, { categoryId: 'm', amount: 355 })
    const [s] = buildCategoryStories(cur, prev, cats)
    expect(s).toMatchObject({
      categoryId: 'm', name: 'Market', prevCount: 14, curCount: 19,
      prevTotal: 4340, curTotal: 6745, delta: 2405, prevAvg: 310, curAvg: 355, reason: 'more-often',
    })
  })

  it('aynı sayıda ama daha pahalı: "bigger-basket"; daha az kez: "less-often"', () => {
    const prev = [...many(4, { categoryId: 'f', amount: 1000 }), ...many(22, { categoryId: 'u', amount: 95 })]
    const cur  = [...many(4, { categoryId: 'f', amount: 1300 }), ...many(15, { categoryId: 'u', amount: 93 })]
    const s = buildCategoryStories(cur, prev, cats)
    expect(s.map(x => [x.name, x.reason])).toEqual([['Faturalar', 'bigger-basket'], ['Ulaşım', 'less-often']])
  })

  it('en büyük mutlak farka göre sıralar ve ilk 3ü verir', () => {
    const prev = [tx({ categoryId: 'm', amount: 100 }), tx({ categoryId: 'r', amount: 100 }), tx({ categoryId: 'u', amount: 900 }), tx({ categoryId: 'f', amount: 100 })]
    const cur  = [tx({ categoryId: 'm', amount: 300 }), tx({ categoryId: 'r', amount: 150 }), tx({ categoryId: 'u', amount: 100 }), tx({ categoryId: 'f', amount: 110 })]
    expect(buildCategoryStories(cur, prev, cats).map(s => s.name)).toEqual(['Ulaşım', 'Market', 'Restoran'])
  })

  it('yeni ve kaybolan kategoriler; 1 ₺ altı fark ve kategorisiz ad', () => {
    const prev = [tx({ categoryId: 'u', amount: 200 }), tx({ categoryId: 'f', amount: 100 })]
    const cur  = [tx({ amount: 500 }), tx({ categoryId: 'f', amount: 100.5 })]
    const s = buildCategoryStories(cur, prev, cats)
    expect(s.map(x => [x.name, x.reason, x.curAvg, x.prevAvg])).toEqual([
      ['Kategorisiz', 'new', 500, null],
      ['Ulaşım', 'gone', null, 200],
    ])
  })

  it('iade kez sayılmaz, toplamdan düşer, ortalamayı küçültmez', () => {
    const prev = many(2, { categoryId: 'm', amount: 100 })
    const cur  = [...many(3, { categoryId: 'm', amount: 100 }), tx({ categoryId: 'm', amount: -50 })]
    const [s] = buildCategoryStories(cur, prev, cats)
    expect(s).toMatchObject({ curCount: 3, curTotal: 250, delta: 50, curAvg: 100, reason: 'more-often' })
  })

  it('yalnız iadesi olan kategori anlatılmaz', () => {
    expect(buildCategoryStories([tx({ categoryId: 'm', amount: -80 })], [], cats)).toEqual([])
  })

  it('yatırım-ikonlu, mutabakat, gelir ve borç tahsilatı satırları dışarıda', () => {
    const cur = [
      tx({ categoryId: 'm', amount: 500, icon: 'trending-up' }),
      tx({ categoryId: 'm', amount: 500, systemKind: 'reconciliation' } as Partial<Transaction>),
      tx({ categoryId: 'm', amount: 500, type: 'income' }),
    ]
    expect(buildCategoryStories(cur, [], cats)).toEqual([])
  })

  it('bölünmüş satır her kategoriye payıyla ve bir kez sayılır; TRY damgası kullanılır', () => {
    const cur = [tx({
      amount: 300, amountTry: 300,
      categorySplits: [{ categoryId: 'm', amount: 200 }, { categoryId: 'r', amount: 100 }],
    } as Partial<Transaction>), tx({ categoryId: 'u', amount: 10, currency: 'USD', amountTry: 420 } as Partial<Transaction>)]
    const s = buildCategoryStories(cur, [], cats)
    expect(s.map(x => [x.name, x.curTotal, x.curCount])).toEqual([['Ulaşım', 420, 1], ['Market', 200, 1], ['Restoran', 100, 1]])
  })

  it('kuruş hassasiyeti: ondalık toplamlarda kayma yok', () => {
    const prev = many(3, { categoryId: 'm', amount: 0.1 })
    const cur  = many(3, { categoryId: 'm', amount: 0.2 }).concat(many(10, { categoryId: 'm', amount: 0.1 }))
    const [s] = buildCategoryStories(cur, prev, cats)
    expect(s.delta).toBe(1.3)
    expect(s.curTotal).toBe(1.6)
  })
})

describe('storyLabels', () => {
  it('tek ay önceki ayla: ay adları ve doğru ek', () => {
    expect(storyLabels({ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-11-01', to: '2026-11-30' }))
      .toEqual({ prevLabel: 'Kasım', curLabel: 'Aralık', when: "Aralık'ta" })
    expect(storyLabels({ from: '2026-09-01', to: '2026-09-30' }, { from: '2026-08-01', to: '2026-08-31' }).when).toBe("Eylül'de")
    expect(storyLabels({ from: '2026-01-01', to: '2026-01-31' }, { from: '2025-12-01', to: '2025-12-31' }).prevLabel).toBe('Aralık')
  })
  it('geçen yılın aynı ayı: kısa ay + yıl', () => {
    expect(storyLabels({ from: '2026-12-01', to: '2026-12-31' }, { from: '2025-12-01', to: '2025-12-31' }))
      .toEqual({ prevLabel: 'Ara 2025', curLabel: 'Ara 2026', when: 'Bu dönemde' })
  })
  it('ay olmayan aralık: genel etiketler', () => {
    expect(storyLabels({ from: '2026-10-01', to: '2026-12-31' }, { from: '2026-07-01', to: '2026-09-30' }))
      .toEqual({ prevLabel: 'Önceki', curLabel: 'Bu dönem', when: 'Bu dönemde' })
    expect(storyLabels({ from: '2026-12-01', to: '2026-12-09' }, { from: '2026-11-22', to: '2026-11-30' }).curLabel).toBe('Bu dönem')
  })
})
