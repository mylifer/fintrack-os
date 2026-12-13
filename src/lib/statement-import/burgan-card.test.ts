import { describe, it, expect } from 'vitest'
import { groupLines, type PdfItem } from './pdf-text'
import { parseBurganCard, BURGAN_UNLISTED_LABEL } from './burgan-card'
import { parseStatement } from './statement'
import { expectSameAcrossPageBreak } from './test-helpers'

const left = (x: number, s: string, y: number): PdfItem => ({ x, right: x + s.length * 4, y, str: s })
const right = (r: number, s: string, y: number): PdfItem => ({ x: r - s.length * 4, right: r, y, str: s })
const row = (y: number, date: string | null, desc: string, amount: string) =>
  [...(date ? [left(41, date, y)] : []), left(109, desc, y), right(560, amount, y)]

// Gerçek ekstredeki konumlar: tarih 41, açıklama 109, Tutar sağ kenarı 560
const page = {
  lines: groupLines([
    left(401, 'Kredi Kartı Hesap Özeti', 775),
    left(39, 'Hesap Kesim Tarihi', 686), left(167, ':', 686), right(288, '07/10/2026', 686),
    left(39, 'Dönem Borcu (TL)', 674), left(167, ':', 674), right(288, '1,747.90', 674),
    left(39, 'Son Ödeme Tarihi', 650), left(167, ':', 650), right(288, '19/10/2026', 650),
    left(39, 'Bir Sonraki Hesap Kesim Tarihi', 639), left(167, ':', 639), right(288, '07/11/2026', 639),
    left(39, 'Bir Sonraki Son Ödeme Tarihi', 627), left(167, ':', 627), right(288, '17/11/2026', 627),
    left(41, '5418 75** **** 1234 NOLU KARTIN HARCAMALARI', 484),
    left(41, 'İşlem Tarihi', 462), left(109, 'İşlem Açıklama', 462), left(324, 'Kalan Tutar/Taksit:', 462), left(434, 'MaxiPuan', 462), left(536, 'Tutar:', 462),
    ...row(437, null, 'Önceki Dönem Ekstre Borcu', '10,000.00'),
    ...row(426, '07/09/2026', 'ORNEK BAKKAL ISTANBUL TR', '310.00'),
    ...row(415, '08/09/2026', 'ON Kredi Kartı Elektrikli Araç Şarj Kampanyası kaz', '+62.10'),
    [left(41, '09/09/2026', 403), left(109, 'ORNEK KUAFOR ISTANBUL TR', 403), left(460, '0.07', 403), right(560, '1,500.00', 403)],
    ...row(392, '17/09/2026', 'KREDI KARTI BORC ODEME', '+10,000.00'),
    [left(41, 'BU KARTINIZLA YAPILAN İŞLEM TOPLAMI :', 380), right(560, '-8,252.10', 380)],
    left(365, 'Toplam Tutar:', 300), left(448, '1,747.90', 300),
    left(32, 'Burgan Bank A.Ş. Maslak Mah.', 30),
  ].flat()),
}

describe('Burgan (ON) ekstresi', () => {
  it('başlık, satırlar, "+" alacak ve toplam kontrolü', () => {
    const st = parseBurganCard([page])!
    expect(st).toMatchObject({ bank: 'burgan', statementDate: '2026-10-07', dueDate: '2026-10-19', nextStatementDate: '2026-11-07', nextDueDate: '2026-11-17', cards: ['1234'] })
    expect(st.check).toMatchObject({ ok: true, computed: 1747.9 })
    expect(st.lines.map(l => [l.kind, l.amount, l.description])).toEqual([
      ['carry', 10000, 'Önceki dönem bakiyesi'],
      ['purchase', 310, 'ORNEK BAKKAL ISTANBUL TR'],
      ['refund', -62.1, 'ON Kredi Kartı Elektrikli Araç Şarj Kampanyası kaz'],
      ['purchase', 1500, 'ORNEK KUAFOR ISTANBUL TR'],
      ['payment', -10000, 'KREDI KARTI BORC ODEME'],
    ])
    // MaxiPuan yalnız kuaför satırında yazıyor; borcu etkilemez
    expect(st.lines.map(l => l.bonus)).toEqual([null, null, null, 0.07, null])
    expect(parseStatement([page]).bank).toBe('burgan')
  })

  it('borca katılıp satırı basılmayan tutar tarihsiz satırla tamamlanır', () => {
    // Gerçek Aralık ekstresi: satırlar kart toplamını tutuyor, dönem borcu 566,67 fazla
    const gap = {
      lines: groupLines([
        left(401, 'Kredi Kartı Hesap Özeti', 775),
        left(39, 'Hesap Kesim Tarihi', 686), left(167, ':', 686), right(288, '07/12/2026', 686),
        left(39, 'Dönem Borcu (TL)', 674), left(167, ':', 674), right(288, '7,660.88', 674),
        left(41, '5418 75** **** 8010 NOLU KARTIN HARCAMALARI', 484),
        left(41, 'İşlem Tarihi', 462), left(109, 'İşlem Açıklama', 462), left(324, 'Kalan Tutar/Taksit:', 462), left(434, 'MaxiPuan', 462), left(536, 'Tutar:', 462),
        ...row(437, null, 'Önceki Dönem Ekstre Borcu', '18,557.44'),
        ...row(426, '17/11/2026', 'ORNEK FATURA', '6,981.68'),
        ...row(415, '18/11/2026', 'KREDI KARTI BORC ODEME', '+18,444.91'),
        [left(41, 'BU KARTINIZLA YAPILAN İŞLEM TOPLAMI :', 380), right(560, '-11,463.23', 380)],
        left(365, 'Toplam Tutar:', 300), left(448, '7,660.88', 300),
        left(32, 'Burgan Bank A.Ş. Maslak Mah.', 30),
      ].flat()),
    }
    const st = parseBurganCard([gap])!
    expect(st.check).toMatchObject({ ok: true, computed: 7660.88, expected: 7660.88 })
    expect(st.lines.at(-1)).toMatchObject({ description: BURGAN_UNLISTED_LABEL, amount: 566.67, kind: 'fee', date: null })

    // Kart toplamı tutmuyorsa (satır okunamamış olabilir) tamamlanmaz, sorun kalır
    const broken = { lines: gap.lines.filter(l => !l.text.includes('ORNEK FATURA')) }
    const b = parseBurganCard([broken])!
    expect(b.check.ok).toBe(false)
    expect(b.lines.some(l => l.description === BURGAN_UNLISTED_LABEL)).toBe(false)
  })

  it('taksitli alım taksit olarak okunur (gerçek Kasım ekstresi: ZARA HOME 1/3)', () => {
    const inst = {
      lines: groupLines([
        left(401, 'Kredi Kartı Hesap Özeti', 775),
        left(39, 'Hesap Kesim Tarihi', 686), left(167, ':', 686), right(288, '07/11/2026', 686),
        left(39, 'Dönem Borcu (TL)', 674), left(167, ':', 674), right(288, '566.66', 674),
        left(41, '5418 75** **** 8010 NOLU KARTIN HARCAMALARI', 484),
        left(41, 'İşlem Tarihi', 462), left(109, 'İşlem Açıklama', 462), left(324, 'Kalan Tutar/Taksit:', 462), left(434, 'MaxiPuan', 462), left(536, 'Tutar:', 462),
        [left(41, '29/10/2026', 426), left(109, 'ZARA HOME EMAAR SQUARE ISTANBUL TR', 426), left(324, '1,133.34 (1/3)', 426), right(560, '566.66', 426)],
        // Sonraki taksit alım tarihiyle basılırsa taksidin ayına taşınır
        [left(41, '15/08/2026', 415), left(109, 'ORNEK MOBILYA', 415), left(324, '1,000.00 (3/4)', 415), right(560, '500.00', 415)],
        ...row(404, '01/11/2026', 'ORNEK IADE', '+500.00'),
        [left(41, 'BU KARTINIZLA YAPILAN İŞLEM TOPLAMI :', 380), right(560, '566.66', 380)],
        left(365, 'Toplam Tutar:', 300), left(448, '566.66', 300),
        left(32, 'Burgan Bank A.Ş. Maslak Mah.', 30),
      ].flat()),
    }
    const st = parseBurganCard([inst])!
    expect(st.check.ok).toBe(true)
    expect(st.lines.map(l => [l.description, l.date, l.amount, l.installment])).toEqual([
      ['ZARA HOME EMAAR SQUARE ISTANBUL TR', '2026-10-29', 566.66, { index: 1, count: 3, total: 1700 }],
      ['ORNEK MOBILYA', '2026-10-15', 500, { index: 3, count: 4, total: 2500 }],
      ['ORNEK IADE', '2026-11-01', -500, null],
    ])
  })

  it('kart toplamı devri de içerse tutar (gerçek Kasım ekstresi)', () => {
    const withCarry = { lines: page.lines.map(l => l.text.includes('KARTINIZLA')
      ? groupLines([left(41, 'BU KARTINIZLA YAPILAN İŞLEM TOPLAMI :', 380), right(560, '1,747.90', 380)])[0] : l) }
    expect(parseBurganCard([withCarry])!.check).toMatchObject({ ok: true, issues: [] })
    const wrong = { lines: page.lines.map(l => l.text.includes('KARTINIZLA')
      ? groupLines([left(41, 'BU KARTINIZLA YAPILAN İŞLEM TOPLAMI :', 380), right(560, '1,700.00', 380)])[0] : l) }
    expect(parseBurganCard([wrong])!.check.ok).toBe(false)
  })

  it('tablo başlıksız bir sonraki sayfaya taşsa da aynı okunur', () => {
    expectSameAcrossPageBreak(parseBurganCard, [page], 'ORNEK KUAFOR')
  })

  it('hareketsiz dönem: tablo yoksa dönem borcu devir sayılır, sorun çıkmaz', () => {
    const quiet = {
      lines: groupLines([
        left(401, 'Kredi Kartı Hesap Özeti', 775),
        left(39, 'Hesap Kesim Tarihi', 686), left(167, ':', 686), right(288, '07/11/2026', 686),
        left(39, 'Dönem Borcu (TL)', 674), left(167, ':', 674), right(288, '18,557.44', 674),
        left(39, 'Son Ödeme Tarihi', 650), left(167, ':', 650), right(288, '17/11/2026', 650),
        left(365, 'Kalan Taksit:', 320), left(448, '0.00', 320),
        left(365, 'Toplam Tutar:', 300), left(448, '18,557.44', 300),
        left(32, 'Burgan Bank A.Ş. Maslak Mah.', 30),
      ].flat()),
    }
    const st = parseStatement([quiet])
    expect(st.check).toMatchObject({ ok: true, issues: [] })
    expect(st.lines.map(l => [l.kind, l.amount])).toEqual([['carry', 18557.44]])
    expect(st.dueDate).toBe('2026-11-17')
  })

  it('tablo varken satır okunamazsa yine sorun bildirir', () => {
    const broken = { lines: page.lines.filter(l => !/\d{2}\/\d{2}\/\d{4}|Önceki|TOPLAMI/.test(l.text) || /Tarihi/.test(l.text)) }
    expect(parseBurganCard([broken])!.check.ok).toBe(false)
  })
})
