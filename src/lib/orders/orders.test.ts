import { describe, expect, it } from 'vitest'
import type { Person, Transaction } from '@/types'
import { buildRuleBook } from '@/lib/statement-import/merchant'
import { groupLines } from '@/lib/statement-import/pdf-text'
import { isOrderMail, pageLines, parseOrderMail, parseOrderTable, type FoodOrder } from './order-mail'
import { matchOrders, orderDescription } from './order-match'

const MAIL = [
  'Siparişiniz için teşekkür ederiz!', 'From: Yemeksepeti | no-reply@news.yemeksepeti.com', 'Sipariş detayları:',
  'Satıcı: Örnek Tavukçu', 'Sipariş zamanı: 01.12.2026 12:30:00', 'Sipariş numarası: aaaa-1111-bbbb', 'Ödeme Yöntemi: Online Kredi/Banka Kartı',
  'Teslimat Bilgileri:', 'İsim: Test Kişi', 'Örnek Tavukçu siparişiniz için teşekkürler!', 'Adet | Ürünler Toplam', '671,50', '1 X Menü', 'TL',
  'İndirim -118,50 TL', 'Kupon -250,00 TL', 'Toplam 421,50 TL', 'Bu e-posta Yemeksepeti siparişinizi takiben gönderilmiştir.',
]
const order = (p: Partial<FoodOrder> = {}): FoodOrder => ({ id: 'o1', platform: 'Yemeksepeti', restaurant: 'Örnek Tavukçu', date: '2026-12-10', time: '12:00', total: 421.5, payment: null, ...p })
const tx = (p: Partial<Transaction> = {}): Transaction => ({
  id: 't1', type: 'expense', amount: 421.5, currency: 'TRY', date: '2026-12-10', accountId: 'a', description: 'Yemeksepeti', recipientId: 'ys',
  merchant: 'YEMEKPAY *Y. RESTORAN', isInstallment: false, createdAt: '', updatedAt: '', ...p,
} as Transaction)
const run = (o: FoodOrder[], t: Transaction[]) => matchOrders(o, t, id => (id === 'ys' ? 'Yemeksepeti' : undefined))

describe('sipariş maili', () => {
  it('restoran, zaman ve ÖDENEN toplam okunur (indirim ikinci kez düşülmez)', () => {
    expect(isOrderMail(MAIL)).toBe(true)
    expect(parseOrderMail(MAIL)).toEqual({ unread: 0, orders: [{
      id: 'aaaa-1111-bbbb', platform: 'Yemeksepeti', restaurant: 'Örnek Tavukçu', date: '2026-12-01', time: '12:30', total: 421.5, payment: 'Online Kredi/Banka Kartı',
    }] })
  })
  it('bir belgede birden çok mail; toplamı okunamayan tahmin edilmez', () => {
    const r = parseOrderMail([...MAIL, ...MAIL.filter(l => !l.startsWith('Toplam')).map(l => l.replace('aaaa', 'cccc'))])
    expect(r.orders).toHaveLength(1)
    expect(r.unread).toBe(1)
  })
  it('alt satıra taşan restoran adı; ayrışık (NFD) harfler; değeri alt satırdaki toplam', () => {
    const l = ['Yemeksepeti', 'Satıcı: Çok Uzun Adlı', 'Restoran (Kadıköy)', 'Sipariş zamanı: 1.12.2026 09:05:00', 'Sipariş numarası: x-1', 'Toplam', '1.421,50 TL'].map(s => s.normalize('NFD'))
    expect(isOrderMail(l)).toBe(true)
    expect(parseOrderMail(l).orders[0]).toMatchObject({ restaurant: 'Çok Uzun Adlı Restoran (Kadıköy)', date: '2026-12-01', time: '09:05', total: 1421.5 })
  })
  it('ayrı parça gelen "ş/İ" kelimeyi bölmez', () => {
    const at = (x: number, right: number, str: string) => ({ x, right, y: 10, str })
    expect(pageLines([{ lines: groupLines([at(81, 114, 'Sipari'), at(114, 120.7, 'ş'), at(124, 170, 'zamanı:'), at(397, 500, '01.12.2026 12:30:00')]) }])).toEqual(['Sipariş zamanı: 01.12.2026 12:30:00'])
  })
  it('banka ekstresi sipariş maili sayılmaz', () => {
    expect(isOrderMail(['24.12.2026 YEMEKSEPETI 421,50', 'Toplam 421,50 TL'])).toBe(false)
  })
  it('liste (CSV/Excel) okunur; banka dökümü başlığı null', () => {
    expect(parseOrderTable([['Restoran', 'Tarih', 'Tutar', 'Sipariş no'], ['A', '01.12.2026', '1.421,50 TL', 'n1'], ['B', '2026-12-02', '99.9', ''], ['C', '32.12.2026', '5,00', '']]))
      .toMatchObject({ unread: 1, orders: [{ id: 'n1', total: 1421.5 }, { restaurant: 'B', date: '2026-12-02', total: 99.9 }] })
    expect(parseOrderTable([['İşlem Tarihi', 'Açıklama', 'Borç'], ['01.12.2026', 'X', '5,00']])).toBeNull()
  })
})

describe('sipariş ↔ harcama', () => {
  it('tek aday kesindir; alıcı yoksa uygulama adı korunur', () => {
    const [m] = run([order()], [tx()])
    expect(m).toMatchObject({ status: 'sure', handwritten: false })
    expect(orderDescription(m.order, m.candidates[0])).toBe('Örnek Tavukçu')
    expect(orderDescription(m.order, tx({ recipientId: null }))).toBe('Örnek Tavukçu (Yemeksepeti)')
  })
  it('bir kuruş fark, bir gün önce ya da 4 gün sonra eşleşmez', () => {
    for (const t of [tx({ amount: 421.51 }), tx({ date: '2026-12-09' }), tx({ date: '2026-12-14' })]) expect(run([order()], [t])[0].status).toBe('none')
    expect(run([order()], [tx({ date: '2026-12-13' })])[0].status).toBe('sure')
    expect(run([order()], [tx({ amount: 303 })])[0].note).toContain('tutar farklı')
  })
  it('iade, transfer, taksit ve başka para birimi aday olmaz', () => {
    for (const p of [{ amount: -421.5 }, { type: 'transfer' }, { isInstallment: true }, { currency: 'USD' }] as Partial<Transaction>[]) expect(run([order()], [tx(p)])[0].status).toBe('none')
  })
  it('iki aday ya da aynı harcamayı isteyen iki sipariş sorulur', () => {
    expect(run([order()], [tx(), tx({ id: 't2', date: '2026-12-11' })])[0]).toMatchObject({ status: 'ask', candidates: [{ id: 't1' }, { id: 't2' }] })
    expect(run([order(), order({ id: 'o2', restaurant: 'Pideci' })], [tx()]).map(m => m.status)).toEqual(['ask', 'ask'])
  })
  it('uygulama adı geçmeyen kayıt kesin sayılmaz, elle yazılmış açıklama baştan seçilmez', () => {
    expect(run([order()], [tx({ description: 'Öğle yemeği', recipientId: null, merchant: undefined })])[0].status).toBe('ask')
    expect(run([order()], [tx({ description: 'Öğle yemeği' })])[0]).toMatchObject({ status: 'sure', handwritten: true })
  })
  it('adı yazılmış kayıt "zaten yazılı"; kalan ikizini belirsiz yapmaz; aynı mail bir kez sayılır', () => {
    const r = run([order(), order(), order({ id: 'o2', restaurant: 'Pideci', time: '20:00' })], [tx({ description: 'Örnek Tavukçu' }), tx({ id: 't2' })])
    expect(r.map(m => [m.order.id, m.status, m.candidates[0]?.id])).toEqual([['o2', 'sure', 't2'], ['o1', 'done', 't1']])
  })
})

describe('restoran adı öğrenilmez', () => {
  it('aynı restorandan iki sipariş, sonraki Yemeksepeti harcamasına o adı yazdırmaz', () => {
    const people = [{ id: 'ys', name: 'Yemeksepeti', role: 'recipient' }] as unknown as Person[]
    const rule = (merchant: string) => buildRuleBook({
      transactions: [tx({ merchant, description: 'Örnek Tavukçu', categoryId: 'c' }), tx({ id: 't2', merchant, description: 'Örnek Tavukçu', categoryId: 'c' })],
      people, categories: [], refundTag: '#iade',
    }).ruleFor(merchant)
    expect(rule('YEMEKSEPETI ISTANBUL')).toMatchObject({ recipientId: 'ys', categoryId: 'c', description: 'Yemeksepeti' })
    expect(rule('YEMEKPAY *ORNEK TAVUKCU')?.description).toBe('Örnek Tavukçu')
  })
})
