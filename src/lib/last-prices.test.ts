import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { PriceData, TefasFundPrice } from '@/types'
import { readLastPrices, writeLastPrices, LAST_PRICES_KEY } from './last-prices'

/* Son bilinen fiyatlar cihazda saklanır: açılışta canlı fiyat gelene kadar
   (çevrimdışında hiç gelmeyebilir) fon 0 TL, dolar 1:1 TL sayılmasın. */

const mem = new Map<string, string>()
beforeEach(() => {
  mem.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v) },
      removeItem: (k: string) => { mem.delete(k) },
    },
  })
})

const PRICES = { usdTry: 43, eurTry: 50, gbpTry: 57, goldGramTry: 5800, updatedAt: 1 } as PriceData
const fund = (code: string, price: number): TefasFundPrice =>
  ({ code, name: code, price, date: '2026-12-09' } as TefasFundPrice)

describe('last-prices', () => {
  it('fiyatlar ve fon fiyatları ayrı ayrı yazılıp birlikte okunur', () => {
    writeLastPrices({ prices: PRICES })
    writeLastPrices({ fundPrices: { AFA: fund('AFA', 2.97) } })
    writeLastPrices({ fundPrices: { 'BIST:THYAO': fund('THYAO', 310) } })
    const last = readLastPrices()!
    expect(last.prices?.usdTry).toBe(43)
    expect(Object.keys(last.fundPrices).sort()).toEqual(['AFA', 'BIST:THYAO'])
  })

  it('başarısız istek (boş alan) eski saklı değeri silmez', () => {
    writeLastPrices({ prices: PRICES, fundPrices: { AFA: fund('AFA', 2.97) } })
    writeLastPrices({ prices: null, fundPrices: {} })
    const last = readLastPrices()!
    expect(last.prices?.usdTry).toBe(43)
    expect(last.fundPrices.AFA.price).toBe(2.97)
  })

  it('bozuk kayıt ve fiyatı 0 olan fon yok sayılır', () => {
    mem.set(LAST_PRICES_KEY, JSON.stringify({ prices: { usdTry: 'x' }, fundPrices: { AFA: { price: 0 }, YAC: fund('YAC', 1.5) } }))
    const last = readLastPrices()!
    expect(last.prices).toBe(null)
    expect(Object.keys(last.fundPrices)).toEqual(['YAC'])
    mem.set(LAST_PRICES_KEY, '{bozuk')
    expect(readLastPrices()).toBe(null)
  })
})
