import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { istanbulDay, pushConfigured, sendPush, serviceClient, type StoredSubscription } from '@/lib/server/push'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Tek seferde bir kullanıcıya en çok bu kadar ayrı bildirim; fazlası tek
 *  özet bildirimde toplanır (telefon bildirim yağmuruna dönmesin). */
const MAX_PER_USER = 4

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const got = Buffer.from(request.headers.get('authorization') ?? '')
  const want = Buffer.from(`Bearer ${secret}`)
  return got.length === want.length && timingSafeEqual(got, want)
}

interface ReminderRow { id: string; user_id: string; key: string; title: string; body: string; url: string | null }

/** Vercel zamanlayıcısı her sabah çağırır (vercel.json). Bugünün (ve dün
 *  kaçırılmış) gönderilmemiş hatırlatmalarını kullanıcının tüm cihazlarına yollar. */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = serviceClient()
  if (!db || !pushConfigured()) return NextResponse.json({ error: 'not_configured' }, { status: 503 })

  const todayStr = istanbulDay()
  const yesterday = istanbulDay(new Date(Date.now() - 24 * 60 * 60 * 1000))
  const { data: reminders, error } = await db.from('push_reminders')
    .select('id, user_id, key, title, body, url')
    .is('sent_at', null).gte('fire_date', yesterday).lte('fire_date', todayStr)
    .order('fire_date').limit(5000)
  if (error) return NextResponse.json({ error: 'query_failed' }, { status: 500 })
  if (!reminders?.length) return NextResponse.json({ sent: 0 })

  const byUser = new Map<string, ReminderRow[]>()
  for (const r of reminders as ReminderRow[]) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r])

  const { data: subs } = await db.from('push_subscriptions')
    .select('user_id, endpoint, p256dh, auth').in('user_id', [...byUser.keys()])
  const subsByUser = new Map<string, StoredSubscription[]>()
  for (const s of (subs ?? []) as (StoredSubscription & { user_id: string })[]) {
    subsByUser.set(s.user_id, [...(subsByUser.get(s.user_id) ?? []), s])
  }

  let sent = 0
  const done: string[] = []
  const gone = new Set<string>()
  for (const [userId, rows] of byUser) {
    const devices = subsByUser.get(userId) ?? []
    if (devices.length === 0) continue
    const single = rows.slice(0, rows.length > MAX_PER_USER ? MAX_PER_USER - 1 : MAX_PER_USER)
    const payloads = single.map(r => ({ title: r.title, body: r.body, url: r.url, tag: r.key }))
    if (rows.length > single.length) {
      const rest = rows.slice(single.length)
      payloads.push({
        title: `${rest.length} hatırlatma daha`,
        body: rest.map(r => r.title).slice(0, 3).join(' · '),
        url: '/dashboard', tag: 'summary',
      })
    }
    let delivered = false
    for (const p of payloads) {
      for (const d of devices) {
        if (gone.has(d.endpoint)) continue
        const res = await sendPush(d, p)
        if (res === 'ok') { delivered = true; sent++ }
        else if (res === 'gone') gone.add(d.endpoint)
      }
    }
    if (delivered) done.push(...rows.map(r => r.id))
  }

  if (done.length) await db.from('push_reminders').update({ sent_at: new Date().toISOString() }).in('id', done)
  if (gone.size) await db.from('push_subscriptions').delete().in('endpoint', [...gone])
  return NextResponse.json({ sent, reminders: done.length, removed: gone.size })
}
