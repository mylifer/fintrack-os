import { differenceInCalendarDays, differenceInCalendarMonths, endOfMonth, format, isLastDayOfMonth, parseISO, subDays, subMonths, subYears } from 'date-fns'

/* Karşılaştırma dönemi (Raporlar → Gelişmiş Analiz, Aylık Özet):
   - 'previous': hemen önceki aralık. Aralık TAM takvim aylarıysa (Bu Ay, Son 3
     Ay, Bu Yıl) aynı sayıda önceki tam ay: Eylül → 1–31 Ağustos (gün sayısıyla
     kaydırmak 2–31 Ağustos verirdi). Diğer aralıklarda aynı uzunlukta önceki
     günler (10 günlük aralık → önceki 10 gün).
   - 'year':     aynı tarihlerin bir yıl öncesi (Eylül 2026 → Eylül 2025) —
     mevsimsellik (bayram, tatil, okul açılışı) yüzünden aylık harcamayı
     önceki ayla değil geçen yılın aynı ayıyla kıyaslamak çoğu zaman daha
     anlamlıdır. 29 Şubat → 28 Şubat (date-fns subYears). */

export type CompareMode = 'previous' | 'year'

type DateRange = { from: string; to: string }

/** `asOf` verilirse ve aralık henüz bitmediyse kıyas aralığı da aynı geçen
 *  süreye kırpılır (bkz. clipToElapsed) — akış (gelir/gider) kıyasları için. */
export function comparisonRange(range: DateRange, mode: CompareMode, asOf?: string): DateRange {
  const prev = fullComparisonRange(range, mode)
  return asOf ? clipToElapsed(range, prev, asOf) : prev
}

function fullComparisonRange(range: DateRange, mode: CompareMode): DateRange {
  const from = parseISO(range.from)
  const to = parseISO(range.to)
  if (mode === 'year') {
    return { from: format(subYears(from, 1), 'yyyy-MM-dd'), to: format(subYears(to, 1), 'yyyy-MM-dd') }
  }
  if (from.getDate() === 1 && isLastDayOfMonth(to)) {
    const months = differenceInCalendarMonths(to, from) + 1
    return {
      from: format(subMonths(from, months), 'yyyy-MM-dd'),
      to:   format(endOfMonth(subMonths(to, months)), 'yyyy-MM-dd'),
    }
  }
  const days = differenceInCalendarDays(to, from) + 1
  return { from: format(subDays(from, days), 'yyyy-MM-dd'), to: format(subDays(from, 1), 'yyyy-MM-dd') }
}

/* SÜREN DÖNEM: aralık bugün henüz bitmediyse (from ≤ asOf < to) içinde yalnız
   bugüne kadarki günler vardır; bunu önceki TAM dönemle kıyaslamak her dönem
   başında "harcama düştü ▼ %67" gösterir. Kıyas aralığı da aynı geçen süreye
   kırpılır — Aylık Özet'in (monthly-summary.ts monthSlice) kuralı:
     - takvim ayına hizalı kıyas (Bu Ay ↔ Kasım, Bu Yıl ↔ geçen yıl, geçen
       yılın aynı ayı): aynı ay gününe kadar — 1–10 Ara ↔ 1–10 Kas; kısa ayda
       ay sonuna (30 Mar ↔ 1–28 Şub);
     - diğerleri (hafta, özel aralık): geçen gün sayısı kadar — Pzt–Per ↔ Pzt–Per.
   Biten ya da başlamamış aralıkta kıyas aralığı olduğu gibi döner. Net varlık
   gibi STOK değerlerde kullanılmaz: onlar dönem sonuyla kıyaslanır. */
export function clipToElapsed(range: DateRange, prev: DateRange, asOf: string): DateRange {
  if (!(range.from <= asOf && asOf < range.to)) return prev
  const from = parseISO(range.from)
  const prevFrom = parseISO(prev.from)
  const now = parseISO(asOf)
  const monthsBack = differenceInCalendarMonths(from, prevFrom)
  const monthAligned = from.getDate() === 1 && prevFrom.getDate() === 1 && monthsBack > 0
  const end = monthAligned
    ? subMonths(now, monthsBack)
    : subDays(now, differenceInCalendarDays(from, prevFrom))
  const endStr = format(end, 'yyyy-MM-dd')
  const to = endStr < prev.to ? endStr : prev.to
  return { from: prev.from, to: to < prev.from ? prev.from : to }
}

/** Yüzde değişim; önceki 0 ise ve şimdiki > 0 ise null ("yeni"). */
export function pctChange(current: number, prev: number): number | null {
  if (prev === 0) return current === 0 ? 0 : null
  return ((current - prev) / Math.abs(prev)) * 100
}
