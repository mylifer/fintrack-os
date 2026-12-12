import { describe, it, expect } from 'vitest'
import { exceedsQty, sellLimitAt, findNewOversell, type TimelineTx } from './sell-limit'

/* Denetim #3 — geriye tarihli satışta sınır satış ANINDAKİ miktar; sonraki
   satışlar eksiye düşmemeli. Ocak 10 gr + Mart 10 gr alımda 1 Şubat'a 15 gr
   satış kabul ediliyordu. */
const t = (id: string, type: 'buy' | 'sell', quantity: number, date: string): TimelineTx =>
  ({ id, type, asset: 'GOLD_GRAM', quantity, date, createdAt: `${date}T10:00:00.000Z` })

describe('sellLimitAt — satış tarihindeki eldeki miktar', () => {
  const base = [t('b1', 'buy', 10, '2026-01-10'), t('b2', 'buy', 10, '2026-03-10')]
  const now = '2026-12-10T12:00:00.000Z'

  it("1 Şubat'ta elde 10 gr var, 15 gr satılamaz", () => {
    const lim = sellLimitAt(base, 'GOLD_GRAM', { date: '2026-02-01', createdAt: now })
    expect(lim).toEqual({ held: 10, max: 10 })
    expect(exceedsQty(15, lim.max)).toBe(true)
  })

  it('bugün 20 gr satılabilir', () => {
    expect(sellLimitAt(base, 'GOLD_GRAM', { date: '2026-12-10', createdAt: now })).toEqual({ held: 20, max: 20 })
  })

  it("sonraki satış eksiye düşmesin: Nisan'da 15 gr satılmışsa Şubat'ta en çok 5", () => {
    const txs = [...base, t('s1', 'sell', 15, '2026-04-01')]
    expect(sellLimitAt(txs, 'GOLD_GRAM', { date: '2026-02-01', createdAt: now })).toEqual({ held: 10, max: 5 })
  })

  it('düzenlenen satış kendini saymaz', () => {
    const txs = [...base, t('s1', 'sell', 15, '2026-04-01')]
    expect(sellLimitAt(txs, 'GOLD_GRAM', { date: '2026-04-01', createdAt: '2026-04-01T10:00:00.000Z' }, 's1').max).toBe(20)
  })
})

describe('findNewOversell — alım düzenleme/silmede sonraki satışlar', () => {
  const before = [t('b1', 'buy', 10, '2026-01-10'), t('s1', 'sell', 8, '2026-02-01')]

  it('alım silinince satış aşıma düşer → engel', () => {
    const p = findNewOversell(before, before.filter(x => x.id !== 'b1'), ['GOLD_GRAM'])
    expect(p?.sale.id).toBe('s1')
    expect(p?.held).toBe(0)
  })

  it('alım 5 grama indirilince engel, 8 grama indirilince serbest', () => {
    const edit = (q: number) => before.map(x => x.id === 'b1' ? { ...x, quantity: q } : x)
    expect(findNewOversell(before, edit(5), ['GOLD_GRAM'])?.held).toBe(5)
    expect(findNewOversell(before, edit(8), ['GOLD_GRAM'])).toBe(null)
  })

  it('alım satıştan sonraya taşınınca engel', () => {
    const after = before.map(x => x.id === 'b1' ? { ...x, date: '2026-03-01' } : x)
    expect(findNewOversell(before, after, ['GOLD_GRAM'])?.sale.id).toBe('s1')
  })

  it('eski veride zaten var olan aşım tek başına engel değil (düzeltilebilsin)', () => {
    const broken = [...before, t('s2', 'sell', 5, '2026-03-01')]   // 3 gr eksik
    const fix = broken.map(x => x.id === 's2' ? { ...x, quantity: 3 } : x)
    expect(findNewOversell(broken, fix, ['GOLD_GRAM'])).toBe(null)
    expect(findNewOversell(broken, [...broken], ['GOLD_GRAM'])).toBe(null)
  })
})
