import { describe, it, expect } from 'vitest'
import { formatCurrencyInputLive, formatPercentNumber, parseCurrencyInput, toRawAmountInput } from './currency'

/** Inputa tek tek yazmayı taklit eder: her tuşta maske önceki değerle çalışır. */
function typeChars(chars: string, start = ''): string {
  let v = start
  for (const ch of chars) v = formatCurrencyInputLive(v + ch, v)
  return v
}

/** Son karakteri silmeyi (Backspace) taklit eder. */
function backspace(v: string): string {
  return formatCurrencyInputLive(v.slice(0, -1), v)
}

const live = (raw: string) => parseCurrencyInput(formatCurrencyInputLive(raw))

describe('formatCurrencyInputLive — yapıştırma / tek seferde giriş', () => {
  it('nokta ondalıklı değerler ondalık kalır', () => {
    expect(formatCurrencyInputLive('1234.56')).toBe('1.234,56')
    expect(live('1234.56')).toBe(1234.56)
    expect(live('12.5')).toBe(12.5)
    expect(live('-1234.5')).toBe(-1234.5)
  })

  it('TR biçimi korunur', () => {
    expect(formatCurrencyInputLive('1.234')).toBe('1.234')
    expect(live('1.234')).toBe(1234)
    expect(formatCurrencyInputLive('1.234,56')).toBe('1.234,56')
    expect(live('1.234,56')).toBe(1234.56)
    expect(live('12.345.678')).toBe(12345678)
    expect(formatCurrencyInputLive('1234567')).toBe('1.234.567')
    expect(formatCurrencyInputLive('1234,567')).toBe('1.234,56')
  })
})

describe('formatCurrencyInputLive — canlı yazma', () => {
  it('rakamlar otomatik gruplanır', () => {
    expect(typeChars('1234567')).toBe('1.234.567')
    expect(typeChars('1234,56')).toBe('1.234,56')
  })

  it('"12.5" yazmak 12,5 olur (125 değil)', () => {
    expect(parseCurrencyInput(typeChars('12.5'))).toBe(12.5)
  })

  it('TR usulü elle noktalı yazım bozulmaz', () => {
    expect(typeChars('1.234')).toBe('1.234')
    expect(typeChars('1.234,56')).toBe('1.234,56')
    expect(parseCurrencyInput(typeChars('1.234,56'))).toBe(1234.56)
  })

  it('gruplu değerden silme binlik noktasını ondalığa çevirmez', () => {
    const v = typeChars('1234')        // "1.234"
    expect(v).toBe('1.234')
    expect(backspace(v)).toBe('123')
    expect(backspace(typeChars('12345'))).toBe('1.234')
  })

  it('nokta ondalıklı değerden silme ondalığı korur', () => {
    const v = typeChars('12.5')
    expect(formatCurrencyInputLive('1.5', v)).toBe('1.5')
    expect(parseCurrencyInput(formatCurrencyInputLive('1.5', v))).toBe(1.5)
  })

  it('eksi işareti korunur', () => {
    expect(typeChars('-1234')).toBe('-1.234')
    expect(formatCurrencyInputLive('-')).toBe('-')
  })
})

// İşlem formunun büyük tutar alanı, taksit ve kategori payı alanları ham biçimi
// ("1234,56") tutar. Eskiden nokta silindiği için "12.50" 1.250 kaydediliyordu.
describe('toRawAmountInput — ham tutar alanları (AmountHero, taksit, pay)', () => {
  const saved = (typed: string) => parseCurrencyInput(toRawAmountInput(typed))
  /** Alana tek tek yazmak: değer her tuşta ham biçimde geri beslenir. */
  const typeRaw = (chars: string) => {
    let v = ''
    for (const ch of chars) v = toRawAmountInput(v + ch)
    return v
  }

  it('nokta-ondalık yutulmaz', () => {
    expect(saved('12.5')).toBe(12.5)
    expect(saved('12.50')).toBe(12.5)
    expect(toRawAmountInput('1234.56')).toBe('1234,56')
    expect(saved('1234.56')).toBe(1234.56)
    expect(saved('0.99')).toBe(0.99)
  })

  it('TR biçimi aynen okunur, binlik noktaları atılır', () => {
    expect(toRawAmountInput('1.234,56')).toBe('1234,56')
    expect(saved('1.234,56')).toBe(1234.56)
    expect(toRawAmountInput('1.234')).toBe('1234')
    expect(toRawAmountInput('1234,56')).toBe('1234,56')
    expect(toRawAmountInput('₺1.234,56')).toBe('1234,56')
  })

  it('tek tek yazmak: nokta-ondalık ve TR usulü noktalı yazım', () => {
    expect(parseCurrencyInput(typeRaw('12.5'))).toBe(12.5)
    expect(parseCurrencyInput(typeRaw('0.99'))).toBe(0.99)
    expect(typeRaw('1234.56')).toBe('1234,56')
    expect(typeRaw('1.234')).toBe('1234')
    expect(typeRaw('1.234,56')).toBe('1234,56')
  })

  it('CurrencyInput ile aynı sonucu verir', () => {
    for (const typed of ['12.5', '12.50', '1234.56', '0.99', '1.234,56', '1.234', '1234,5']) {
      expect(saved(typed)).toBe(parseCurrencyInput(formatCurrencyInputLive(typed)))
    }
  })

  it('işaret ve harfler atılır, boş değer boş kalır', () => {
    expect(saved('-12.5')).toBe(12.5)
    expect(toRawAmountInput('')).toBe('')
    expect(toRawAmountInput('abc')).toBe('')
  })
})

describe('formatPercentNumber', () => {
  it('ondalığı virgülle yazar (tr-TR)', () => {
    expect(formatPercentNumber(0, 1)).toBe('0,0')
    expect(formatPercentNumber(12.345, 2)).toBe('12,35')
    expect(formatPercentNumber(-3.5, 1)).toBe('-3,5')
  })

  it('tam sayı istendiğinde ondalık yazmaz', () => {
    expect(formatPercentNumber(47.4, 0)).toBe('47')
  })

  it('geçersiz sayıyı 0 sayar (arayüzde "NaN%" çıkmasın)', () => {
    expect(formatPercentNumber(Number.NaN, 1)).toBe('0,0')
    expect(formatPercentNumber(Number.POSITIVE_INFINITY, 1)).toBe('0,0')
  })
})
