/* ── TCMB TÜFE tablosu ───────────────────────────────────────────────────────
   TCMB → İstatistikler → Enflasyon Verileri → Tüketici Fiyatları sayfasındaki
   tablo: her satır "AA-YYYY | yıllık % | aylık %". Sunucu rotası
   (/api/tufe) sayfayı çeker, bu ayrıştırıcıdan geçirir; istemci yalnız
   doğrulanmış ay listesini görür. Saf fonksiyonlar — testlenir. */

export interface TufeMonth {
  /** 'yyyy-MM' */
  month: string
  /** Aylık % değişim */
  pct: number
}

export const TCMB_TUFE_URL =
  'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Enflasyon+Verileri/Tuketici+Fiyatlari'

const ROW = /<tr[^>]*>\s*<td[^>]*>\s*(\d{2})-(\d{4})\s*<\/td>\s*<td[^>]*>\s*(-?[\d.,]+)\s*<\/td>\s*<td[^>]*>\s*(-?[\d.,]+)\s*<\/td>/gi

/** Sayfadaki ay satırlarını eskiden yeniye sıralı döner. Biçim tanınmazsa boş. */
export function parseTcmbTufe(html: string): TufeMonth[] {
  const byMonth = new Map<string, number>()
  for (const m of html.matchAll(ROW)) {
    const mm = Number(m[1]), yyyy = Number(m[2])
    const pct = Number(m[4].replace(',', '.'))
    if (mm < 1 || mm > 12 || !Number.isFinite(pct)) continue
    byMonth.set(`${yyyy}-${String(mm).padStart(2, '0')}`, pct)
  }
  return [...byMonth].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, pct]) => ({ month, pct }))
}

/** 'yyyy-MM' + n ay */
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1 + n
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12
  return `${yy}-${String(mm + 1).padStart(2, '0')}`
}

/**
 * Gömülü verinin (`base`, son ayı `baseLast`) ardına eklenecek ayları seçer.
 * Güvenlik: ortak aylar gömülü veriyle (yuvarlama payıyla) aynı olmalı —
 * değilse sayfa biçimi değişmiş ya da yanlış tablo okunmuştur, hiçbir şey
 * eklenmez. Yeni aylar boşluksuz ardışık ve makul aralıkta (-10 … 50) olmalı.
 */
export function newMonthsAfter(
  months: readonly TufeMonth[], base: readonly number[], baseFirst: string, baseLast: string,
): TufeMonth[] {
  if (months.length === 0) return []
  let overlap = 0
  for (const { month, pct } of months) {
    if (month > baseLast || month < baseFirst) continue
    const k = monthsBetween(baseFirst, month)
    if (Math.abs(base[k] - pct) > 0.011) return []
    overlap++
  }
  if (overlap < 3) return []
  const out: TufeMonth[] = []
  let want = addMonths(baseLast, 1)
  for (const m of months) {
    if (m.month <= baseLast) continue
    if (m.month !== want || m.pct < -10 || m.pct > 50) break
    out.push(m)
    want = addMonths(want, 1)
  }
  return out
}

function monthsBetween(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))
}
