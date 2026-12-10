import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Account, PriceData } from '@/types'

/* Denetim para #4 / yatırım #4 — kur yokken döviz bakiyesi net varlığa ham
   sayıyla (1:1 TL) giriyordu: 50.000 ₺ + 10.000 $ + 2.000 € → 62.000 ₺.
   Artık kuru hiç bilinmeyen hesap toplamdan çıkar ve listelenir; cihazda
   saklı son bilinen kur varsa onunla değerlenir. */

const acc = (p: Partial<Account>): Account => ({
  id: crypto.randomUUID(), name: 'H', type: 'checking', currency: 'TRY', balance: 0, initialBalance: 0,
  color: '#000', isArchived: false, createdAt: '2026-01-01T00:00:00.000Z', ...p,
} as Account)

const ACCOUNTS = [
  acc({ currency: 'TRY', balance: 50_000 }),
  acc({ currency: 'USD', balance: 10_000 }),
  acc({ currency: 'EUR', balance: 2_000 }),
]
const PRICES = { usdTry: 43, eurTry: 50, gbpTry: 57, goldGramTry: 5800, updatedAt: 0 } as PriceData

async function fresh() {
  vi.resetModules()   // fx modülünün kurları sıfırlansın
  const fx = await import('./fx')
  const calc = await import('./calculations')
  const val = await import('./valuation')
  return { fx, calc, val }
}

describe('calcNetWorth — kuru bilinmeyen döviz hesabı', () => {
  beforeEach(() => { vi.resetModules() })

  it('hiç kur yokken döviz hesabı ham sayıyla toplanmaz', async () => {
    const { calc, val } = await fresh()
    expect(calc.calcNetWorth(ACCOUNTS, null)).toBe(50_000)   // eskiden 62.000
    expect(calc.calcTotalAssets(ACCOUNTS, null)).toBe(50_000)
    expect(val.unvaluedCurrencies(ACCOUNTS, null)).toEqual(['EUR', 'USD'])
  })

  it('fiyat seti verilince onunla değerlenir', async () => {
    const { calc, val } = await fresh()
    expect(calc.calcNetWorth(ACCOUNTS, PRICES)).toBe(50_000 + 430_000 + 100_000)
    expect(val.unvaluedCurrencies(ACCOUNTS, PRICES)).toEqual([])
  })

  it('cihazda saklı son bilinen kur, fiyat seti yokken de kullanılır', async () => {
    const { fx, calc, val } = await fresh()
    fx.setCachedBaseRates(PRICES)
    expect(calc.calcNetWorth(ACCOUNTS, null)).toBe(580_000)
    expect(val.unvaluedCurrencies(ACCOUNTS, null)).toEqual([])
  })

  it('bakiyesi sıfır ya da arşivli hesap "kur bekleniyor" diye listelenmez', async () => {
    const { val } = await fresh()
    expect(val.unvaluedCurrencies([
      acc({ currency: 'USD', balance: 0 }),
      acc({ currency: 'GBP', balance: 5, isArchived: true }),
    ], null)).toEqual([])
  })
})

describe('son bilinen kur kalıcı damgaya yazılmaz', () => {
  it('rateFor son bilinen kuru verir, baseSnapshot yalnız canlı kurla damgalar', async () => {
    const { fx } = await fresh()
    fx.setCachedBaseRates(PRICES)
    expect(fx.rateFor('USD')).toBe(43)
    expect(fx.toBaseTry(100, 'USD')).toBe(4300)
    expect(fx.liveRateFor('USD')).toBe(null)
    expect(fx.baseSnapshot(100, 'USD')).toBe(null)
    fx.setBaseRates({ ...PRICES, usdTry: 44 })
    expect(fx.rateFor('USD')).toBe(44)          // canlı önceliklidir
    expect(fx.baseSnapshot(100, 'USD')).toBe(4400)
  })

  it('assertRates kur yokken MissingRateError fırlatır (Türkçe, sen dili)', async () => {
    const { fx } = await fresh()
    expect(() => fx.assertRates('TRY')).not.toThrow()
    expect(() => fx.assertRates('USD')).toThrow(fx.MissingRateError)
    expect(() => fx.assertRates('USD')).toThrow(/USD kuru henüz yüklenmedi.*yeniden dene/)
  })
})

describe('valuationGapLabel', () => {
  it('varlık ve kuru tek cümlede söyler', async () => {
    const { val } = await fresh()
    expect(val.valuationGapLabel(['AFA'], [])).toBe('AFA fiyatı bekleniyor')
    expect(val.valuationGapLabel([], ['USD', 'EUR'])).toBe('USD ve EUR kuru bekleniyor')
    expect(val.valuationGapLabel(['AFA', 'YAC'], ['USD'])).toBe('AFA ve YAC fiyatı ve USD kuru bekleniyor')
    expect(val.valuationGapLabel(['A', 'B', 'C', 'D'], [])).toBe('4 varlığın fiyatı bekleniyor')
    expect(val.valuationGapLabel([], [])).toBe(null)
  })
})
