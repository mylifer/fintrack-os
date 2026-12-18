import { format, startOfMonth, endOfMonth, subMonths, startOfYear, endOfYear, subYears } from 'date-fns'
import { tr } from 'date-fns/locale'

/* Ayarlar → İşlemleri dışa aktar: tarih aralığı. Takvim yerine hazır
   seçenekler (Bu ay, Geçen ay, Son 3 ay…) ve "Özel" için iki ay listesi
   (yalnız işlemi olan aylar). Kullanıcı talebi, 18 Ara 2026. */

export type ExportRangePreset =
  | 'all' | 'this-month' | 'last-month' | 'last-3' | 'this-year' | 'last-year' | 'custom'

export const EXPORT_RANGE_PRESETS: { key: ExportRangePreset; label: string }[] = [
  { key: 'all',        label: 'Tümü' },
  { key: 'this-month', label: 'Bu ay' },
  { key: 'last-month', label: 'Geçen ay' },
  { key: 'last-3',     label: 'Son 3 ay' },
  { key: 'this-year',  label: 'Bu yıl' },
  { key: 'last-year',  label: 'Geçen yıl' },
  { key: 'custom',     label: 'Özel' },
]

export interface DateRange { from: string; to: string }

const day = (d: Date) => format(d, 'yyyy-MM-dd')

/** "2026-03" → { from: 2026-03-01, to: 2026-03-31 } */
function monthBounds(ym: string): DateRange {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1, 1)
  return { from: day(startOfMonth(d)), to: day(endOfMonth(d)) }
}

/** Seçimin kapsadığı günler (iki uç dahil). `null` = tarih sınırı yok. Özel
 *  aralıkta aylar ters seçildiyse yer değiştirir. */
export function exportRange(
  preset: ExportRangePreset,
  custom: { from: string; to: string } | null = null,
  now: Date = new Date(),
): DateRange | null {
  switch (preset) {
    case 'all':        return null
    case 'this-month': return { from: day(startOfMonth(now)), to: day(endOfMonth(now)) }
    case 'last-month': {
      const p = subMonths(now, 1)
      return { from: day(startOfMonth(p)), to: day(endOfMonth(p)) }
    }
    case 'last-3':     return { from: day(startOfMonth(subMonths(now, 2))), to: day(endOfMonth(now)) }
    case 'this-year':  return { from: day(startOfYear(now)), to: day(endOfYear(now)) }
    case 'last-year': {
      const p = subYears(now, 1)
      return { from: day(startOfYear(p)), to: day(endOfYear(p)) }
    }
    case 'custom': {
      if (!custom?.from || !custom.to) return null
      const [a, b] = custom.from <= custom.to ? [custom.from, custom.to] : [custom.to, custom.from]
      return { from: monthBounds(a).from, to: monthBounds(b).to }
    }
  }
}

/** Tarih ('yyyy-MM-dd…') aralıkta mı; aralık yoksa her tarih geçer. */
export function inExportRange(date: string, range: DateRange | null): boolean {
  if (!range) return true
  const d = date.slice(0, 10)
  return d >= range.from && d <= range.to
}

/** İşlemi olan aylar, yeniden eskiye: [{ value: '2026-12', label: 'Aralık 2026' }] */
export function monthsWithData(dates: Iterable<string>): { value: string; label: string }[] {
  const set = new Set<string>()
  for (const d of dates) if (/^\d{4}-\d{2}/.test(d)) set.add(d.slice(0, 7))
  return [...set].sort().reverse().map(ym => {
    const [y, m] = ym.split('-').map(Number)
    return { value: ym, label: format(new Date(y, m - 1, 1), 'LLLL yyyy', { locale: tr }) }
  })
}

/** Dosya adına eklenecek kısım: "-2026-11-01_2026-11-30" ya da "". */
export function exportRangeSlug(range: DateRange | null): string {
  return range ? `-${range.from}_${range.to}` : ''
}
