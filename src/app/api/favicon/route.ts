import { NextResponse } from 'next/server'
import { BoundedCache } from '@/lib/server/bounded-cache'
import { rateLimit } from '@/lib/server/rate-limit'
import { isFaviconDomain } from '@/lib/favicon'

export const dynamic = 'force-dynamic'

/* Google favicon servisini aynı kökten sunar (bkz. lib/favicon.ts). Hedef her
   zaman Google'dır; kullanıcıdan yalnız doğrulanmış bir alan adı alınır. */
const FETCH_TIMEOUT_MS = 5000
const MAX_BYTES = 200_000
const TTL_MS = 24 * 60 * 60 * 1000
const cache = new BoundedCache<{ at: number; body: ArrayBuffer; type: string }>(500)

export async function GET(request: Request) {
  const limited = rateLimit(request, 'favicon')
  if (limited) return limited
  const domain = new URL(request.url).searchParams.get('domain')?.toLowerCase() ?? ''
  if (!isFaviconDomain(domain)) return new NextResponse(null, { status: 400 })

  let hit = cache.get(domain)
  if (!hit || Date.now() - hit.at > TTL_MS) {
    try {
      const res = await fetch(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      const type = res.headers.get('content-type') ?? ''
      if (!res.ok || !type.startsWith('image/')) return new NextResponse(null, { status: 404 })
      const body = await res.arrayBuffer()
      if (body.byteLength > MAX_BYTES) return new NextResponse(null, { status: 404 })
      hit = { at: Date.now(), body, type }
      cache.set(domain, hit)
    } catch {
      return new NextResponse(null, { status: 502 })
    }
  }
  return new NextResponse(hit.body, {
    headers: {
      'content-type': hit.type,
      'cache-control': 'private, max-age=604800',
      'x-content-type-options': 'nosniff',
    },
  })
}
