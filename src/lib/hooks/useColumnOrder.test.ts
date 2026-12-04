import { describe, expect, it } from 'vitest'
import { moveColumn, reconcileOrder } from './useColumnOrder'

const D = ['tx', 'cat', 'amount', 'bal'] as const

describe('reconcileOrder', () => {
  it('kayıt yoksa varsayılan sıra', () => {
    expect(reconcileOrder([], D)).toEqual(['tx', 'cat', 'amount', 'bal'])
  })
  it('bilinmeyen ve tekrar eden sütunu atar, eksik sütunu varsayılandaki yerine ekler', () => {
    expect(reconcileOrder(['bal', 'eski', 'bal', 'tx'], D)).toEqual(['bal', 'tx', 'cat', 'amount'])
  })
  it('sonradan eklenen sütun, kullanıcı sırasında varsayılan komşusunun arkasına girer', () => {
    const N = ['tx', 'acc', 'cat', 'amount', 'bal'] as const
    expect(reconcileOrder(['cat', 'tx', 'amount', 'bal'], N)).toEqual(['cat', 'tx', 'acc', 'amount', 'bal'])
    expect(reconcileOrder(['cat', 'amount', 'bal'], N)).toEqual(['tx', 'acc', 'cat', 'amount', 'bal'])
  })
})

describe('moveColumn', () => {
  it('hedefin önüne taşır', () => {
    expect(moveColumn([...D], 'bal', 'tx', false)).toEqual(['bal', 'tx', 'cat', 'amount'])
  })
  it('hedefin arkasına taşır', () => {
    expect(moveColumn([...D], 'tx', 'bal', true)).toEqual(['cat', 'amount', 'bal', 'tx'])
  })
  it('kendi üstüne bırakmak sırayı değiştirmez', () => {
    expect(moveColumn([...D], 'cat', 'cat', true)).toEqual([...D])
  })
})
