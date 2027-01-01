/* ── Abonelik yenileme günleri ───────────────────────────────────────────────
   "Gelecek ay hangi gün hangi abonelik yenilenecek?" (kullanıcı, 25 Ara 2026).
   Abonelik kaydı etiketli işlemlerden türediği için yenileme günü kayıtlı değil:

   1. Aboneliğe denk gelen AKTİF tekrarlayan şablon varsa tarih ve tutar ondandır.
   2. Yoksa her ödeme kendi döneminden (1/3/6/12 ay) sonraya uzatılır. Beklenen
      günün ±6 gününde yeni bir ödeme varsa eskisi "devam etmiş" sayılır ve
      yalnız yenisi uzar. Böylece aynı markanın ayda iki ayrı ödemesi (Apple'da
      iCloud + Music) iki ayrı yenileme olur.
   3. Dönem aylık sayılır; uzun dönem kanıt ister (`periodOf`). Ara verip geri
      dönülen aylık abonelik "3 ayda bir" sanılıp sıradaki ay kaybolmasın.

   Beklenen günü 45 günden çok geçmiş ödeme bitmiş aboneliktir, uzatılmaz. Süre
   geniş: ekstreler ay sonunda topluca yüklenebiliyor.
   Saf modül; iOS karşılığı SubscriptionRenewals.swift, kural değişirse ikisi de. */

import type { CurrencyCode, RecurringTransaction, Transaction } from '@/types'
import type { Brand } from '@/lib/subscriptions/brands'
import type { SubscriptionGroup } from './subscriptions'
import { linkRecurringToSubscriptions } from './subscriptions'
import { recurringOccurrences } from './recurrence'
import { amountAt } from './recurring-amount'
import { baseAmount, toBaseTry } from './fx'

const MATCH_DAYS = 6
const STALE_DAYS = 45
const PERIODS = [1, 3, 6, 12] as const

export interface SubscriptionCalendarItem {
  /** Benzersiz satır anahtarı */
  id: string
  groupKey: string
  brand: Brand | null
  name: string
  date: string
  amount: number
  currency: CurrencyCode
  amountTry: number
  /** paid: kayıtlı ödeme · planned: tekrarlayan şablondan · estimate: son ödemeye göre */
  kind: 'paid' | 'planned' | 'estimate'
}

const dayNo = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/** `anchor` gününü koruyarak n ay ileri (kısa ayda ay sonu). */
export function addMonthsAnchored(iso: string, n: number, anchor: number): string {
  const [y, m] = iso.split('-').map(Number)
  const idx = y * 12 + (m - 1) + n
  const ny = Math.floor(idx / 12), nm = (idx % 12) + 1
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(anchor, last)).padStart(2, '0')}`
}

/** Bugüne göre takvim günü farkı: "bugün" / "yarın" / "12 gün sonra" / "3 gün önce". */
export function untilLabel(iso: string, todayStr: string): string {
  const n = dayNo(iso) - dayNo(todayStr)
  return n === 0 ? 'bugün' : n === 1 ? 'yarın' : n > 0 ? `${n} gün sonra` : `${-n} gün önce`
}

const near = (a: string, b: string) => Math.abs(dayNo(a) - dayNo(b)) <= MATCH_DAYS

interface Lead { tx: Transaction; months: number; anchor: number; next: string }

/** Aynı aboneliğin ücreti mi: aynı para birimi, en çok iki kat fark (zam payı). */
const similar = (a: Transaction, b: Transaction) =>
  a.currency === b.currency && a.amount <= b.amount * 2 && b.amount <= a.amount * 2

/** `tx`'in dönemi ve o dönemin önceki ödemesi. Aylık için tek eşleşme yeter. Uzun
 *  dönemde tutar benzemeli ve arada benzer ödeme olmamalı; 3 ve 6 aylıkta aralık
 *  iki kez üst üste görülmeli. Kanıt yoksa aylık. */
function periodOf(tx: Transaction, txs: readonly Transaction[]): { months: number; prev?: Transaction } {
  const date = tx.date.slice(0, 10)
  const day = Number(date.slice(8, 10))
  const back = (n: number, ok: (t: Transaction) => boolean) => {
    const expected = addMonthsAnchored(date, -n, day)
    return txs.find(t => t !== tx && t.date.slice(0, 10) < date && near(t.date.slice(0, 10), expected) && ok(t))
  }
  for (const p of PERIODS) {
    const prev = back(p, t => p === 1 || similar(t, tx))
    if (!prev) continue
    if (p > 1) {
      if (txs.some(t => t.date > prev.date && t.date < tx.date && similar(t, tx))) continue
      if (p < 12 && !back(2 * p, t => similar(t, tx))) continue
    }
    return { months: p, prev }
  }
  return { months: 1 }
}

/** Ödemenin bir sonraki beklenen günü. */
function leadOf(tx: Transaction, txs: readonly Transaction[]): Lead {
  const date = tx.date.slice(0, 10)
  const day = Number(date.slice(8, 10))
  const { months, prev } = periodOf(tx, txs)
  let anchor = day
  if (prev) {
    // 31'inde yenilenen abonelik şubatta 28'inde çekilir; sonraki ay 31'ine döner
    const [y, m] = date.split('-').map(Number)
    const prevDay = Number(prev.date.slice(8, 10))
    if (day === new Date(Date.UTC(y, m, 0)).getUTCDate() && prevDay > day) anchor = prevDay
  }
  return { tx, months, anchor, next: addMonthsAnchored(date, months, anchor) }
}

/** Sonrası gelmemiş (hâlâ süren) ödemeler. */
function activeLeads(g: SubscriptionGroup, todayStr: string): Lead[] {
  // İade ve taksit dilimi yenileme değildir
  const txs = g.txs.filter(t => t.amount > 0 && !t.isInstallment)
  // En uzun dönem 12 ay + pay: daha eski ödeme süren abonelik olamaz (boşuna taranmaz)
  const oldest = addMonthsAnchored(todayStr, -14, 1)
  return txs
    .filter(t => t.date >= oldest)
    .map(t => leadOf(t, txs))
    .filter(l => !txs.some(t => t !== l.tx && t.date > l.tx.date && near(t.date.slice(0, 10), l.next)))
    .filter(l => dayNo(todayStr) - dayNo(l.next) <= STALE_DAYS)
}

/** Bugünden `to`'ya (dahil) beklenen yenilemeler, tarih sırasıyla. */
export function upcomingRenewals(
  groups: readonly SubscriptionGroup[],
  recurring: readonly RecurringTransaction[],
  todayStr: string,
  to: string,
): SubscriptionCalendarItem[] {
  const links = linkRecurringToSubscriptions(recurring.filter(r => r.isActive && !r.deleted_at), groups)
  const out: SubscriptionCalendarItem[] = []

  for (const g of groups) {
    let leads = activeLeads(g, todayStr)
    const base = { groupKey: g.key, brand: g.brand, name: g.name }

    for (const r of recurring) {
      if (links.get(r.id)?.key !== g.key) continue
      // Şablon, tutarı en yakın ödemenin yerini alır (iki kez görünmesin)
      const amount = Math.abs(amountAt(r, todayStr))
      const taken = [...leads].sort((a, b) =>
        Math.abs(toBaseTry(a.tx.amount, a.tx.currency) - toBaseTry(amount, r.currency))
        - Math.abs(toBaseTry(b.tx.amount, b.tx.currency) - toBaseTry(amount, r.currency)))[0]
      if (taken) leads = leads.filter(l => l !== taken)
      for (const date of recurringOccurrences(r, to)) {
        if (date < todayStr) continue
        // Bu dönemin ödemesi elle ya da ekstreyle zaten girilmiş
        if (taken && near(taken.tx.date.slice(0, 10), date)) continue
        const a = Math.abs(amountAt(r, date))
        out.push({ ...base, id: `r:${r.id}:${date}`, date, amount: a, currency: r.currency, amountTry: toBaseTry(a, r.currency), kind: 'planned' })
      }
    }

    for (const l of leads) {
      for (let i = 1; ; i++) {
        const date = addMonthsAnchored(l.tx.date.slice(0, 10), l.months * i, l.anchor)
        if (date > to) break
        if (date < todayStr) continue
        out.push({
          ...base, id: `e:${l.tx.id}:${date}`, date, amount: l.tx.amount, currency: l.tx.currency,
          amountTry: toBaseTry(l.tx.amount, l.tx.currency), kind: 'estimate',
        })
      }
    }
  }
  return out.sort(byDate)
}

const byDate = (a: SubscriptionCalendarItem, b: SubscriptionCalendarItem) =>
  a.date.localeCompare(b.date) || b.amountTry - a.amountTry || a.id.localeCompare(b.id)

/** Bir ayın takvimi (YYYY-MM): kayıtlı ödemeler + bugünden sonraki yenilemeler. */
export function subscriptionCalendarMonth(
  groups: readonly SubscriptionGroup[],
  recurring: readonly RecurringTransaction[],
  month: string,
  todayStr: string,
): SubscriptionCalendarItem[] {
  const paid = groups.flatMap(g => g.txs
    .filter(t => t.date.slice(0, 7) === month && t.amount > 0)
    .map((t): SubscriptionCalendarItem => ({
      id: `t:${t.id}`, groupKey: g.key, brand: g.brand, name: g.name, date: t.date.slice(0, 10),
      amount: t.amount, currency: t.currency, amountTry: baseAmount(t),
      kind: t.date.slice(0, 10) > todayStr ? 'planned' : 'paid',
    })))
  const next = upcomingRenewals(groups, recurring, todayStr, addMonthsAnchored(`${month}-01`, 0, 31))
    .filter(r => r.date.slice(0, 7) === month)
  return [...paid, ...next].sort(byDate)
}

/** Grup anahtarı → sıradaki yenileme (13 ay ileriye bakar, yıllıklar da görünsün). */
export function nextRenewals(
  groups: readonly SubscriptionGroup[],
  recurring: readonly RecurringTransaction[],
  todayStr: string,
): Map<string, SubscriptionCalendarItem> {
  const out = new Map<string, SubscriptionCalendarItem>()
  const add = (i: SubscriptionCalendarItem) => {
    const cur = out.get(i.groupKey)
    if (!cur || i.date < cur.date) out.set(i.groupKey, i)
  }
  for (const i of upcomingRenewals(groups, recurring, todayStr, addMonthsAnchored(todayStr, 13, 31))) add(i)
  // İleri tarihli girilmiş ödeme de sıradaki yenilemedir
  for (const g of groups) for (const t of g.txs) {
    const date = t.date.slice(0, 10)
    if (date > todayStr && t.amount > 0) add({
      id: `t:${t.id}`, groupKey: g.key, brand: g.brand, name: g.name, date,
      amount: t.amount, currency: t.currency, amountTry: baseAmount(t), kind: 'planned',
    })
  }
  return out
}
