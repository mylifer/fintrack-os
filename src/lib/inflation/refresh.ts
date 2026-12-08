import { addMonths, type TufeMonth } from './tcmb'
import { applyTufeExtra, TUFE_EXTRA_KEY, tufeLast } from './index'

/* ── TÜFE'yi kendiliğinden güncelle ──────────────────────────────────────────
   TÜİK her ayın 3'ünde bir önceki ayı açıklar. Elimizdeki son ay, açıklanmış
   olması gereken aydan eskiyse /api/tufe sorulur (en çok 6 saatte bir); gelen
   aylar doğrulanıp localStorage'a yazılır ve endekse eklenir. Hiçbir şey
   eksik değilse istek atılmaz. Hata sessizce yutulur: veri gömülü haliyle
   çalışmaya devam eder ("TÜFE <ay>'a kadar"). */

const ATTEMPT_KEY = 'fintrack.tufeAttempt.v1'
const RETRY_MS = 6 * 60 * 60 * 1000

/** Bugün itibarıyla açıklanmış olması gereken son ay ('yyyy-MM'). */
export function expectedLatest(now: Date): string {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return addMonths(month, now.getDate() >= 3 ? -1 : -2)
}

export function needsRefresh(now: Date, last: string, lastAttempt: number | null): boolean {
  if (last >= expectedLatest(now)) return false
  return lastAttempt === null || now.getTime() - lastAttempt >= RETRY_MS
}

/** Yeni ay eklendiyse sayısını, eklenmediyse 0 döner. */
export async function refreshTufe(now = new Date()): Promise<number> {
  try {
    const raw = localStorage.getItem(ATTEMPT_KEY)
    if (!needsRefresh(now, tufeLast(), raw ? Number(raw) : null)) return 0
    localStorage.setItem(ATTEMPT_KEY, String(now.getTime()))
    const res = await fetch('/api/tufe', { cache: 'no-store' })
    if (!res.ok) return 0
    const body = await res.json() as { months?: TufeMonth[] }
    if (!Array.isArray(body.months)) return 0
    const before = tufeLast()
    const added = applyTufeExtra(body.months)
    if (added > 0) localStorage.setItem(TUFE_EXTRA_KEY, JSON.stringify({ months: body.months }))
    return tufeLast() > before ? added : 0
  } catch {
    return 0
  }
}
