import { describe, it, expect } from 'vitest'
import type { Account, Transaction } from '@/types'
import {
  computeFinancialHealth, monthlyAverages, liquidCash, concentrationKey, completeMonthsBefore,
  RUNWAY_TARGET_MONTHS, MAX_SINGLE_ASSET_PCT,
} from './financial-health'

const acc = (id: string, type: Account['type'], balance: number, extra: Partial<Account> = {}): Account => ({
  id, name: id, type, currency: 'TRY', balance, initialBalance: 0, color: '#000',
  isArchived: false, createdAt: '2026-01-01', ...extra,
} as Account)

const tx = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: crypto.randomUUID(), type: 'expense', amount, amountTry: amount, currency: 'TRY',
  accountId: 'nakit', categoryId: 'c', description: 'x', date, createdAt: '', updatedAt: '', ...extra,
} as Transaction)

const health = (over: Partial<Parameters<typeof computeFinancialHealth>[0]> = {}) =>
  computeFinancialHealth({ cash: 0, monthlyIncome: 0, monthlyExpense: 0, holdings: [], ...over })

/* ── erişilebilir nakit ──────────────────────────────────────────────────── */

describe('liquidCash', () => {
  it('yalnız nakit/vadesiz/vadeli hesapları sayar', () => {
    expect(liquidCash([
      acc('nakit',   'cash',        10_000),
      acc('vadesiz', 'checking',    50_000),
      acc('vadeli',  'savings',    100_000),
      acc('kart',    'credit_card', -30_000),
      acc('kredi',   'loan',       -200_000),
      acc('yatirim', 'investment',  70_000),
    ])).toBe(160_000)
  })

  it('arşivli hesabı saymaz, eksi vadesiz bakiyeyi düşer', () => {
    expect(liquidCash([
      acc('vadesiz', 'checking',  50_000),
      acc('eksi',    'checking',  -5_000),
      acc('eski',    'checking', 999_000, { isArchived: true }),
    ])).toBe(45_000)
  })

  it('yabancı para bakiyesini kurla çevirir', () => {
    const prices = { usdTry: 48, eurTry: 52, gbpTry: 60, goldGramTry: 0 } as never
    expect(liquidCash([acc('usd', 'checking', 1_000, { currency: 'USD' })], prices)).toBe(48_000)
  })
})

/* ── tam ay penceresi ────────────────────────────────────────────────────── */

describe('completeMonthsBefore', () => {
  it('içinde bulunulan ayı dışarıda bırakır', () => {
    expect(completeMonthsBefore('2026-12-10', 3)).toEqual([
      { year: 2026, month: 9 }, { year: 2026, month: 10 }, { year: 2026, month: 11 },
    ])
  })

  it('yıl başında önceki yıla taşar', () => {
    expect(completeMonthsBefore('2027-01-05', 3)).toEqual([
      { year: 2026, month: 10 }, { year: 2026, month: 11 }, { year: 2026, month: 12 },
    ])
  })
})

/* ── aylık ortalama ──────────────────────────────────────────────────────── */

describe('monthlyAverages', () => {
  const accounts = [acc('nakit', 'checking', 0), acc('kart', 'credit_card', 0)]

  it('son 3 tam ayın gelir/giderini ortalar, içinde bulunulan ayı saymaz', () => {
    const txs = [
      tx('2026-09-05', 30_000), tx('2026-10-05', 60_000), tx('2026-11-05', 90_000),
      tx('2026-12-05', 999_999),                                   // içinde bulunulan ay: hariç
      tx('2026-10-28', 120_000, { type: 'income' }),
    ]
    const a = monthlyAverages(txs, accounts, 3, '2026-12-10')
    expect(a.expense).toBe(60_000)   // (30 + 60 + 90) / 3
    expect(a.income).toBe(40_000)    // 120 / 3
    expect(a.months).toBe(3)
  })

  it('kart ödemesini iki bacağıyla birlikte akıştan düşer', () => {
    // Gerçek kalıp: kart dışı hesaptan gider + kartın kendi hesabına gelir.
    const txs = [
      tx('2026-11-03', 10_000),                                                        // gerçek harcama (kartta)
      tx('2026-11-20', 10_000, { description: 'Kredi Kartı Ödemesi' }),                 // gider bacağı
      tx('2026-11-20', 10_000, { type: 'income', accountId: 'kart', description: 'Kredi Kartı Ödemesi' }),
    ]
    const a = monthlyAverages(txs, accounts, 1, '2026-12-10')
    expect(a.expense).toBe(10_000)   // yalnız gerçek harcama
    expect(a.income).toBe(0)         // karta giren para gelir değildir
  })

  it('taksitli alımı satın alma ayına toplu yazar', () => {
    const group = 'g1'
    const txs = [1, 2, 3].map(i => tx(`2026-${String(8 + i).padStart(2, '0')}-10`, 1_000, {
      isInstallment: true, installGroupId: group, installIndex: i, installTotal: 3,
      description: 'IKEA', accountId: 'kart',
    }))
    // 3 taksit de Eylül'e (ilk taksit ayı) toplanır → Eylül 3.000, Ekim/Kasım 0
    const a = monthlyAverages(txs, accounts, 3, '2026-12-10')
    expect(a.expense).toBe(1_000)    // 3.000 / 3 ay
  })

  it('gerçekleşen yatırım kâr/zararını yaşam giderine saymaz', () => {
    // Tek bir fon satışındaki zarar ayın giderini on katına çıkarıp özgürlük
    // ayını anlamsız kılıyordu (Eylül 2026: 1,65 milyon ₺ "Satış Zararı").
    const txs = [
      tx('2026-11-05', 30_000),
      tx('2026-11-16', 953_041, { icon: 'trending-down', description: 'TP2 Satış Zararı' }),
      tx('2026-11-16', 9_006,   { icon: 'trending-down', description: 'TP2 Satış Stopajı' }),
      tx('2026-11-09', 51_463,  { type: 'income', icon: 'trending-up', description: 'TP2 Satış Kârı' }),
    ]
    const a = monthlyAverages(txs, accounts, 1, '2026-12-10')
    expect(a.expense).toBe(30_000)
    expect(a.income).toBe(0)
  })

  it('veri yoksa sıfır döner', () => {
    expect(monthlyAverages([], accounts, 3, '2026-12-10')).toEqual({ income: 0, expense: 0, months: 3 })
  })
})

/* ── özgürlük ayı ────────────────────────────────────────────────────────── */

describe('özgürlük ayı', () => {
  it('nakdi aylık gidere böler', () => {
    const r = health({ cash: 1_370_691, monthlyExpense: 257_398 }).runway
    expect(r.months).toBeCloseTo(5.325, 2)
    expect(r.target).toBe(RUNWAY_TARGET_MONTHS)
  })

  it('hedefe kalan nakdi söyler', () => {
    const r = health({ cash: 100_000, monthlyExpense: 25_000 }).runway  // 4 ay, hedef 6
    expect(r.shortfall).toBe(50_000)
    expect(r.status).toBe('warn')
  })

  it('hedefin yarısının altı kötü, hedef üstü iyi', () => {
    expect(health({ cash: 50_000,  monthlyExpense: 25_000 }).runway.status).toBe('bad')   // 2 ay
    expect(health({ cash: 150_000, monthlyExpense: 25_000 }).runway.status).toBe('ok')    // 6 ay
    expect(health({ cash: 150_000, monthlyExpense: 25_000 }).runway.shortfall).toBe(0)
  })

  it('gider yoksa hesaplanamaz, uyarı da üretmez', () => {
    const r = health({ cash: 10_000, monthlyExpense: 0 }).runway
    expect(r.months).toBeNull()
    expect(r.status).toBe('ok')
  })
})

/* ── tasarruf oranı ──────────────────────────────────────────────────────── */

describe('tasarruf oranı', () => {
  it('açığı ve nakdin biteceği ayı hesaplar', () => {
    const s = health({ cash: 1_370_691, monthlyIncome: 161_000, monthlyExpense: 257_398 }).savings
    expect(s.net).toBe(-96_398)
    expect(s.rate).toBeCloseTo(-59.87, 1)
    expect(s.monthsToZero).toBeCloseTo(14.2, 1)
    expect(s.status).toBe('bad')
  })

  it('fazla varsa monthsToZero yok', () => {
    const s = health({ cash: 100_000, monthlyIncome: 50_000, monthlyExpense: 30_000 }).savings
    expect(s.net).toBe(20_000)
    expect(s.rate).toBe(40)
    expect(s.monthsToZero).toBeNull()
    expect(s.status).toBe('ok')
  })

  it('%10 altı tasarruf uyarı verir', () => {
    expect(health({ monthlyIncome: 100_000, monthlyExpense: 95_000 }).savings.status).toBe('warn')
  })

  it('gelir yoksa oran null', () => {
    expect(health({ monthlyExpense: 1_000 }).savings.rate).toBeNull()
  })
})

/* ── yoğunlaşma ──────────────────────────────────────────────────────────── */

describe('concentrationKey', () => {
  it('altın türlerini tek varlıkta birleştirir', () => {
    expect(concentrationKey('GOLD_QUARTER')).toBe('Altın')
    expect(concentrationKey('GOLD_BRACELET')).toBe('Altın')
  })

  it('fon kodunu TEFAS önekinden ayırır', () => {
    expect(concentrationKey('TEFAS:ZBJ')).toBe('ZBJ')
  })

  it('döviz kodunu olduğu gibi bırakır', () => {
    expect(concentrationKey('USD')).toBe('USD')
  })
})

describe('yoğunlaşma', () => {
  it('en büyük tek varlığın nakit dahil servete oranını verir', () => {
    const c = health({
      cash: 1_370_691,
      holdings: [
        { asset: 'TEFAS:ZBJ',    currentValue: 5_481_336 },
        { asset: 'GOLD_BRACELET', currentValue: 438_891 },
        { asset: 'GOLD_QUARTER',  currentValue: 303_317 },
        { asset: 'USD',           currentValue: 37_624 },
      ],
    }).concentration
    expect(c.label).toBe('ZBJ')
    expect(c.pct).toBeCloseTo(71.8, 1)
    expect(c.limit).toBeCloseTo(763_186, 0)
    expect(c.status).toBe('bad')
  })

  it('altın parçaları toplanınca en büyük varlık olabilir', () => {
    const c = health({
      cash: 0,
      holdings: [
        { asset: 'TEFAS:ZBJ',     currentValue: 400 },
        { asset: 'GOLD_QUARTER',  currentValue: 300 },
        { asset: 'GOLD_HALF',     currentValue: 300 },
      ],
    }).concentration
    expect(c.label).toBe('Altın')
    expect(c.value).toBe(600)
    expect(c.pct).toBe(60)
  })

  it('sınırın altı iyi, iki katına kadar uyarı', () => {
    // En büyük kalem `big`; kalanı eşit parçalara bölünür ki o kalem en büyük kalsın.
    const mk = (big: number) => health({
      cash: 0,
      holdings: [
        { asset: 'TEFAS:AAA', currentValue: big },
        ...Array.from({ length: 20 }, (_, i) => ({ asset: `TEFAS:F${i}` as never, currentValue: (100 - big) / 20 })),
      ],
    }).concentration
    expect(mk(10).status).toBe('ok')     // %10 — sınırda
    expect(mk(15).status).toBe('warn')   // %15
    expect(mk(25).status).toBe('bad')    // %25 > %20
    expect(MAX_SINGLE_ASSET_PCT).toBe(10)
  })

  it('yatırım yoksa null, uyarı üretmez', () => {
    const c = health({ cash: 5_000 }).concentration
    expect(c.pct).toBeNull()
    expect(c.label).toBeNull()
    expect(c.status).toBe('ok')
  })

  it('değeri sıfır veya eksi olan kalemi saymaz', () => {
    const c = health({ cash: 0, holdings: [{ asset: 'TEFAS:AAA', currentValue: 100 }, { asset: 'TEFAS:BBB', currentValue: 0 }] }).concentration
    expect(c.investable).toBe(100)
    expect(c.pct).toBe(100)
  })
})

/* ── uyarı sayısı ────────────────────────────────────────────────────────── */

describe('uyarı sayısı', () => {
  it('üç gösterge de bozuksa 3', () => {
    const h = health({
      cash: 50_000, monthlyIncome: 100_000, monthlyExpense: 200_000,
      holdings: [{ asset: 'TEFAS:ZBJ', currentValue: 1_000_000 }],
    })
    expect(h.warnings).toBe(3)
  })

  it('her şey yolundaysa 0', () => {
    const h = health({
      cash: 600_000, monthlyIncome: 200_000, monthlyExpense: 100_000,
      holdings: Array.from({ length: 10 }, (_, i) => ({ asset: `TEFAS:F${i}` as never, currentValue: 100_000 })),
    })
    expect(h.warnings).toBe(0)
  })
})
