import { addDays, addMonths, differenceInCalendarDays, format, parseISO } from 'date-fns'
import type { RecurringTransaction, Transaction, Trip } from '@/types'
import { isFlowTx, sumExpenseByKey } from '@/lib/utils/calculations'
import { baseAmount } from '@/lib/utils/fx'
import { toMajor, toMinor } from '@/lib/utils/money'
import { isMonthlyPattern, recurringGroupKey, recurringKeyText, templateTextMatches } from '@/lib/utils/recurring-detect'
import { isSubscriptionTx } from '@/lib/utils/subscriptions'

/* ── Seyahatler ──────────────────────────────────────────────────────────────
   Adı ve tarihleri olan bir dönem; o günlerdeki harcamalar kendiliğinden ona
   sayılır. Bağ TÜRETİLİR, işlemlere yazılmaz: seyahatin tarihi değişince ya da
   yeni harcama girilince sonuç kendiliğinden güncellenir.

   Seyahatle ilgisi olmayanlar sayılmaz ama `skipped`te gösterilir: borç
   ödemesi, abonelik, düzenli ödeme (tekrarlayan şablonu olan ya da her ay
   benzer günde benzer tutarla yinelenen; ör. kira). Yatırım satırları,
   transferler ve bakiye düzeltmeleri hiç listelenmez.

   Elle düzeltme kuraldan üstündür: `includedIds` (önceden alınan bilet) ve
   `excludedIds`. Bağlı iade, iade ettiği alışverişle aynı yere sayılır.

   Taksitli alışveriş alış gününe TOPLAM tutarıyla yazılır (collapseInstallments).
   Web ile iPhone aynı kuralı kullanır (Trips.swift; ortak sette "trips"). */

export type TripSkipReason = 'debt' | 'subscription' | 'regular' | 'manual'

export interface TripSummary {
  status: 'upcoming' | 'active' | 'past'
  /** Seyahatin uzunluğu ve bugüne kadar geçen günleri */
  days: number
  elapsed: number
  /** Sayılan harcamalar, yeni → eski */
  items: Transaction[]
  /** O günlerde olup sayılmayanlar, yeni → eski */
  skipped: { tx: Transaction; reason: TripSkipReason }[]
  total: number
  /** Seyahat günlerinin dışında ödenenler (önceden alınan bilet, otel) */
  outside: number
  /** Yalnız seyahat günlerindeki harcama ÷ geçen gün; başlamadıysa null */
  daily: number | null
  categories: { categoryId: string | null; amount: number; share: number }[]
}

export interface TripInput {
  /** collapseInstallments'tan geçmiş defter (seyahatin alanındaki satırlar) */
  transactions: readonly Transaction[]
  recurring: readonly RecurringTransaction[]
  asOf: string
}

/** Kira zammı ya da değişken fatura düzenli ödemeyi "düzensiz" yapmasın */
const REGULAR_MAX_RATIO = 2
const REGULAR_WINDOW_MONTHS = 6

/** Elle düzeltme listelerindeki kimlik: taksitli alışverişte grup, değilse satır. */
export const tripKey = (t: Pick<Transaction, 'id' | 'installGroupId'>): string => t.installGroupId || t.id

type State = 'in' | TripSkipReason | null

/** Bir satırın seyahatteki yeri. `null` = seyahatle ilgisi yok. */
function tripStates(trip: Trip, { transactions, recurring, asOf }: TripInput): (t: Transaction) => State {
  const included = new Set(trip.includedIds ?? []), excluded = new Set(trip.excludedIds ?? [])
  const byId = new Map(transactions.map(t => [t.id, t]))
  const inDays = (t: Transaction) => { const d = t.date.slice(0, 10); return d >= trip.startDate && d <= trip.endDate }

  const templates = recurring.filter(r => !r.deleted_at && r.type === 'expense')
  const texts = templates.map(r => [recurringKeyText(r.name), recurringKeyText(r.description)].filter(Boolean))
  const hasTemplate = (t: Transaction) => {
    const text = recurringKeyText(t.description)
    return templates.some((r, i) => (!!r.recipientId && r.recipientId === t.recipientId) || templateTextMatches(texts[i], text))
  }

  // Şablonu olmayan düzenli ödemeler: seyahat günlerindeki satırların son 6 aydaki benzerleri
  const from = format(addMonths(parseISO(trip.startDate), -REGULAR_WINDOW_MONTHS), 'yyyy-MM-dd')
  const groups = new Map<string, Transaction[]>()
  for (const t of transactions) if (inDays(t)) { const k = recurringGroupKey(t); if (k) groups.set(k, []) }
  if (groups.size > 0) for (const t of transactions) {
    const d = t.date.slice(0, 10)
    if (d < from || d > trip.endDate) continue
    const k = recurringGroupKey(t)
    if (k) groups.get(k)?.push(t)
  }
  const regular = new Set([...groups]
    .filter(([, txs]) => isMonthlyPattern(txs.sort((a, b) => a.date.localeCompare(b.date)), REGULAR_MAX_RATIO))
    .map(([k]) => k))

  const state = (t: Transaction): State => {
    if (t.type !== 'expense' || t.deleted_at || t.icon || !isFlowTx(t, asOf)) return null
    const key = tripKey(t)
    const original = t.refundOfId ? byId.get(t.refundOfId) : undefined
    if (included.has(key)) return 'in'
    if (excluded.has(key)) return inDays(original ?? t) ? 'manual' : null
    if (original && original.id !== t.id && !original.refundOfId) return state(original)
    if (!inDays(t)) return null
    if (t.debtId) return 'debt'
    if (isSubscriptionTx(t)) return 'subscription'
    const group = recurringGroupKey(t)
    if (hasTemplate(t) || (group && regular.has(group))) return 'regular'
    return 'in'
  }
  return state
}

export function tripStatus(trip: Pick<Trip, 'startDate' | 'endDate'>, asOf: string): TripSummary['status'] {
  return trip.startDate > asOf ? 'upcoming' : trip.endDate < asOf ? 'past' : 'active'
}

const dayCount = (from: string, to: string) => differenceInCalendarDays(parseISO(to), parseISO(from)) + 1

export function tripSummary(trip: Trip, input: TripInput): TripSummary {
  const { transactions, asOf } = input
  const state = tripStates(trip, input)
  const byId = new Map(transactions.map(t => [t.id, t]))
  const items: Transaction[] = []
  const skipped: TripSummary['skipped'] = []
  let totalMinor = 0, daysMinor = 0
  for (const t of transactions) {
    const s = state(t)
    if (s === null) continue
    if (s !== 'in') { skipped.push({ tx: t, reason: s }); continue }
    items.push(t)
    const minor = toMinor(baseAmount(t))
    totalMinor += minor
    // İade, iade ettiği alışverişin gününe yazılır
    const day = ((t.refundOfId && byId.get(t.refundOfId)) || t).date.slice(0, 10)
    if (day >= trip.startDate && day <= trip.endDate) daysMinor += minor
  }
  const newest = (a: Transaction, b: Transaction) => b.date.slice(0, 10).localeCompare(a.date.slice(0, 10))
  items.sort(newest)
  skipped.sort((a, b) => newest(a.tx, b.tx))

  const status = tripStatus(trip, asOf)
  const days = Math.max(1, dayCount(trip.startDate, trip.endDate))
  const elapsed = status === 'past' ? days : status === 'upcoming' ? 0 : dayCount(trip.startDate, asOf)

  const byCat = [...sumExpenseByKey(items, t => t.categoryId ?? '')].filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const catTotal = byCat.reduce((s, [, v]) => s + toMinor(v), 0)
  return {
    status, days, elapsed, items, skipped,
    total: toMajor(totalMinor),
    outside: toMajor(totalMinor - daysMinor),
    daily: elapsed > 0 ? toMajor(Math.round(daysMinor / elapsed)) : null,
    categories: byCat.map(([id, amount]) => ({
      categoryId: id || null, amount, share: catTotal > 0 ? (toMinor(amount) / catTotal) * 100 : 0,
    })),
  }
}

/** Bir harcamayı seyahate elle ekler / çıkarır. Kuralın zaten verdiği sonuç için
 *  listeye yazılmaz: tarih sonradan değişirse kural yine işlesin. */
export function setTripMember(trip: Trip, tx: Transaction, member: boolean, input: TripInput): Pick<Trip, 'includedIds' | 'excludedIds'> {
  const key = tripKey(tx)
  const includedIds = (trip.includedIds ?? []).filter(id => id !== key)
  const excludedIds = (trip.excludedIds ?? []).filter(id => id !== key)
  const auto = tripStates({ ...trip, includedIds, excludedIds }, input)(tx) === 'in'
  if (member && !auto) includedIds.push(key)
  if (!member && auto) excludedIds.push(key)
  return { includedIds, excludedIds }
}

/** Süren → yaklaşan (yakın önce) → biten (yeni önce) */
export function sortTrips<T extends Pick<Trip, 'startDate' | 'endDate' | 'name'>>(trips: readonly T[], asOf: string): T[] {
  const rank = { active: 0, upcoming: 1, past: 2 }
  return [...trips].sort((a, b) => {
    const sa = tripStatus(a, asOf), sb = tripStatus(b, asOf)
    return rank[sa] - rank[sb]
      || (sa === 'upcoming' ? a.startDate.localeCompare(b.startDate) : b.startDate.localeCompare(a.startDate))
      || a.name.localeCompare(b.name, 'tr-TR')
  })
}

/** Yeni seyahat formunun ilk tarihleri: bugün başlayan bir hafta */
export const defaultTripDates = (asOf: string) => ({ startDate: asOf, endDate: format(addDays(parseISO(asOf), 6), 'yyyy-MM-dd') })
