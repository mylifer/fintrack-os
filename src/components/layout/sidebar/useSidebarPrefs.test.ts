import { describe, it, expect } from 'vitest'
import { applyOrder, moveId } from './useSidebarPrefs'

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

describe('applyOrder', () => {
  it('kayıt yoksa sıra değişmez', () => {
    expect(applyOrder(items, null).map(x => x.id)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('kayıtlı sırayı uygular, yeni öğeler sona kendi sırasıyla gelir', () => {
    expect(applyOrder(items, ['c', 'a']).map(x => x.id)).toEqual(['c', 'a', 'b', 'd'])
  })
  it('silinmiş id yok sayılır', () => {
    expect(applyOrder(items, ['x', 'd', 'b']).map(x => x.id)).toEqual(['d', 'b', 'a', 'c'])
  })
})

describe('moveId', () => {
  it('öne taşır', () => {
    expect(moveId(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('arkaya taşır', () => {
    expect(moveId(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
  })
  it('kendine bırakmak değiştirmez', () => {
    expect(moveId(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
  })
})
