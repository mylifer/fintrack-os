import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fetchPriceHistory, readSeries, seriesKey } from './price-history-cache'

/* TEFAS (ya da başka fiyat kaynağı) kapalıyken geçmiş seri cihazda saklanandan
   gelir: grafikler "Veri alınamadı" demez, getiriler sıfırlanmaz (12 Ara 2026). */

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

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const URL1 = '/api/prices/history?asset=TEFAS&code=TP2&from=2026-11-01'

describe('price-history-cache', () => {
  it('seri anahtarı varlık + kod; başlangıç tarihi anahtara girmez', () => {
    expect(seriesKey(URL1)).toBe('TEFAS|TP2')
    expect(seriesKey('/api/prices/history?asset=USD&from=2026-01-01')).toBe('USD|')
  })

  it('başarılı seri saklanır; kaynak düşünce saklanan seri başlangıçtan kırpılıp döner', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok([{ date: '2026-11-02', price: 2.8 }, { date: '2026-11-03', price: 2.85 }])))
    const first = await (await fetchPriceHistory(URL1)).json()
    expect(first).toHaveLength(2)
    expect(readSeries('TEFAS|TP2')).toHaveLength(2)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{"error":"Fon verisi alınamadı"}', { status: 502 })))
    const res = await fetchPriceHistory('/api/prices/history?asset=TEFAS&code=TP2&from=2026-11-03')
    expect(res.ok).toBe(true)
    expect(res.headers.get('X-Price-History')).toBe('cached')
    expect(await res.json()).toEqual([{ date: '2026-11-03', price: 2.85 }])
  })

  it('ağ hatasında da saklanan seri döner; saklı yoksa hata aynen geçer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(fetchPriceHistory(URL1)).rejects.toThrow('offline')
    mem.set('fintrack:price-hist:TEFAS|TP2', JSON.stringify([['2026-11-05', 2.9]]))
    expect(await (await fetchPriceHistory(URL1)).json()).toEqual([{ date: '2026-11-05', price: 2.9 }])
  })

  it('iptal edilen istek saklı seriye düşmez', async () => {
    mem.set('fintrack:price-hist:TEFAS|TP2', JSON.stringify([['2026-11-05', 2.9]]))
    const ctrl = new AbortController(); ctrl.abort()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('aborted', 'AbortError')))
    await expect(fetchPriceHistory(URL1, { signal: ctrl.signal })).rejects.toThrow('aborted')
  })

  it('yeni gelen noktalar saklı seriyle tarih bazında birleşir, aynı gün yenisi kazanır', async () => {
    mem.set('fintrack:price-hist:TEFAS|TP2', JSON.stringify([['2026-10-01', 2.5], ['2026-11-02', 2.7]]))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok([{ date: '2026-11-02', price: 2.8 }])))
    await fetchPriceHistory(URL1)
    expect(readSeries('TEFAS|TP2')).toEqual([{ date: '2026-10-01', price: 2.5 }, { date: '2026-11-02', price: 2.8 }])
  })

  it('boş seri gelirse saklanan kullanılır', async () => {
    mem.set('fintrack:price-hist:USD|', JSON.stringify([['2026-11-05', 42]]))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok([])))
    expect(await (await fetchPriceHistory('/api/prices/history?asset=USD&from=2026-11-01')).json()).toEqual([{ date: '2026-11-05', price: 42 }])
  })
})
