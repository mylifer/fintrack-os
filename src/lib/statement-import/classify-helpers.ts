import { foldText } from '@/lib/auto-category'
import { deterministicUuid } from '@/lib/utils/id'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { StatementLine } from './statement'
import { merchantKey } from './merchant'
import type { PlanRow, RowOption } from './classify-types'

/* buildImportPlan'in saf yardımcıları (classify.ts'ten ayrıldı). */

// ── Yardımcılar ──────────────────────────────────────────────────────────────

export const DAY = 86_400_000
export const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY
export const dayDiff = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))
export const minor = toMinor
/** Eşleşmeyen iade satırı için "olası mükerrer" penceresi (gün). Bankalar iadeyi
 *  çoğu zaman günler, hatta haftalar sonra işler; elle girilmiş iade ±4 günlük
 *  doğrudan eşleşmeyi kaçırır. Bu pencerede aynı tutarlı iade kaydı varsa satır
 *  "yeni iade" önerilmez, karar sorulur (tek çekimde ±10 gün). */
export const REFUND_DUP_DAYS = 30

/* Taksitli iade satırları için yer tutucu seçenek: `withRefundOptions` bunu
   iadenin TAMAMINI tek kayıt olarak giren 'refund-whole' seçeneğiyle (toplam
   tutar + alıma bağlama) değiştirir. Yer tutucu, seçeneğin satırdaki YERİNİ
   tutar; böylece "önerilen" indeksi satırı kuran yerde kalır. Seçenek orada
   kurulamaz çünkü iadenin bağlanabileceği alımlar (refundLinkFor) daha sonra
   hesaplanır. Plana yer tutucu olarak sızmaz. */
export const WHOLE_REFUND_SLOT: RowOption = { key: 'refund-whole-slot', label: '', actions: [] }

/** Tek iade seçeneğini satıra yerleştirir: yer tutucu varsa onun yerine (öneri
 *  indeksi değişmez), taksitli iadenin tek satırında en başa — "yalnız bu
 *  taksiti gir" bir alt seçenek olarak kalır —, bunların dışında sona. */
export function placeWholeRefund(row: PlanRow, opt: RowOption) {
  const i = row.options.findIndex(o => o.key === WHOLE_REFUND_SLOT.key)
  if (i >= 0) row.options[i] = opt
  else if (row.kind === 'refund' && !row.match && row.recommended === 0) row.options.unshift(opt)
  else row.options.push(opt)
}

/** Yer tutucu seçenek kullanılmadıysa (tek taksitlik "grup" gibi uç durum)
 *  plandan düşer; önerisi ona bakıyorsa karar yeniden sorulur. */
export function dropUnusedSlot(row: PlanRow): PlanRow {
  const i = row.options.findIndex(o => o.key === WHOLE_REFUND_SLOT.key)
  if (i < 0) return row
  return { ...row, options: row.options.filter((_, k) => k !== i), recommended: row.recommended === i ? null : row.recommended }
}

export function isoFromDays(n: number): string {
  const d = new Date(n * DAY)
  return d.toISOString().slice(0, 10)
}

/** Ay ekler; gün kısa ayda ay sonuna sıkışır. */
export function addMonthsIso(iso: string, months: number): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + months, d = +iso.slice(8, 10)
  const first = new Date(Date.UTC(y, m, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

export const fmtTr = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const MON = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
export const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`
export const fmtDayYear = (iso: string) => `${fmtDay(iso)} ${iso.slice(0, 4)}`

/** Bankanın taksit bölüşümü: ilk taksit kalanı taşır, diğerleri eşit
 *  (366,65 / 366,63 / 366,63). İlk taksit ekstreden bilinir. */
export function bankInstallmentAmounts(total: number, count: number, first: number): number[] {
  if (count <= 1) return [total]
  const restMinor = Math.floor((minor(total) - minor(first)) / (count - 1))
  const amounts = [first, ...Array.from({ length: count - 1 }, () => toMajor(restMinor))]
  // Kuruş kalanı son taksite: toplam her durumda birebir korunur
  const drift = minor(total) - amounts.reduce((s, a) => s + minor(a), 0)
  amounts[count - 1] = toMajor(minor(amounts[count - 1]) + drift)
  return amounts
}

/** Satırın alım tarihi: taksit satırının tarihi alım + (k−1) aydır. */
export function purchaseDateOf(line: StatementLine, fallback: string): string {
  const d = line.date ?? fallback
  return line.installment ? addMonthsIso(d, -(line.installment.index - 1)) : d
}

/** Taksit grubunun kimlik tohumu: alım AYI + işyeri + taksit sayısı + toplam
 *  (gün değil: 31'inde yapılan alımın taksitleri kısa aylarda 28'ine kayar). */
export function installmentGroupSeed(accountId: string, line: StatementLine, statementDate: string, occurrence = 0): string {
  const inst = line.installment!
  const month = purchaseDateOf(line, statementDate).slice(0, 7)
  return `stmt-inst:${accountId}:${month}|${merchantKey(line.description)}|${inst.count}|${minor(inst.total)}|${occurrence}`
}

/** Tek satırın kimlik tohumu (aynı gün aynı tutarda aynı işyerinden iki
 *  satır varsa sıra numarası ayırır). */
export function lineSeed(accountId: string, line: StatementLine, statementDate: string, occurrence: number): string {
  return `stmt:${accountId}:${line.date ?? statementDate}|${minor(line.amount ?? 0)}|${merchantKey(line.description)}|${occurrence}`
}

export const txIdFromSeed = (seed: string, index?: number | string) => deterministicUuid(index === undefined ? seed : `${seed}:${index}`)

export const FEE_LABELS: Record<string, string> = {
  'donem faizi': 'Dönem Faizi',
  'gec odeme faizi': 'Geç Ödeme Faizi',
  'gecikme faizi': 'Gecikme Faizi',
  'kkdf + bsmv': 'KKDF + BSMV',
  'nakit avans faizi': 'Nakit Avans Faizi',
}

export function feeLabel(desc: string): string {
  const f = foldText(desc)
  return FEE_LABELS[f] ?? desc.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR').replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toLocaleUpperCase('tr-TR'))
}
