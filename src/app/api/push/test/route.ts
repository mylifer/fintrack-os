import { NextResponse } from 'next/server'
import { rateLimit, USER_ID_HEADER } from '@/lib/server/rate-limit'
import { pushConfigured, sendPush, serviceClient } from '@/lib/server/push'

export const dynamic = 'force-dynamic'

/** Ayarlar → "Deneme gönder": oturumdaki kullanıcının KENDİ kayıtlı aboneliğine
 *  (endpoint ile seçilir) deneme bildirimi yollar. Kullanıcı kimliği proxy'nin
 *  doğruladığı başlıktan gelir; başka kullanıcının aboneliği seçilemez. */
export async function POST(request: Request) {
  const limited = rateLimit(request, 'pushTest')
  if (limited) return limited
  const uid = request.headers.get(USER_ID_HEADER)
  if (!uid) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = serviceClient()
  if (!db || !pushConfigured()) return NextResponse.json({ error: 'not_configured' }, { status: 503 })

  let endpoint = ''
  try {
    const body = await request.json() as { endpoint?: unknown }
    if (typeof body.endpoint === 'string') endpoint = body.endpoint.slice(0, 2048)
  } catch { /* boş gövde */ }
  if (!endpoint) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

  const { data: sub } = await db.from('push_subscriptions')
    .select('endpoint, p256dh, auth').eq('user_id', uid).eq('endpoint', endpoint).maybeSingle()
  if (!sub) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const result = await sendPush(sub, {
    title: 'FinTrack bildirimleri açık',
    body: 'Ödeme günleri ve hatırlatmalar bu cihaza gelecek.',
    url: '/settings#bildirimler',
    tag: 'test',
  })
  if (result === 'gone') await db.from('push_subscriptions').delete().eq('endpoint', endpoint)
  return result === 'ok'
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: result }, { status: 502 })
}
