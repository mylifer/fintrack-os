import { TUFE_FIRST, TUFE_LAST, TUFE_MONTHLY_PCT } from './tufe-data'
import { newMonthsAfter, type TufeMonth } from './tcmb'

/* ── Enflasyon: "bugünün parası" ────────────────────────────────────────────
   Geçmişteki bir tutar, aradaki TÜFE artışı kadar büyütülerek bugünün parasına
   çevrilir: tutar × endeks(son ay) / endeks(tutarın ayı). Endeks, aylık %
   değişimlerin zincirlenmesiyle kurulur (TUFE_FIRST'ten bir önceki ay = 100).

   Aylık çözünürlük: aynı ay içindeki günler aynı endeksi kullanır. Açıklanmamış
   aylar (bu ay, geçen ay henüz açıklanmadıysa) son açıklanan aya eşitlenir — o
   aralıkta enflasyon sıfır sayılır; arayüz "TÜFE <ay>'a kadar" diye belirtir.
   TUFE_FIRST'ten önceki tarihler için değer yoktur (null). */

export { TUFE_FIRST, TUFE_LAST }

const [FY, FM] = TUFE_FIRST.split('-').map(Number)

/* Gömülü veri + TCMB'den sonradan gelen aylar (refresh.ts, localStorage).
   Yeni aylar açılışta önbellekten eklenir; bu oturumda gelenler bir sonraki
   açılışta (ya da applyTufeExtra'dan sonra çizilen grafiklerde) görünür. */
export const TUFE_EXTRA_KEY = 'fintrack.tufeExtra.v1'

let lastMonth: string = TUFE_LAST
let INDEX: number[] = []
let LAST_INDEX = 100

function rebuild(extra: readonly TufeMonth[]): void {
  const out = [100]
  for (const p of TUFE_MONTHLY_PCT) out.push(out[out.length - 1] * (1 + p / 100))
  for (const m of extra) out.push(out[out.length - 1] * (1 + m.pct / 100))
  INDEX = out
  LAST_INDEX = out[out.length - 1]
  lastMonth = extra.length ? extra[extra.length - 1].month : TUFE_LAST
}

/** TCMB'den gelen ayları ekler; yalnız doğrulananlar (newMonthsAfter) kalır.
 *  Eklenen ay sayısını döner. */
export function applyTufeExtra(months: readonly TufeMonth[]): number {
  const extra = newMonthsAfter(months, TUFE_MONTHLY_PCT, TUFE_FIRST, TUFE_LAST)
  rebuild(extra)
  return extra.length
}

function readCachedExtra(): TufeMonth[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(TUFE_EXTRA_KEY)
    const v = raw ? JSON.parse(raw) : null
    return Array.isArray(v?.months) ? v.months : []
  } catch { return [] }
}

rebuild([])
applyTufeExtra(readCachedExtra())

/** Verinin son ayı ('yyyy-MM') — gömülü ya da TCMB'den sonradan gelen. */
export function tufeLast(): string { return lastMonth }

/** 'yyyy-MM' ya da 'yyyy-MM-dd' tarihinin ay sonu endeksi; veri öncesiyse null. */
export function tufeIndex(date: string): number | null {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7))
  if (!Number.isFinite(y) || !Number.isFinite(m)) return null
  const k = (y - FY) * 12 + (m - FM) + 1   // INDEX[k] = k. ayın sonu
  if (k < 1) return null
  return INDEX[Math.min(k, INDEX.length - 1)]
}

/** `date` tarihindeki tutarın bugünün (son açıklanan ayın) parasıyla karşılığı. */
export function toTodayMoney(amount: number, date: string): number | null {
  const i = tufeIndex(date)
  return i === null ? null : (amount * LAST_INDEX) / i
}

/** `from` tarihindeki tutarın `to` tarihinin parasıyla karşılığı. */
export function toMoneyOf(amount: number, from: string, to: string): number | null {
  const a = tufeIndex(from), b = tufeIndex(to)
  return a === null || b === null ? null : (amount * b) / a
}

/** İki tarih arasındaki birikimli enflasyon (%). */
export function inflationBetween(from: string, to: string): number | null {
  const a = tufeIndex(from), b = tufeIndex(to)
  return a === null || b === null ? null : (b / a - 1) * 100
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
/** "Kasım 2026" — verinin son ayı. */
export function tufeLastLabel(): string {
  const last = tufeLast()
  return `${MONTHS[Number(last.slice(5, 7)) - 1]} ${last.slice(0, 4)}`
}

/** Ortadaki gün ('yyyy-MM-dd') — bir dönemin fiyat düzeyini temsil eder. */
function midDay(range: { from: string; to: string }): string {
  const a = Date.parse(`${range.from}T00:00:00Z`), b = Date.parse(`${range.to}T00:00:00Z`)
  return new Date((a + b) / 2).toISOString().slice(0, 10)
}

export interface PeriodChange {
  /** Bildiğin (nominal) değişim %, önceki 0 ise null. */
  nominal: number | null
  /** Önceki dönem tutarı bu dönemin parasına çevrilerek bulunan değişim %. */
  real: number | null
}

/** Bu dönem ile karşılaştırma dönemi arasındaki nominal ve gerçek değişim.
 *  Önceki tutar, iki dönemin ortası arasındaki TÜFE artışı kadar büyütülür. */
export function periodChange(
  current: number, prev: number,
  range: { from: string; to: string }, prevRange: { from: string; to: string },
): PeriodChange {
  const pct = (c: number, p: number) => (p === 0 ? null : ((c - p) / Math.abs(p)) * 100)
  const from = midDay(prevRange), to = midDay(range)
  // İki dönem farklı aylarda ama aynı endekse düşüyorsa (ikisi de açıklanmış
  // son aydan sonra) aradaki enflasyon bilinmiyor: "gerçek" gösterilmez —
  // sıfır enflasyonla hesaplanmış bir rakam yanıltır.
  const unknown = from.slice(0, 7) !== to.slice(0, 7) && from.slice(0, 7) >= tufeLast()
  const prevReal = unknown ? null : toMoneyOf(prev, from, to)
  return { nominal: pct(current, prev), real: prevReal === null ? null : pct(current, prevReal) }
}
