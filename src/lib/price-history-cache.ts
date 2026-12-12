/* ── Geçmiş fiyat serileri (cihazda) ─────────────────────────────────────────
   /api/prices/history her istekte TEFAS'a, Yahoo'ya ya da kur CDN'ine gider.
   Kaynak kapalıyken (12 Ara 2026: TEFAS planlı bakımda) seri gelmiyor ve
   grafikler "Veri alınamadı" diyor, net varlık grafiği düzleşiyor, dönem
   getirileri sıfırlanıyordu.

   Her başarılı seri varlık + kod anahtarıyla localStorage'a birleştirilerek
   yazılır (tarih bazında; yeni gelen eskiyi ezer). İstek düşer ya da boş
   dönerse saklanan seri `from`dan kırpılıp aynı biçimde (200, JSON dizi)
   döner; çağıran farkı bilmez. Saklı seri yoksa asıl yanıt/hata aynen döner.
   Kalıcı kayıtlara yazılmaz; çıkışta localStorage temizlenir (auth.ts). */

export interface HistoryPoint { date: string; price: number }

const PREFIX = 'fintrack:price-hist:'
/** Seri başına tavan (~11 yıl iş günü); localStorage kotasını korur. */
const MAX_POINTS = 4000

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** URL'deki asset + code seri anahtarıdır; `from` değildir (aynı seri farklı başlangıçla istenir). */
export function seriesKey(url: string): string | null {
  try {
    const u = new URL(url, 'http://x')
    const asset = u.searchParams.get('asset')
    if (!asset) return null
    const code = (u.searchParams.get('code') ?? '').toUpperCase()
    return `${asset}|${code}`
  } catch {
    return null
  }
}

function fromOf(url: string): string {
  try { return new URL(url, 'http://x').searchParams.get('from') ?? '' } catch { return '' }
}

export function readSeries(key: string): HistoryPoint[] {
  const ls = storage()
  if (!ls) return []
  try {
    const raw = ls.getItem(PREFIX + key)
    if (!raw) return []
    const rows = JSON.parse(raw) as unknown
    if (!Array.isArray(rows)) return []
    const out: HistoryPoint[] = []
    for (const r of rows) {
      if (Array.isArray(r) && typeof r[0] === 'string' && DATE_RE.test(r[0]) && typeof r[1] === 'number' && Number.isFinite(r[1]) && r[1] > 0) {
        out.push({ date: r[0], price: r[1] })
      }
    }
    return out
  } catch {
    return []
  }
}

/** Gelen noktaları saklı seriyle tarih bazında birleştirir. */
export function mergeSeries(key: string, points: readonly HistoryPoint[]): void {
  const ls = storage()
  if (!ls || !points.length) return
  const byDate = new Map<string, number>()
  for (const p of readSeries(key)) byDate.set(p.date, p.price)
  for (const p of points) {
    if (p && typeof p.date === 'string' && DATE_RE.test(p.date) && typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0) {
      byDate.set(p.date, p.price)
    }
  }
  const rows = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-MAX_POINTS)
  try {
    ls.setItem(PREFIX + key, JSON.stringify(rows))
  } catch { /* kota: saklamadan devam */ }
}

function fallback(key: string, from: string): Response | null {
  const pts = readSeries(key).filter(p => p.date >= from)
  if (!pts.length) return null
  return new Response(JSON.stringify(pts), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'X-Price-History': 'cached' },
  })
}

/** `fetch` yerine: /api/prices/history isteği. Başarılı seriyi saklar; kaynak
 *  düşerse saklanan seriyi döner. İptal (AbortError) olduğu gibi fırlatılır. */
export async function fetchPriceHistory(url: string, init?: RequestInit): Promise<Response> {
  const key = seriesKey(url)
  if (!key) return fetch(url, init)
  const from = fromOf(url)
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (err) {
    if (init?.signal?.aborted) throw err
    const cached = fallback(key, from)
    if (cached) return cached
    throw err
  }
  if (!res.ok) return fallback(key, from) ?? res
  try {
    const data = await res.clone().json() as unknown
    if (Array.isArray(data) && data.length) {
      mergeSeries(key, data as HistoryPoint[])
      return res
    }
    // Boş seri (kaynak o aralıkta hiç veri vermedi): saklı varsa o
    return fallback(key, from) ?? res
  } catch {
    return res
  }
}
