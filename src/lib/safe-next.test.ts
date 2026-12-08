import { describe, expect, it } from 'vitest'
import { safeNext } from './safe-next'

const O = 'https://fintrack.example'

describe('safeNext', () => {
  it('aynı origin yolları geçer', () => {
    expect(safeNext('/reset-password', O)).toBe('/reset-password')
    expect(safeNext('/davet/abc?x=1#y', O)).toBe('/davet/abc?x=1#y')
  })
  it('boş ya da yol olmayan değer varsayılana düşer', () => {
    expect(safeNext(null, O)).toBe('/dashboard')
    expect(safeNext('', O)).toBe('/dashboard')
    expect(safeNext('https://kotu.site', O)).toBe('/dashboard')
    expect(safeNext('javascript:alert(1)', O)).toBe('/dashboard')
  })
  it('başka siteye götüren hileler reddedilir', () => {
    for (const bad of ['//kotu.site', '/\\kotu.site', '/\t/kotu.site', '/\n/kotu.site', '/\r//kotu.site', '/%09/kotu.site'.replace('%09', '\t')]) {
      expect(safeNext(bad, O)).toBe('/dashboard')
    }
  })
  it('kodlanmış sekme yol içinde kalır (origin değişmez)', () => {
    expect(safeNext('/%09/kotu.site', O)).toBe('/%09/kotu.site')
  })
})
