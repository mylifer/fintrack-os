import { describe, expect, it } from 'vitest'
import { parseQuickEntry, type QuickAccount } from './quick-entry'

const accounts: QuickAccount[] = [
  { id: 'bonus', name: 'Garanti Bonus', currency: 'TRY' },
  { id: 'gvad', name: 'Garanti Vadesiz', currency: 'TRY' },
  { id: 'axess', name: 'Akbank Axess', currency: 'TRY' },
  { id: 'nakit', name: 'Nakit', currency: 'TRY' },
  { id: 'is', name: 'İş Bankası Maximum', currency: 'TRY' },
  { id: 'money', name: 'Migros Money Kart', currency: 'TRY' },
  { id: 'usd', name: 'Dolar', currency: 'USD' },
]
const today = '2026-12-26' // cumartesi
const p = (s: string) => parseQuickEntry(s, accounts, today, new Set(['migros']))

describe('tek cümleyle işlem', () => {
  it('yer, tutar, hesap', () => {
    expect(p('Migros 250 Bonus')).toEqual({
      type: null, refund: false, amount: 250, currency: null, date: null, accountId: 'bonus', toAccountId: null,
      installments: null, description: 'Migros', ambiguous: null,
    })
  })
  it('sıra ve yazım fark etmez', () => {
    for (const s of ['250 migros bonus', 'bonus migros 250', "Migros'ta 250 lira harcadım bonusla", 'migros 250tl garanti bonus kartımla', 'Migros ₺250 Bonus ile'])
      expect(p(s), s).toMatchObject({ amount: 250, accountId: 'bonus', description: 'Migros' })
  })
  it('tutar biçimleri', () => {
    const amount = (s: string) => p(s).amount
    expect(amount('Shell 1.500')).toBe(1500)
    expect(amount('Shell 1.250,50')).toBe(1250.5)
    expect(amount('Kahve 12,5')).toBe(12.5)
    expect(amount('Kahve 26.12')).toBe(26.12)
    expect(amount('Teknosa 12 bin')).toBe(12000)
    expect(amount('Teknosa 2,5 bin lira')).toBe(2500)
    expect(amount('Simit 15 lira 50 kuruş')).toBe(15.5)
    expect(amount('A101')).toBeNull()
    expect(amount('A101 45')).toBe(45)
  })
  it('birden çok sayı: birimi yazılan, yoksa en büyüğü; öteki açıklamada kalır', () => {
    expect(p('2 kahve 180')).toMatchObject({ amount: 180, description: '2 kahve' })
    expect(p('95 oktan 40 lira')).toMatchObject({ amount: 40, description: '95 oktan' })
  })
  it('tarih', () => {
    const date = (s: string) => p(s).date
    expect(date('Migros 250')).toBeNull()
    expect(date('dün Migros 250')).toBe('2026-12-25')
    expect(date('Migros 250 evvelsi gün')).toBe('2026-12-24')
    expect(date('Migros 250 20 aralık')).toBe('2026-12-20')
    expect(date("Migros 20 Aralık'ta 250")).toBe('2026-12-20')
    expect(date('Kira 9000 5 ocak')).toBe('2027-01-05')
    expect(date('Kira 9000 5 ocak 2026')).toBe('2026-01-05')
    expect(date('Migros 250 24.12')).toBe('2026-12-24')
    expect(date('Migros 250 24/12/2025')).toBe('2025-12-24')
    expect(date('Migros 250 cuma')).toBe('2026-12-25')
    expect(date('Migros 250 cumartesi')).toBe('2026-12-26')
    expect(date('geçen cumartesi Migros 250')).toBe('2026-12-19')
    expect(date('Migros 250 31 şubat')).toBeNull()
  })
  it('"Pazar" alışveriş yeri olabilir', () => {
    expect(p('Pazar 300')).toMatchObject({ date: null, description: 'Pazar', amount: 300 })
    expect(p('Migros 300 pazar günü')).toMatchObject({ date: '2026-12-20', description: 'Migros' })
    expect(p('Salı pazarı 300')).toMatchObject({ date: null, description: 'Salı pazarı' })
  })
  it('hesap adı tek başına kaldıysa yerin adıdır', () => {
    expect(p('Migros 250')).toMatchObject({ accountId: null, description: 'Migros' })
    expect(p('Bonus')).toMatchObject({ accountId: null, description: 'Bonus' })
  })
  it('iki hesaba uyan ad hesabı seçmez', () => {
    expect(p('Migros 250 Garanti')).toMatchObject({ accountId: null, ambiguous: 'Garanti', description: 'Migros' })
    expect(p('Migros 250 garanti vadesiz')).toMatchObject({ accountId: 'gvad', ambiguous: null })
  })
  it('hem hesap hem yer olan ad: başka hesap yazılmışsa yerdir', () => {
    expect(p('bonus migros 250')).toMatchObject({ accountId: 'bonus', description: 'Migros' })
    expect(p("Migros'a 250 verdim bonus")).toMatchObject({ type: null, accountId: 'bonus', description: 'Migros' })
    expect(p('Yemek 250 migros money')).toMatchObject({ accountId: 'money', description: 'Yemek' })
    expect(p('Migros’ta 250 lira harcadım')).toMatchObject({ accountId: null, description: 'Migros' })
    expect(p('migros kahve 250')).toMatchObject({ accountId: null, description: 'Migros kahve' })
    expect(p('kahve 250 migros')).toMatchObject({ accountId: 'money', description: 'Kahve' })
    // Daha önce hiç yazılmamışsa son yazılan hesaptır; iki hesaba uyuyorsa sorulur
    expect(parseQuickEntry('Migros 250 Garanti', accounts, today)).toMatchObject({ accountId: null, ambiguous: 'Garanti', description: 'Migros' })
  })
  it('genel kelimeler hesap değildir', () => {
    expect(p('İş yemeği 300')).toMatchObject({ accountId: null, description: 'İş yemeği' })
    expect(p('Kredi ödemesi 5000')).toMatchObject({ accountId: null, description: 'Kredi ödemesi' })
    expect(p('Yemek 300 iş bankası')).toMatchObject({ accountId: 'is', description: 'Yemek' })
  })
  it('transfer', () => {
    expect(p("Garanti Vadesiz'den Nakit'e 500")).toMatchObject({ type: 'transfer', accountId: 'gvad', toAccountId: 'nakit', amount: 500, description: '' })
    expect(p('nakite 500 axessten')).toMatchObject({ type: 'transfer', accountId: 'axess', toAccountId: 'nakit' })
    expect(p('garanti vadesiz nakit 500 transfer')).toMatchObject({ type: 'transfer', accountId: 'gvad', toAccountId: 'nakit' })
    expect(p("Bonus'a 500 transfer")).toMatchObject({ type: 'transfer', accountId: null, toAccountId: 'bonus' })
    expect(p('garanti vadesiz hesabımdan bonus kartına 5000')).toMatchObject({ type: 'transfer', accountId: 'gvad', toAccountId: 'bonus' })
  })
  it('gelir', () => {
    expect(p('Maaş 50000 garanti vadesiz')).toMatchObject({ type: 'income', amount: 50000, accountId: 'gvad', description: 'Maaş' })
    expect(p('Kira geliri 9000')).toMatchObject({ type: 'income', description: 'Kira geliri' })
    expect(p('Gelir vergisi 1200')).toMatchObject({ type: null, description: 'Gelir vergisi' })
    expect(p("Ali'den 500 geldi nakit")).toMatchObject({ type: 'income', accountId: 'nakit', description: 'Ali' })
  })
  it('iade eksi giderdir', () => {
    expect(p('Trendyol iade 250 Bonus')).toMatchObject({ type: 'expense', refund: true, amount: 250, accountId: 'bonus', description: 'Trendyol' })
  })
  it('taksit', () => {
    expect(p('Teknosa 12.000 6 taksit Bonus')).toMatchObject({ amount: 12000, installments: 6, accountId: 'bonus', description: 'Teknosa' })
    expect(p('Teknosa 6 taksitle 12 bin')).toMatchObject({ amount: 12000, installments: 6 })
  })
  it('döviz', () => {
    expect(p('Netflix 20 dolar')).toMatchObject({ amount: 20, currency: 'USD', accountId: 'usd', description: 'Netflix' })
    expect(p('Netflix $20')).toMatchObject({ amount: 20, currency: 'USD', accountId: 'usd' })
    expect(p('Netflix 20 dolar Bonus')).toMatchObject({ currency: 'USD', accountId: 'bonus' })
    expect(p('Otel 100 euro')).toMatchObject({ currency: 'EUR', accountId: null })
  })
  it('kesme işaretli yer adı bozulmaz', () => {
    expect(p("Domino's 320")).toMatchObject({ description: "Domino's" })
    expect(p('ikea 900')).toMatchObject({ description: 'İkea' })
  })
  it('boş ve yarım cümle', () => {
    expect(p('')).toMatchObject({ amount: null, description: '' })
    expect(p('Mig')).toMatchObject({ amount: null, description: 'Mig' })
  })
})
