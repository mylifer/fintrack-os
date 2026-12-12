import { describe, expect, it } from 'vitest'
import { columnComparator, nextPick, type ColumnSpec } from './useColumnSort'

interface Row { ad: string; tutar: number | null; tarih: string | null }

const rows: Row[] = [
  { ad: 'Çeyrek Altın', tutar: 111727, tarih: '2026-03-02' },
  { ad: 'ABD Doları',   tutar: 40895,  tarih: '2026-01-10' },
  { ad: 'İş Bankası',   tutar: null,   tarih: null },
  { ad: 'Gram Altın',   tutar: 36743,  tarih: '2026-05-21' },
]

const ad:     ColumnSpec<Row> = { value: r => r.ad, text: true }
const tutar:  ColumnSpec<Row> = { value: r => r.tutar }
const tarih:  ColumnSpec<Row> = { value: r => r.tarih }

const names = (list: Row[]) => list.map(r => r.ad)
const sortBy = (col: ColumnSpec<Row>, dir: 'asc' | 'desc') =>
  names([...rows].sort(columnComparator(col, dir)))

describe('columnComparator', () => {
  it('sayısal kolonu büyükten küçüğe ve küçükten büyüğe sıralar', () => {
    expect(sortBy(tutar, 'desc')).toEqual(['Çeyrek Altın', 'ABD Doları', 'Gram Altın', 'İş Bankası'])
    expect(sortBy(tutar, 'asc')).toEqual(['Gram Altın', 'ABD Doları', 'Çeyrek Altın', 'İş Bankası'])
  })

  it('değeri olmayan satır YÖNDEN BAĞIMSIZ olarak sona iner', () => {
    expect(sortBy(tutar, 'desc').at(-1)).toBe('İş Bankası')
    expect(sortBy(tutar, 'asc').at(-1)).toBe('İş Bankası')
    expect(sortBy(tarih, 'desc').at(-1)).toBe('İş Bankası')
    expect(sortBy(tarih, 'asc').at(-1)).toBe('İş Bankası')
  })

  it('metni Türkçe alfabeyle karşılaştırır (Ç ve İ yerli yerinde)', () => {
    expect(sortBy(ad, 'asc')).toEqual(['ABD Doları', 'Çeyrek Altın', 'Gram Altın', 'İş Bankası'])
    expect(sortBy(ad, 'desc')).toEqual(['İş Bankası', 'Gram Altın', 'Çeyrek Altın', 'ABD Doları'])
  })

  it('ISO tarih metni zaman sırasıyla sıralanır', () => {
    expect(sortBy(tarih, 'desc').slice(0, 3)).toEqual(['Gram Altın', 'Çeyrek Altın', 'ABD Doları'])
  })

  it('eşit değerlerde ayraç sırayı sabitler', () => {
    const eş: Row[] = [
      { ad: 'Bilezik', tutar: 100, tarih: null },
      { ad: 'Ataları', tutar: 100, tarih: null },
    ]
    const cmp = columnComparator<Row>(tutar, 'desc', (a, b) => a.ad.localeCompare(b.ad, 'tr-TR'))
    expect(names([...eş].sort(cmp))).toEqual(['Ataları', 'Bilezik'])
    expect(names([...eş].reverse().sort(cmp))).toEqual(['Ataları', 'Bilezik'])
  })

  it('boş metin de değersiz sayılır ve sona iner', () => {
    const boş: Row[] = [
      { ad: '',        tutar: 1, tarih: null },
      { ad: 'Zeytin',  tutar: 2, tarih: null },
    ]
    expect(names([...boş].sort(columnComparator(ad, 'asc')))).toEqual(['Zeytin', ''])
    expect(names([...boş].sort(columnComparator(ad, 'desc')))).toEqual(['Zeytin', ''])
  })
})

describe('nextPick — üç adımlı döngü', () => {
  it('sayısal kolon büyükten küçüğe başlar, sonra ters, sonra varsayılana döner', () => {
    const a = nextPick(null, 'tutar', false)
    expect(a).toEqual({ id: 'tutar', dir: 'desc' })
    const b = nextPick(a, 'tutar', false)
    expect(b).toEqual({ id: 'tutar', dir: 'asc' })
    expect(nextPick(b, 'tutar', false)).toBeNull()
  })

  it('metin kolonu A→Z başlar', () => {
    const a = nextPick(null, 'ad', true)
    expect(a).toEqual({ id: 'ad', dir: 'asc' })
    expect(nextPick(a, 'ad', true)).toEqual({ id: 'ad', dir: 'desc' })
    expect(nextPick({ id: 'ad', dir: 'desc' }, 'ad', true)).toBeNull()
  })

  it('başka bir kolona geçince o kolonun doğal yönüyle başlar', () => {
    expect(nextPick({ id: 'ad', dir: 'desc' }, 'tutar', false)).toEqual({ id: 'tutar', dir: 'desc' })
    expect(nextPick({ id: 'tutar', dir: 'asc' }, 'ad', true)).toEqual({ id: 'ad', dir: 'asc' })
  })
})
