import type { PdfPage } from '@/lib/statement-import/pdf-text'
import { foldText } from '@/lib/auto-category'
import { toMajor, toMinor } from '@/lib/utils/money'

/* ── Yemek siparişi mailleri ────────────────────────────────────────────────
   Ekstrede yalnız "Yemeksepeti" yazar; restoran adı sipariş mailindedir.
   Mailin PDF'i (ya da maillerden çıkarılmış liste: CSV/Excel) okunur, siparişler
   order-match.ts ile kayıtlı harcamalara eşlenir.

   Yemeksepeti maili ("Siparişiniz için teşekkür ederiz!"):
     Satıcı:            Örnek Tavukçu
     Sipariş zamanı:    01.12.2026 12:30:00
     Sipariş numarası:  aaaa-1111-bbbb
     Ödeme Yöntemi:     Online Kredi/Banka Kartı
     …  1 X Menü 500,00 TL · İndirim -80,00 TL · Kupon -100,00 TL
     Toplam             400,00 TL
   Karttan çekilen "Toplam"dır. Satır fiyatı zaten indirimlidir; İndirim satırı
   bilgidir, toplamdan ikinci kez DÜŞÜLMEZ (örnek mail karttaki tutarla doğrulandı). */

export interface FoodOrder {
  /** Sipariş numarası; yoksa tarih + tutar + restoran */
  id: string
  platform: string
  restaurant: string
  /** ISO gün */
  date: string
  time: string | null
  /** Ödenen tutar (TL) */
  total: number
  payment: string | null
}

const LABELS = ['satici', 'siparis zamani', 'siparis numarasi', 'odeme yontemi', 'teslimat bilgileri', 'isim', 'adres', 'telefon']
const AMOUNT_RE = /(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+,\d{2})/

const num = (s: string) => toMajor(toMinor(Number(s.replace(/\./g, '').replace(',', '.'))))
const labelOf = (line: string) => LABELS.find(l => foldText(line).startsWith(`${l}:`)) ?? null

function dayOf(s: string): { date: string; time: string | null } | null {
  const m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\D+(\d{1,2}):(\d{2}))?/) ?? null
  const i = m ? null : s.match(/(\d{4})-(\d{2})-(\d{2})(?:\D+(\d{1,2}):(\d{2}))?/)
  const p = m ? [m[3], m[2], m[1], m[4], m[5]] : i ? [i[1], i[2], i[3], i[4], i[5]] : null
  if (!p) return null
  const [y, mo, d] = [Number(p[0]), Number(p[1]), Number(p[2])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return { date: dt.toISOString().slice(0, 10), time: p[3] ? `${p[3].padStart(2, '0')}:${p[4]}` : null }
}

const fallbackId = (date: string, total: number, restaurant: string) => `${date}|${toMinor(total)}|${foldText(restaurant)}`

/** Belge bir sipariş maili mi (ekstre okuyucularına hiç gitmesin) */
export function isOrderMail(lines: readonly string[]): boolean {
  const t = lines.map(l => foldText(l.normalize('NFC').trim()))
  return t.some(l => l.includes('yemeksepeti')) && t.some(l => l.startsWith('satici:')) && t.some(l => /^siparis (numarasi|zamani):/.test(l))
}

/** Maildeki sipariş(ler). Zorunlu bir alanı okunamayan sipariş TAHMİN EDİLMEZ, `unread` sayılır. */
export function parseOrderMail(raw: readonly string[]): { orders: FoodOrder[]; unread: number } {
  const lines = raw.map(l => l.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const starts = lines.flatMap((l, i) => (labelOf(l) === 'satici' ? [i] : []))
  const orders: FoodOrder[] = []
  let unread = 0
  starts.forEach((from, k) => {
    const seg = lines.slice(from, starts[k + 1] ?? lines.length)
    /** Etiketin değeri: aynı satırda ya da (uzunsa) sonraki etikete kadar olan satırlarda */
    const value = (label: string) => {
      const i = seg.findIndex(l => labelOf(l) === label)
      if (i < 0) return null
      const parts = [seg[i].slice(seg[i].indexOf(':') + 1).trim()]
      for (let j = i + 1; j < Math.min(seg.length, i + 3) && !labelOf(seg[j]); j++) parts.push(seg[j])
      return parts
    }
    const seller = value('satici')
    const when = dayOf((value('siparis zamani') ?? []).join(' '))
    const no = value('siparis numarasi')?.find(Boolean) ?? null
    const pay = value('odeme yontemi')?.find(Boolean) ?? null
    let total: number | null = null
    seg.forEach((l, i) => {
      if (!/^toplam\b/.test(foldText(l))) return
      const m = l.match(AMOUNT_RE) ?? (/^toplam$/.test(foldText(l)) ? seg[i + 1]?.match(new RegExp(`^${AMOUNT_RE.source}`)) : null)
      if (m) total = num(m[1])
    })
    const restaurant = (seller ?? []).join(' ').trim()
    if (!restaurant || !when || total === null || total <= 0) { unread++; return }
    orders.push({ id: no ?? fallbackId(when.date, total, restaurant), platform: 'Yemeksepeti', restaurant, ...when, total, payment: pay })
  })
  return { orders, unread }
}

/** Mail PDF'inde "ş/İ" ayrı parça gelebilir ("Sipari" + "ş"): parçalar aradaki gerçek
 *  boşluğa göre birleştirilir. Aynı kelimede boşluk 0, kelimeler arasında en az ~2,5 pt'tir. */
export const pageLines = (pages: readonly PdfPage[]): string[] => pages.flatMap(p => p.lines.map(l =>
  l.items.reduce((out, it, i) => out + (i > 0 && it.x - l.items[i - 1].right > 0.8 ? ' ' : '') + it.str, '').replace(/\s+/g, ' ').trim()))

/** Maillerden çıkarılmış liste: "Restoran; Tarih; Tutar" başlıklı CSV/Excel (isteğe
 *  bağlı "Sipariş no", "Uygulama", "Ödeme"). Başlığı bu değilse null (banka dökümüdür). */
export function parseOrderTable(rows: readonly (readonly string[])[]): { orders: FoodOrder[]; unread: number } | null {
  const head = (rows[0] ?? []).map(h => foldText(h).trim())
  const col = (...names: string[]) => head.findIndex(h => names.includes(h))
  const r = col('restoran', 'restoran adi', 'satici')
  const d = col('tarih', 'siparis tarihi', 'siparis zamani')
  const t = col('tutar', 'toplam', 'odenen')
  if (r < 0 || d < 0 || t < 0) return null
  const [n, a, p] = [col('siparis no', 'siparis numarasi'), col('uygulama', 'platform'), col('odeme', 'odeme yontemi')]
  const orders: FoodOrder[] = []
  let unread = 0
  for (const row of rows.slice(1)) {
    if (!row.some(c => c?.trim())) continue
    const restaurant = row[r]?.trim() ?? ''
    const when = dayOf(row[d] ?? '')
    const cell = (row[t] ?? '').replace(/[^\d.,-]/g, '')
    // "421.5" / "421.50" (Excel) ondalık noktadır; "1.421,50" Türkçe yazımdır
    const total = /^\d+(\.\d{1,2})?$/.test(cell) ? toMajor(toMinor(Number(cell))) : new RegExp(`^${AMOUNT_RE.source}$`).test(cell) ? num(cell) : NaN
    if (!restaurant || !when || !(total > 0)) { unread++; continue }
    orders.push({
      id: (n >= 0 && row[n]?.trim()) || fallbackId(when.date, total, restaurant),
      platform: (a >= 0 && row[a]?.trim()) || 'Yemeksepeti', restaurant, ...when, total, payment: (p >= 0 && row[p]?.trim()) || null,
    })
  }
  return { orders, unread }
}
