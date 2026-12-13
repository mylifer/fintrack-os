import { foldText } from '@/lib/auto-category'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { PdfLine, PdfPage } from './pdf-text'
import type { LineKind, ParsedStatement, StatementLine } from './statement'

/* ── Burgan Bank (ON Dijital) kredi kartı hesap özeti (PDF) ──────────────────
   Başlık: Hesap Kesim Tarihi, Son Ödeme Tarihi, Dönem Borcu (TL), Bir Sonraki
   Hesap Kesim / Son Ödeme Tarihi (gg/aa/yyyy).
   Tablo (kart başına "XXXX NOLU KARTIN HARCAMALARI"):
     İşlem Tarihi | İşlem Açıklama | Kalan Tutar/Taksit | MaxiPuan | Tutar
   Tutarlar İngilizce biçimde; "+" önekli tutar alacaktır (ödeme, kampanya
   iadesi). MaxiPuan sütunu kazanılan puandır, borcu etkilemez. "Önceki Dönem
   Ekstre Borcu" devirdir. Her kartın sonunda "BU KARTINIZLA YAPILAN İŞLEM
   TOPLAMI", en sonda "Toplam Tutar" yazar.
   Kontrol: devir + satırlar = dönem borcu; her kartın satırları = kart toplamı.
   Hareketsiz dönemde tablo hiç basılmaz: dönem borcu tek devir satırı olur. */

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/
const AMOUNT_RE = /^\+?-?[\d,]*\d\.\d{2}$/
/** Banka dönem borcuna katıp satırını basmadığı tutar: faiz de olabilir,
 *  satırı basılmamış bir taksit de (eşleştirme sistemdeki taksitle bağlar). */
export const BURGAN_UNLISTED_LABEL = 'Ekstrede satırı olmayan tutar (taksit ya da faiz)'

/** "Kalan Tutar/Taksit" sütunu: "1,133.34 (1/3)" → bu taksitten sonra kalan tutar ve k/n */
const INST_RE = /(?:([\d,]*\d\.\d{2})\s*)?\(?\s*(\d+)\s*\/\s*(\d+)\s*\)?/
const COL_TOLERANCE = 25

const isoOf = (s: string) => { const m = s.trim().match(DATE_RE); return m ? `${m[3]}-${m[2]}-${m[1]}` : null }
/** "+16,456.17" → −16456.17 (alacak) · "1,500.00" → 1500 */
const amountOf = (s: string) => {
  const t = s.trim()
  const v = toMajor(toMinor(Number(t.replace(/^\+/, '').replace(/,/g, ''))))
  return t.startsWith('+') ? -v : v
}

/** MaxiPuan sütunu: "0.07" kazanılan, "-0.50" harcanan puan; "0.00" puansız. */
const bonusOf = (s: string) => {
  const v = toMajor(toMinor(Number(s.trim().replace(/^\+/, '').replace(/,/g, ''))))
  return v === 0 ? null : v
}

const PAYMENT_RE = /borc odeme|odemeniz|kart odemesi|hesaptan odeme/
const FEE_RE = /faiz|bsmv|kkdf|ucret|gecikme/

function kindOf(desc: string, amount: number, dated: boolean): LineKind {
  const f = foldText(desc)
  if (amount < 0) return PAYMENT_RE.test(f) ? 'payment' : 'refund'
  if (!dated || (FEE_RE.test(f) && !/ (tr|tu)$/.test(f))) return 'fee'
  return 'purchase'
}

/** Satırın ilk öğesi etiketse (ör. "Hesap Kesim Tarihi") satırdaki ilk tarih/tutar. */
function labelled(lines: PdfLine[], label: string): string | null {
  const key = foldText(label)
  for (const l of lines) {
    if (foldText(l.items[0]?.str ?? '').trim() !== key) continue
    const v = l.items.slice(1).map(i => i.str.trim()).find(s => DATE_RE.test(s) || AMOUNT_RE.test(s))
    if (v) return v
  }
  return null
}

const addMonths = (iso: string, n: number) => {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + n, d = +iso.slice(8, 10)
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10)
}

/** Sonraki taksitler alım tarihiyle basılırsa (tarih dönemden önceyse) taksidin
 *  ayına taşınır: eşleştirme taksit satırının tarihini "alım + (k−1) ay" sayar. */
function instDate(date: string | null, index: number, statementDate: string): string | null {
  if (!date || index <= 1) return date
  return date <= addMonths(statementDate, -1) ? addMonths(date, index - 1) : date
}

interface Cols { descX: number; taksitX: number; puanX: number; puanRight: number; tutarRight: number }

function headerCols(line: PdfLine): Cols | null {
  const find = (label: string) => line.items.find(i => foldText(i.str).replace(/:$/, '').trim() === foldText(label))
  const desc = find('İşlem Açıklama'), taksit = find('Kalan Tutar/Taksit'), puan = find('MaxiPuan'), tutar = find('Tutar')
  if (!desc || !tutar) return null
  return { descX: desc.x - 4, taksitX: (taksit?.x ?? 320) - 4, puanX: (puan?.x ?? 430) - 4, puanRight: puan?.right ?? 475, tutarRight: tutar.right }
}

export function parseBurganCard(pages: PdfPage[]): ParsedStatement | null {
  const all = pages.flatMap(p => p.lines)
  const text = all.map(l => l.text).join(' ')
  const f = foldText(text)
  if (!f.includes('burgan bank') || !f.includes('kredi karti hesap ozeti')) return null

  const statementDate = isoOf(labelled(all, 'Hesap Kesim Tarihi') ?? '')
  if (!statementDate) throw new Error('Burgan ekstresinde hesap kesim tarihi okunamadı.')
  const dueDate = isoOf(labelled(all, 'Son Ödeme Tarihi') ?? '')
  const nextStatementDate = isoOf(labelled(all, 'Bir Sonraki Hesap Kesim Tarihi') ?? '')
  const nextDueDate = isoOf(labelled(all, 'Bir Sonraki Son Ödeme Tarihi') ?? '')
  const debtText = labelled(all, 'Dönem Borcu (TL)')
  const debt = debtText ? amountOf(debtText) : null

  interface Raw {
    date: string | null; desc: string; amount: number; bonus: number | null; card: string | null
    inst: { index: number; count: number; total: number } | null
  }
  const raw: Raw[] = []
  const cards: string[] = []
  const cardTotals = new Map<string, number>()
  let total: number | null = null
  let card: string | null = null
  let cols: Cols | null = null
  let sawTable = false

  for (const line of all) {
    const lt = line.text
    const sec = lt.match(/\d{4}\s?\d{2}\*{2}\s?\*{4}\s?(\d{4})\s+NOLU KARTIN/i)
    if (sec) { card = sec[1]; if (!cards.includes(card)) cards.push(card); continue }
    const fl = foldText(lt)
    if (fl.startsWith('toplam tutar')) {
      const v = line.items.map(i => i.str.trim()).find(s => AMOUNT_RE.test(s))
      if (v) total = amountOf(v)
      continue
    }
    const hc = headerCols(line)
    if (hc) { cols = hc; sawTable = true; continue }
    if (!cols) continue
    const c = cols
    const amountItem = line.items.find(i => AMOUNT_RE.test(i.str.trim()) && Math.abs(i.right - c.tutarRight) <= COL_TOLERANCE)
    if (!amountItem) continue
    if (fl.includes('kartinizla yapilan islem toplami')) {
      if (card) cardTotals.set(card, amountOf(amountItem.str))
      continue
    }
    const date = isoOf(line.items[0]?.str ?? '')
    const desc = line.items.filter(i => i !== amountItem && i.x >= c.descX && i.x < c.taksitX).map(i => i.str.trim()).join(' ').replace(/\s+/g, ' ').trim()
    const mid = line.items.filter(i => i !== amountItem && i.x >= c.taksitX && i.x < c.puanX).map(i => i.str.trim()).join(' ')
    const inst = mid.match(INST_RE)
    // MaxiPuan sütunu da sağa yaslı: başlığın sağ kenarıyla hizalı tutar
    const puanItem = line.items.find(i => i !== amountItem && AMOUNT_RE.test(i.str.trim()) && Math.abs(i.right - c.puanRight) <= COL_TOLERANCE)
    if (!desc) continue
    const amount = amountOf(amountItem.str)
    const index = inst ? Number(inst[2]) : 0, count = inst ? Number(inst[3]) : 0
    // Taksitli alım (13 Ara 2026, ZARA HOME "1,133.34 (1/3)" 566.66): toplam =
    // kalan + bu taksit dahil ödenenler. Eskiden yalnız açıklamaya "(1/3)"
    // ekleniyordu; satır tek çekim sayılıyor, sonraki taksitler takip edilmiyordu.
    const instInfo = inst && count > 1 && index >= 1 && index <= count
      ? { index, count, total: toMajor((inst[1] ? toMinor(amountOf(inst[1])) : 0) + toMinor(Math.abs(amount)) * index) }
      : null
    raw.push({ date, desc, amount, bonus: puanItem ? bonusOf(puanItem.str) : null, card, inst: instInfo })
  }

  // Dönemde hiç hareket yoksa banka işlem tablosunu (devir satırı dahil) hiç
  // basmıyor; yalnız "Toplam Tutar" = dönem borcu yazıyor. Borcun tamamı devirdir.
  const quiet = !sawTable && !raw.length && debt != null && total != null && toMinor(total) === toMinor(debt)
  if (quiet) raw.push({ date: null, desc: 'Önceki Dönem Ekstre Borcu', amount: debt, bonus: null, card: null, inst: null })

  const lines: StatementLine[] = raw.map((r, index) => {
    const carry = !r.date && foldText(r.desc).includes('onceki donem')
    return {
      index, date: instDate(r.date, r.inst?.index ?? 1, statementDate), description: carry ? 'Önceki dönem bakiyesi' : r.desc,
      amount: r.amount, bonus: r.bonus,
      installment: r.inst, foreign: null, kind: carry ? 'carry' : kindOf(r.desc, r.amount, r.date !== null),
    }
  })

  // Kart toplamı ("BU KARTINIZLA YAPILAN İŞLEM TOPLAMI") bazen devri de içerir:
  // Kasım 2026'da 18.557,44 (= devir 23.697,65 + satırlar), Aralık'ta −11.463,23
  // (yalnız satırlar). İkisi de kabul edilir.
  const cardTotalOk = (k: string) => {
    const t = cardTotals.get(k)
    if (t == null) return true
    const dated = raw.filter(r => r.card === k && r.date).reduce((s, r) => s + toMinor(r.amount), 0)
    const withCarry = dated + raw.filter(r => r.card === k && !r.date).reduce((s, r) => s + toMinor(r.amount), 0)
    return dated === toMinor(t) || withCarry === toMinor(t)
  }

  // Banka bazı tutarları dönem borcuna katıp tabloya satır basmayabiliyor
  // (13 Ara 2026: Aralık ekstresinde ZARA HOME 2/3 taksidi, 566,67 TL; faiz de
  // olabilir).
  // Her kartın satırları kart toplamını kuruşu kuruşuna tutuyor, "Toplam Tutar"
  // dönem borcuna eşit ve borç satırlardan fazlaysa tablo eksiksiz okunmuştur:
  // fark tarihsiz bir ücret satırı olarak tamamlanır.
  const sumMinor = lines.reduce((s, l) => s + toMinor(l.amount ?? 0), 0)
  const cardsRead = cards.length > 0 && cards.every(k => cardTotals.has(k) && cardTotalOk(k))
  const unlisted = debt != null && total != null && toMinor(total) === toMinor(debt) && cardsRead
    ? toMinor(debt) - sumMinor : 0
  if (unlisted > 0) {
    lines.push({
      index: lines.length, date: null, description: BURGAN_UNLISTED_LABEL, amount: toMajor(unlisted),
      bonus: null, installment: null, foreign: null, kind: 'fee',
    })
  }

  // ── Kontrol ──
  const issues: string[] = []
  const computedMinor = lines.reduce((s, l) => s + toMinor(l.amount ?? 0), 0)
  const computed = toMajor(computedMinor)
  const expected = debt ?? total
  if (expected == null) issues.push('Ekstrede dönem borcu okunamadı; toplam kontrol edilemedi.')
  const diff = expected == null ? NaN : toMajor(computedMinor - toMinor(expected))
  if (expected != null && diff !== 0) issues.push(`Okunan satırların toplamı (${computed.toFixed(2)}) dönem borcunu (${expected.toFixed(2)}) tutmuyor: fark ${diff.toFixed(2)}.`)
  if (total != null && debt != null && toMinor(total) !== toMinor(debt)) issues.push('Ekstrenin "Toplam Tutar"ı dönem borcuyla aynı değil.')
  for (const [k, t] of cardTotals) {
    const sum = raw.filter(r => r.card === k && r.date).reduce((s, r) => s + toMinor(r.amount), 0)
    if (!cardTotalOk(k)) issues.push(`*${k} kartının satırları kart toplamını (${t.toFixed(2)}) tutmuyor: fark ${toMajor(sum - toMinor(t)).toFixed(2)}.`)
  }
  if (!quiet && !lines.some(l => l.kind !== 'carry')) issues.push('Ekstrede işlem satırı bulunamadı.')

  return {
    bank: 'burgan', bankLabel: 'Burgan (ON)', type: 'credit_card', currency: 'TRY', cards,
    statementDate, dueDate, prevStatementDate: null, nextStatementDate, nextDueDate, summary: null, lines,
    check: { ok: issues.length === 0, computed, expected: expected ?? NaN, diff, issues },
  }
}
