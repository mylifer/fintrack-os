import { describe, expect, it } from 'vitest'
import { assetLogoDomain, foldTr, fundManagerDomain } from './assetLogos'

describe('assetLogos', () => {
  it('Türkçe harfleri sadeleştirir', () => {
    expect(foldTr('İŞ PORTFÖY ÇOKLU')).toBe('is portfoy coklu')
  })
  it('fon adından portföy şirketini bulur', () => {
    expect(fundManagerDomain('TACİRLER PORTFÖY PARA PİYASASI (TL) FONU')).toBe('tacirler.com.tr')
    expect(fundManagerDomain('AK PORTFÖY ALTIN FONU')).toBe('akportfoy.com.tr')
    expect(fundManagerDomain('İŞ PORTFÖY BIST TEKNOLOJİ FONU')).toBe('isportfoy.com.tr')
    expect(fundManagerDomain('GARANTİ PORTFÖY ALTIN FONU')).toBe('garantibbvaportfoy.com.tr')
    expect(fundManagerDomain('BİLİNMEYEN PORTFÖY FONU')).toBeNull()
    expect(fundManagerDomain(undefined)).toBeNull()
  })
  it('"ak portföy" başka bir şirketin içinden eşleşmez', () => {
    expect(fundManagerDomain('RAK PORTFÖY FONU')).toBeNull()
  })
  it('varlık anahtarına göre alan adı', () => {
    expect(assetLogoDomain('TEFAS:TP2', 'TERA PORTFÖY PARA PİYASASI FONU')).toBe('teraportfoy.com')
    // Ad gelmezse koddan; ayrık yazılmış "Ö" de tanınır
    expect(assetLogoDomain('TEFAS:TP2', null)).toBe('teraportfoy.com')
    expect(assetLogoDomain('TEFAS:THF')).toBe('teraportfoy.com')
    expect(assetLogoDomain('TEFAS:ZZZ')).toBeNull()
    // Kodu bilinen fon eski adla (Tacirler) gelse de Tera logosu
    expect(assetLogoDomain('TEFAS:TP2', 'TACİRLER PORTFÖY PARA PİYASASI FONU')).toBe('teraportfoy.com')
    expect(assetLogoDomain('TEFAS:XYZ', 'TERA PORTFO\u0308Y HİSSE FONU')).toBe('teraportfoy.com')
    expect(assetLogoDomain('BIST:THYAO')).toBe('turkishairlines.com')
    expect(assetLogoDomain('BIST:XXXXX')).toBeNull()
    expect(assetLogoDomain('CRYPTO:BTC')).toBe('bitcoin.org')
    expect(assetLogoDomain('CRYPTO:ETHUSDT')).toBe('ethereum.org')
    expect(assetLogoDomain('USD')).toBeNull()
    expect(assetLogoDomain('GOLD_GRAM')).toBeNull()
  })
})

describe('fundTitleCase', () => {
  it('büyük harfli TEFAS adını okunur yapar', async () => {
    const { fundTitleCase } = await import('./assetLogos')
    expect(fundTitleCase('TERA PORTFÖY PARA PİYASASI (TL) FONU')).toBe('Tera Portföy Para Piyasası (TL) Fonu')
    expect(fundTitleCase('İŞ PORTFÖY BIST TEKNOLOJİ VE YAZILIM FONU')).toBe('İş Portföy BIST Teknoloji ve Yazılım Fonu')
    expect(fundTitleCase('Ak Portföy Amerikan')).toBe('Ak Portföy Amerikan')
  })
})
