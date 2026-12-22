import type { Transaction } from '@/types'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import { foldText } from '@/lib/auto-category'
import { toMajor, toMinor } from './money'

/* ── Beklenen iade ───────────────────────────────────────────────────────────
   "İade bekliyorum" bilgisi alımın NOTUNA tek satır olarak yazılır:
       İade bekleniyor: 22.12.2026 · 1.250,00
   Not zaten bütün cihazlara eşitlenir; ayrı alan/tablo gerekmez, kullanıcı da
   satırı görür (silerse beklemeyi kaldırmış olur). Taksitli alımda 1. taksit
   taşır (iadenin bağlandığı satırla aynı, bkz. refund-target).

   Kapanma TÜRETİLİR: işaretlendikten sonra girilen iadeler beklenen tutara
   ulaşınca liste dışı kalır. Bağlı iadeler (refundOfId) sayılır; bağsız iadede
   tutar tam aynı VE aynı kişi/işyeri/açıklama olmalı, her biri tek beklentiye. */

const RE = /^İade bekleniyor: (\d{2})\.(\d{2})\.(\d{4}) · ([\d.]+,\d{2})$/m
/** Bu kadar gün geçtiyse bildirimlere düşer */
export const REFUND_LATE_DAYS = 14

const fmt = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function parseExpectedRefund(notes: string | undefined): { since: string; amount: number } | null {
  const m = notes?.match(RE)
  if (!m) return null
  return { since: `${m[3]}-${m[2]}-${m[1]}`, amount: Number(m[4].replace(/\./g, '').replace(',', '.')) }
}

/** Notun iade satırı değişmiş hâli; `expected` null ise satır kalkar, öteki notlar durur. */
export function withExpectedRefund(notes: string | undefined, expected: { since: string; amount: number } | null): string {
  const rest = (notes ?? '').split('\n').filter(l => !RE.test(l)).join('\n').trim()
  if (!expected) return rest
  const [y, mo, d] = expected.since.split('-')
  const line = `İade bekleniyor: ${d}.${mo}.${y} · ${fmt(expected.amount)}`
  return rest ? `${rest}\n${line}` : line
}

export interface ExpectedRefund {
  tx: Transaction
  since: string
  expected: number
  received: number
  remaining: number
  days: number
  late: boolean
}

const nameKey = (t: Transaction) => foldText(t.description).replace(/^\[iade\]\s*/, '').trim()

export function expectedRefunds(transactions: readonly Transaction[], todayStr: string): ExpectedRefund[] {
  const waiting = transactions.filter(t => !t.deleted_at && t.type === 'expense' && t.amount > 0 && t.notes && parseExpectedRefund(t.notes))
  if (!waiting.length) return []
  const live = transactions.filter(t => !t.deleted_at)
  const refunds = live.filter(t => t.type === 'expense' && t.amount < 0 && t.date.slice(0, 10) <= todayStr)
  const used = new Set<string>()
  const groups = new Set<string>()
  const out: ExpectedRefund[] = []
  for (const tx of waiting) {
    // Grup düzenlenince not bütün taksitlere yazılabilir: alım bir kez sayılır
    if (tx.installGroupId) {
      if (groups.has(tx.installGroupId)) continue
      groups.add(tx.installGroupId)
    }
    const { since, amount } = parseExpectedRefund(tx.notes)!
    const ids = new Set(tx.installGroupId ? live.filter(t => t.installGroupId === tx.installGroupId).map(t => t.id) : [tx.id])
    // Giriş günü ölçüttür: ekstredeki iadenin tarihi işaretlemeden önce olabilir
    const fresh = refunds.filter(r => r.createdAt.slice(0, 10) >= since)
    let received = fresh.filter(r => r.refundOfId && ids.has(r.refundOfId)).reduce((s, r) => s - toMinor(r.amount), 0)
    if (received < toMinor(amount)) {
      const loose = fresh.find(r => !r.refundOfId && !used.has(r.id) && r.currency === tx.currency
        && -toMinor(r.amount) === toMinor(amount) - received
        && ((!!tx.recipientId && r.recipientId === tx.recipientId) || (!!tx.merchant && r.merchant === tx.merchant) || (!!nameKey(tx) && nameKey(r) === nameKey(tx))))
      if (loose) { used.add(loose.id); received -= toMinor(loose.amount) }
    }
    const remaining = toMinor(amount) - received
    if (remaining <= 0) continue
    const days = Math.max(0, differenceInCalendarDays(parseISO(todayStr), parseISO(since)))
    out.push({ tx, since, expected: amount, received: toMajor(received), remaining: toMajor(remaining), days, late: days >= REFUND_LATE_DAYS })
  }
  return out.sort((a, b) => a.since.localeCompare(b.since))
}

/** Alım (ya da taksitli alımın herhangi bir satırı) iade bekliyor mu? */
export function expectedRefundOf(tx: Transaction, transactions: readonly Transaction[], todayStr: string): ExpectedRefund | undefined {
  return expectedRefunds(transactions, todayStr)
    .find(e => e.tx.id === tx.id || (!!tx.installGroupId && e.tx.installGroupId === tx.installGroupId))
}
