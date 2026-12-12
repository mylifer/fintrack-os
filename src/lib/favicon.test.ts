import { describe, expect, it } from 'vitest'
import { faviconUrl, isFaviconDomain, localLogoUrl } from './favicon'

describe('favicon', () => {
  it('alan adlarını doğrular', () => {
    expect(isFaviconDomain('amazon.com.tr')).toBe(true)
    expect(isFaviconDomain('www.garantibbva.com.tr')).toBe(true)
    expect(isFaviconDomain('localhost')).toBe(false)
    expect(isFaviconDomain('127.0.0.1')).toBe(false)
    expect(isFaviconDomain('evil.com/x')).toBe(false)
    expect(isFaviconDomain('a.com:8080')).toBe(false)
    expect(isFaviconDomain('')).toBe(false)
  })
  it('aynı kökten adres', () => {
    expect(faviconUrl('Amazon.com.tr')).toBe('/api/favicon?domain=amazon.com.tr')
  })
  it('favicon\'u asıl logo olmayan marka uygulamanın kendi dosyasını kullanır', () => {
    expect(faviconUrl('TeraPortfoy.com')).toBe('/fund-logos/teraportfoy.svg')
    expect(localLogoUrl('teraportfoy.com')).toBe('/fund-logos/teraportfoy.svg')
    expect(localLogoUrl('amazon.com.tr')).toBeNull()
  })
})
