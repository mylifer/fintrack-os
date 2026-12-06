import webpush from 'web-push'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/* ── Web Push gönderimi — sunucu ───────────────────────────────────────────
   Anahtarlar Vercel ortam değişkenlerinden gelir; biri eksikse gönderim
   yapılmaz (özellik sessizce kapalı kalır). */

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
]

/** Abonelik adresi bilinen bir tarayıcı bildirim servisine mi gidiyor? Sunucu
 *  bu adrese istek attığı için keyfi adresler (iç ağ vb.) reddedilir. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL
  try { url = new URL(endpoint) } catch { return false }
  if (url.protocol !== 'https:' || url.port !== '') return false
  return PUSH_HOSTS.some(re => re.test(url.hostname))
}

/** İstanbul takvim günü (yyyy-MM-dd). */
export function istanbulDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT)
}

let vapidSet = false
function ensureVapid() {
  if (vapidSet) return
  webpush.setVapidDetails(process.env.VAPID_SUBJECT!, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!)
  vapidSet = true
}

export interface StoredSubscription { endpoint: string; p256dh: string; auth: string }
export interface PushPayload { title: string; body: string; url?: string | null; tag?: string }

/** 'ok' | 'gone' (abonelik iptal — silinmeli) | 'error' */
export async function sendPush(sub: StoredSubscription, payload: PushPayload): Promise<'ok' | 'gone' | 'error'> {
  if (!isAllowedPushEndpoint(sub.endpoint)) return 'gone'
  ensureVapid()
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 60 * 60 * 12, urgency: 'normal' },
    )
    return 'ok'
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode
    if (status === 404 || status === 410) return 'gone'
    console.error('[push:send]', status ?? err)
    return 'error'
  }
}

/** RLS'yi aşan sunucu istemcisi — yalnız zamanlayıcı rotası kullanır. */
export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}
