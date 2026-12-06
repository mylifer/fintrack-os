'use client'

import { addDays, format, parseISO } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { getUserId } from '@/lib/auth'
import { today } from '@/lib/utils/date'
import { formatCurrency } from '@/lib/utils/currency'
import { useAccountStore, useDebtStore, usePaymentsStore, useRecurringStore, useTransactionStore } from '@/store'
import { assignCardPayments, buildSchedule, buildTargets, monthOf } from '@/lib/payments/schedule'
import { buildReminders, remindersFingerprint, REMINDER_HORIZON_DAYS, type PushReminder } from './reminders'

/* ── Telefon bildirimleri — istemci tarafı ──────────────────────────────────
   • Abonelik: tarayıcıdan PushSubscription alınır, push_subscriptions'a yazılır.
   • Eşitleme: uygulama açıkken hatırlatma listesi (reminders.ts) hesaplanır ve
     push_reminders'a yazılır; liste değişmediyse hiçbir şey gönderilmez.
   Sunucu tarafı: /api/push/send (her sabah), /api/push/test (deneme). */

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''

export type PushSupport = 'ok' | 'unsupported' | 'ios-needs-install' | 'not-configured'

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported'
  if (!VAPID_PUBLIC_KEY) return 'not-configured'
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (ios && !standalone) return 'ios-needs-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  return 'ok'
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing) return existing
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
}

/** Bu cihazın mevcut aboneliği (yoksa null). */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const padded = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function deviceLabel(): string {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Mac OS X/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  return 'Tarayıcı'
}

/** İzin ister, aboneliği oluşturur ve kaydeder. Hata olursa Türkçe mesaj fırlatır. */
export async function enablePush(): Promise<void> {
  const support = pushSupport()
  if (support !== 'ok') throw new Error('Bu cihazda bildirim açılamıyor.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Bildirim izni verilmedi. Tarayıcı ayarlarından izin verebilirsin.')
  const reg = await registration()
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) })
  const json = sub.toJSON()
  const userId = await getUserId()
  if (!userId) throw new Error('Oturum bulunamadı.')
  const { error } = await supabase.from('push_subscriptions').upsert({
    user_id: userId,
    endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? '',
    auth: json.keys?.auth ?? '',
    device: deviceLabel(),
  }, { onConflict: 'endpoint' })
  if (error) throw new Error('Abonelik kaydedilemedi.')
  resetReminderSync()
  await syncReminders()
}

/** Bu cihazın aboneliğini iptal eder ve kaydını siler. */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe()
}

/** Sunucudan bu cihaza deneme bildirimi gönderir. */
export async function sendTestPush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) throw new Error('Bu cihazda bildirim açık değil.')
  const res = await fetch('/api/push/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  })
  if (!res.ok) throw new Error('Deneme bildirimi gönderilemedi.')
}

/* ── Hatırlatma eşitlemesi ─────────────────────────────────────────────── */

const FP_KEY = 'ft_push_reminders_fp'

export function resetReminderSync(): void {
  try { localStorage.removeItem(FP_KEY) } catch { /* yok */ }
}

/** Store'lardaki güncel veriden hatırlatma listesi. */
export function collectReminders(todayStr: string = today()): PushReminder[] {
  const accounts = useAccountStore.getState().accounts
  const transactions = useTransactionStore.getState().transactions
  const { plans, occurrences } = usePaymentsStore.getState()
  const targets = buildTargets({ accounts, debts: useDebtStore.getState().debts, plans })
  const horizon = format(addDays(parseISO(todayStr), REMINDER_HORIZON_DAYS), 'yyyy-MM-dd')
  const payments = targets.length === 0 ? [] : buildSchedule({
    targets, occurrences, transactions,
    // Dünün son günü "gecikti" hatırlatması için bir önceki ay da dahil
    from: monthOf(format(addDays(parseISO(todayStr), -1), 'yyyy-MM-dd')),
    to: monthOf(horizon), todayStr,
    cardPayments: assignCardPayments(accounts, transactions),
  })
  return buildReminders({
    todayStr, payments, accounts, transactions,
    recurring: useRecurringStore.getState().recurring,
    money: (n, c) => formatCurrency(n, c),
  })
}

let syncing: Promise<void> | null = null

/** Kullanıcının en az bir aboneliği varsa hatırlatmaları sunucuya yazar.
 *  Liste aynı gün içinde değişmediyse ağ çağrısı yapılmaz. */
export function syncReminders(): Promise<void> {
  if (syncing) return syncing
  syncing = (async () => {
    const todayStr = today()
    const list = collectReminders(todayStr)
    const fp = `${todayStr}:${remindersFingerprint(list)}`
    if (localStorage.getItem(FP_KEY) === fp) return
    const userId = await getUserId()
    if (!userId) return
    const { count, error: countErr } = await supabase
      .from('push_subscriptions').select('id', { count: 'exact', head: true })
    if (countErr || !count) return
    // Gönderilmemiş gelecek hatırlatmalar silinip yeniden yazılır; gönderilmiş
    // olanlar (sent_at dolu) kalır ve tekil anahtar sayesinde tekrar gitmez.
    const del = await supabase.from('push_reminders').delete().is('sent_at', null).gte('fire_date', todayStr)
    if (del.error) return
    if (list.length > 0) {
      const rows = list.map(r => ({ user_id: userId, key: r.key, fire_date: r.fireDate, title: r.title, body: r.body, url: r.url }))
      const ins = await supabase.from('push_reminders').upsert(rows, { onConflict: 'user_id,key,fire_date', ignoreDuplicates: true })
      if (ins.error) return
    }
    localStorage.setItem(FP_KEY, fp)
  })().catch(err => { console.warn('[push:sync]', err) }).finally(() => { syncing = null })
  return syncing
}
