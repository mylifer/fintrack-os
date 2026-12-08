import { NextResponse } from 'next/server'
import { rateLimit } from '@/lib/server/rate-limit'
import { parseTcmbTufe, TCMB_TUFE_URL, type TufeMonth } from '@/lib/inflation/tcmb'

/* TÜFE aylık % değişimleri (TCMB). İstemci yalnız gömülü verisinden sonra
   açıklanması gereken bir ay eksikken sorar (lib/inflation/refresh.ts);
   başarılı sonuç süreçte 6 saat tutulur. Son 36 ay döner — istemci ortak
   aylarla kendi gömülü verisini karşılaştırıp yenileri doğrular. */

export const dynamic = 'force-dynamic'

const TTL_MS = 6 * 60 * 60 * 1000
let cached: { at: number; months: TufeMonth[] } | null = null

export async function GET(request: Request) {
  const limited = rateLimit(request, 'tufe')
  if (limited) return limited
  if (cached && Date.now() - cached.at < TTL_MS) return ok(cached.months)
  try {
    const res = await fetch(TCMB_TUFE_URL, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return NextResponse.json({ error: 'upstream' }, { status: 502 })
    const months = parseTcmbTufe(await res.text()).slice(-36)
    if (months.length === 0) return NextResponse.json({ error: 'parse' }, { status: 502 })
    cached = { at: Date.now(), months }
    return ok(months)
  } catch {
    return NextResponse.json({ error: 'upstream' }, { status: 502 })
  }
}

function ok(months: TufeMonth[]) {
  return NextResponse.json({ months }, { headers: { 'Cache-Control': 'private, max-age=3600' } })
}
