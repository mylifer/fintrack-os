import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { getBankBrand, isImageSrc } from './AccountAvatar'

describe('hesap ikonu kaynakları', () => {
  it('emoji görsel sayılmaz; data:, http ve site içi yol sayılır', () => {
    expect(isImageSrc('🏦')).toBe(false)
    expect(isImageSrc('💳')).toBe(false)
    expect(isImageSrc('data:image/png;base64,AAA')).toBe(true)
    expect(isImageSrc('https://bank.com/logo.png')).toBe(true)
    expect(isImageSrc('/bank-logos/garanti.png')).toBe(true)
  })

  it('uygulamayla gelen banka logoları adla eşleşir ve dosyası vardır', () => {
    for (const name of ['Garanti BBVA Vadesiz', 'QNB', 'Burgan', 'Akbank Birikim', 'Kuveyt Türk', 'Odeabank Private', 'Yapı Kredi Platinum']) {
      const logo = getBankBrand(name)?.logo
      expect(logo, name).toBeTruthy()
      expect(fs.existsSync(path.join(process.cwd(), 'public', logo!))).toBe(true)
    }
    expect(getBankBrand('Ziraat')?.logo).toBeUndefined()   // logosu olmayan banka favicon'a düşer
  })
})
