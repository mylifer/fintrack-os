import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { InvestmentTransaction, PriceData, TefasFundPrice } from '@/types'

/* Denetim yatırım #1 — fiyatı gelmeyen fon/hisse net varlıkta 0 TL sayılıyor,
   "geçen aya göre" sahte düşüş (−239.098 ₺) gösteriyordu.
   • Son bilinen fiyatlar cihazda saklanır, açılışta canlı gelene kadar kullanılır.
   • Fiyatı HİÇ bilinmeyen varlık toplamdan çıkar ve `unpriced`'da listelenir. */

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async () => {}, localPatch: async () => {}, softDelete: async () => {}, reconcilingPull: async () => [],
}))
vi.mock('./transactions.store', () => ({ useTransactionStore: { getState: () => ({ transactions: [] }) } }))
vi.mock('./accounts.store', () => ({ useAccountStore: { getState: () => ({ accounts: [] }) } }))
vi.mock('./categories.store', () => ({ useCategoryStore: { getState: () => ({ categories: [] }) } }))
vi.mock('./settings.store', () => ({ getFundTaxConfig: () => ({ enabled: false, defaultRate: 0, rates: {} }) }))

const mem = new Map<string, string>()
beforeEach(() => {
  mem.clear()
  vi.resetModules()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v) },
      removeItem: (k: string) => { mem.delete(k) },
    },
  })
})

const PRICES = { usdTry: 43, eurTry: 50, gbpTry: 57, goldGramTry: 5800, updatedAt: 1 } as PriceData
const AFA: TefasFundPrice = { code: 'AFA', name: 'AFA', price: 2.39, date: '2026-12-09' }

const tx = (p: Partial<InvestmentTransaction>): InvestmentTransaction => ({
  id: crypto.randomUUID(), type: 'buy', asset: 'GOLD_GRAM', quantity: 10, pricePerUnit: 5000,
  date: '2026-10-01', createdAt: '2026-10-01T10:00:00.000Z', ...p,
} as InvestmentTransaction)

const TXS = [
  tx({ asset: 'GOLD_GRAM', quantity: 10, pricePerUnit: 5000 }),
  tx({ asset: 'TEFAS:AFA', quantity: 100_000, pricePerUnit: 2 }),
]

describe('valuePortfolio — fiyatı bilinmeyen varlık 0 sayılmaz', () => {
  it('TEFAS yanıt vermeyince fon toplamdan çıkar ve listelenir', async () => {
    const { computeHoldings, valuePortfolio } = await import('./investment.store')
    const v = valuePortfolio(computeHoldings(TXS, PRICES, {}))
    expect(v.value).toBe(58_000)
    expect(v.unpriced).toEqual(['TEFAS:AFA'])
  })

  it('fiyat varken hepsi toplanır', async () => {
    const { computeHoldings, valuePortfolio } = await import('./investment.store')
    const v = valuePortfolio(computeHoldings(TXS, PRICES, { AFA }))
    expect(v.value).toBe(58_000 + 239_000)
    expect(v.unpriced).toEqual([])
  })
})

describe('son bilinen fiyatlar — cihazda saklanır, açılışta yüklenir', () => {
  it('hydrateLastPrices boş store\'u saklı fiyat ve kurla doldurur', async () => {
    const { writeLastPrices } = await import('@/lib/last-prices')
    writeLastPrices({ prices: PRICES, fundPrices: { AFA } })
    const { useInvestmentStore } = await import('./investment.store')
    const fx = await import('@/lib/utils/fx')
    expect(fx.rateFor('USD')).toBe(null)
    useInvestmentStore.getState().hydrateLastPrices()
    const s = useInvestmentStore.getState()
    expect(s.prices?.usdTry).toBe(43)
    expect(s.fundPrices.AFA.price).toBe(2.39)
    expect(fx.rateFor('USD')).toBe(43)          // okuma/çevirme son bilinen kurla
    expect(fx.baseSnapshot(1, 'USD')).toBe(null) // kalıcı damga yalnız canlı kurla
  })

  it('canlı gelmiş fiyatı saklı eski değer ezmez', async () => {
    const { writeLastPrices } = await import('@/lib/last-prices')
    writeLastPrices({ prices: PRICES, fundPrices: { AFA } })
    const { useInvestmentStore } = await import('./investment.store')
    const live = { ...PRICES, usdTry: 44 }
    useInvestmentStore.setState({ prices: live, fundPrices: { AFA: { ...AFA, price: 2.5 } } })
    useInvestmentStore.getState().hydrateLastPrices()
    expect(useInvestmentStore.getState().prices?.usdTry).toBe(44)
    expect(useInvestmentStore.getState().fundPrices.AFA.price).toBe(2.5)
  })

  it('başarılı fiyat isteği son fiyatları saklar', async () => {
    vi.doMock('@/lib/price-snapshot', () => ({
      readSharedPrices: async () => PRICES,
      writeSharedPrices: async (p: PriceData) => p,
    }))
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503, json: async () => ({}) }))
    const { useInvestmentStore } = await import('./investment.store')
    await useInvestmentStore.getState().fetchPrices()
    const { readLastPrices } = await import('@/lib/last-prices')
    expect(readLastPrices()?.prices?.usdTry).toBe(43)
    vi.doUnmock('@/lib/price-snapshot')
  })
})
