import { describe, it, expect } from 'vitest'
import type { InvestmentTransaction } from '@/types'
import { priceKeyOf, tradePriceFallback, tradeFallbackNote } from './fund-price-fallback'

const tx = (p: Partial<InvestmentTransaction>): InvestmentTransaction => ({
  id: Math.random().toString(36), type: 'buy', asset: 'TEFAS:ZBJ', quantity: 1, pricePerUnit: 1,
  date: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', ...p,
})

describe('son işlem fiyatı yedeği', () => {
  it('fiyat anahtarı: fon → kod, hisse → tam varlık, diğerleri yok', () => {
    expect(priceKeyOf('TEFAS:ZBJ')).toBe('ZBJ')
    expect(priceKeyOf('BIST:THYAO')).toBe('BIST:THYAO')
    expect(priceKeyOf('GOLD_GRAM')).toBeNull()
  })

  it('en son işlemin fiyatını alır, işaretler', () => {
    const out = tradePriceFallback([
      tx({ pricePerUnit: 5.1, date: '2026-09-01' }),
      tx({ type: 'sell', pricePerUnit: 5.43, date: '2026-10-08', createdAt: '2026-10-08T00:00:00Z' }),
      tx({ pricePerUnit: 5.2, date: '2026-10-08', createdAt: '2026-10-07T00:00:00Z' }),
      tx({ pricePerUnit: 9, date: '2026-11-01', deleted_at: '2026-11-02' }),
      tx({ asset: 'BIST:THYAO', pricePerUnit: 250, date: '2026-05-05' }),
      tx({ asset: 'TEFAS:AFA', pricePerUnit: 3 }),
    ], ['TEFAS:ZBJ', 'BIST:THYAO'])
    expect(out.ZBJ).toEqual({ code: 'ZBJ', name: 'ZBJ', price: 5.43, date: '2026-10-08', source: 'trade' })
    expect(out['BIST:THYAO']).toMatchObject({ code: 'THYAO', price: 250, source: 'trade' })
    expect(out.AFA).toBeUndefined()
  })

  it('fiyatı sıfır olan işlem kullanılmaz', () => {
    expect(tradePriceFallback([tx({ pricePerUnit: 0 })], ['TEFAS:ZBJ'])).toEqual({})
  })

  it('not: yalnız tahmini fiyatlar için', () => {
    expect(tradeFallbackNote([{ code: 'ZBJ', name: '', price: 1, date: '2026-10-08' }])).toBeNull()
    expect(tradeFallbackNote([{ code: 'ZBJ', name: '', price: 1, date: '2026-10-08', source: 'trade' }]))
      .toBe('ZBJ güncel fiyatı alınamadı; son işlem fiyatı (8 Eki) kullanılıyor')
    expect(tradeFallbackNote([
      { code: 'ZBJ', name: '', price: 1, date: '2026-10-08', source: 'trade' },
      { code: 'AFA', name: '', price: 1, date: '2026-10-08', source: 'trade' },
    ])).toBe('AFA, ZBJ güncel fiyatı alınamadı; son işlem fiyatları kullanılıyor')
  })
})
