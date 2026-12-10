import { describe, it, expect } from 'vitest'
import { installmentAllowed } from './usePaymentType'

const base = {
  canSubscription: true, sessionEditId: null, isEdit: false, amountSign: 1, hasGroup: false, convertibleTx: false,
}

describe('installmentAllowed — "Taksitli" seçeneği', () => {
  it('yeni artı gider taksitlenebilir', () => {
    expect(installmentAllowed(base)).toBe(true)
  })
  it('yeni eksi kayıt (iade) taksitlenemez', () => {
    expect(installmentAllowed({ ...base, amountSign: -1 })).toBe(false)
  })
  it('düzenlemede grup ya da sonradan taksitlendirilebilir satır gerekir', () => {
    expect(installmentAllowed({ ...base, isEdit: true })).toBe(false)
    expect(installmentAllowed({ ...base, isEdit: true, hasGroup: true })).toBe(true)
    // Eski eksi grup düzenlenirken taksit görünür (kilitli) kalır
    expect(installmentAllowed({ ...base, isEdit: true, hasGroup: true, amountSign: -1 })).toBe(true)
    expect(installmentAllowed({ ...base, isEdit: true, convertibleTx: true })).toBe(true)
  })
  it('gider değilse ya da art arda satırı düzenleniyorsa yok', () => {
    expect(installmentAllowed({ ...base, canSubscription: false })).toBe(false)
    expect(installmentAllowed({ ...base, sessionEditId: 'x' })).toBe(false)
  })
})
