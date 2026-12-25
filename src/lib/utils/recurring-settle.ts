import { addDays, format, parseISO } from 'date-fns'
import { foldText } from '@/lib/auto-category'
import { isPosted } from './calculations'
import { deterministicUuid } from './id'
import { toMinor } from './money'
import { isReconciliation } from './reconciliation'
import { advanceDueDate, anchorDayOf } from './recurrence'
import { amountAt } from './recurring-amount'
import { recurringKeyText, templateTextMatches } from './recurring-detect'
import type { RecurringFrequency, RecurringTransaction, Transaction } from '@/types'

/* ── Tekrarlayanın ödenmiş dönemleri ─────────────────────────────────────────
   Bekleyen dönem eskiden yalnız "Onayla"/"Atla" ile kapanıyordu: ödemeyi elle
   ya da ekstreyle giren kullanıcı "3 dönem birikti" uyarısını görmeye devam
   ediyor, "Onayla"ya basarsa aynı gideri ikinci kez yazıyordu (kullanıcı
   bildirimi, 22 Ara 2026: 11 Aralık'ta iki aylık muhasebe ücreti tek ödeme).

   Burada defterdeki ödemeler bekleyen dönemlere EN ESKİDEN başlayarak
   dağıtılır; tek ödeme tutarı tam denk geliyorsa birden çok dönemi kapatır.
   Sonuç TÜRETİLİR, veriye yazılmaz: dönen şablonun nextDueDate'i ilk ödenmemiş
   dönemdir. Ödeme silinirse dönem kendiliğinden yeniden açılır.

   Eşleşme iki turdur, bir ödeme yalnız bir şablona sayılır:
     1. Güçlü: aynı alıcı ya da açıklama şablonun adıyla başlıyor. Tutar tam
        denk (1 ya da daha çok dönem) olmalı; aynı hesapta tek dönem için
        %25'e kadar fark kabul edilir (zam, değişken fatura).
     2. Zayıf: aynı kategori ya da ortak ayırt edici bir kelime ("Muhasebe
        ücreti" ↔ "Muhasebe ödemesi"). Tutar mutlaka tam denk olmalı.
   Ödeme, kapattığı ilk dönemden en çok birkaç gün önce olabilir (aylıkta 7);
   böylece geçen ayın ödemesi bu aya sayılmaz. Saf fonksiyon. */

export interface RecurringSettlement {
  periods: number
  payments: { id: string; date: string; amount: number }[]
}

export interface SettledRecurring {
  recurring: RecurringTransaction[]
  settled: Map<string, RecurringSettlement>
}

const EARLY_DAYS: Record<RecurringFrequency, number> = { daily: 0, weekly: 2, monthly: 7, yearly: 15 }
const EXACT = 0.01
const LOOSE = 0.25
const MAX_PERIODS = 24

/** Her ödemede geçebilen, tek başına bir şey söylemeyen kelimeler */
const GENERIC = new Set([
  'odeme', 'odemesi', 'odemeler', 'ucret', 'ucreti', 'fatura', 'faturasi', 'aylik', 'yillik', 'haftalik', 'havale',
  'gonderilen', 'gonderim', 'giden', 'gelen', 'para', 'transfer', 'transferi', 'banka', 'bankasi', 'kredi', 'karti',
  'hesap', 'hesabi', 'islem', 'islemi', 'internet', 'mobil', 'sube', 'taksit', 'taksidi', 'toplam', 'tutar', 'tutari',
  'ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik',
])

function words(s: string): Set<string> {
  return new Set(foldText(s).split(/[^a-z]+/).filter(w => w.length >= 4 && !GENERIC.has(w)))
}

export function settleRecurring(
  recurring: readonly RecurringTransaction[],
  transactions: readonly Transaction[],
  asOf: string,
): SettledRecurring {
  const settled = new Map<string, RecurringSettlement>()
  const pending = recurring.filter(r => {
    if (!r.isActive || r.deleted_at || (r.endDate && r.nextDueDate > r.endDate)) return false
    return r.nextDueDate <= format(addDays(parseISO(asOf), EARLY_DAYS[r.frequency]), 'yyyy-MM-dd')
  })
  if (!pending.length) return { recurring: [...recurring], settled }

  const earliest = pending.reduce((m, r) => (r.nextDueDate < m ? r.nextDueDate : m), asOf)
  const floor = format(addDays(parseISO(earliest), -EARLY_DAYS.yearly), 'yyyy-MM-dd')
  const ledger = new Set<string>()
  const pays: Transaction[] = []
  for (const t of transactions) {
    if (t.deleted_at) continue
    const d = t.date.slice(0, 10)
    if (d < floor || !isPosted(t, asOf)) continue
    ledger.add(t.id)
    if (t.isInstallment || t.installGroupId || t.debtId || t.debtPrincipalId || t.icon) continue
    if (isReconciliation(t) || !(t.amount > 0)) continue
    pays.push(t)
  }
  pays.sort((a, b) => a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)))

  const state = pending.map(r => ({
    r,
    cursor: r.nextDueDate,
    anchor: anchorDayOf(r),
    texts: [recurringKeyText(r.name), recurringKeyText(r.description)].filter(Boolean),
    words: words(`${r.name} ${r.description}`),
    out: { periods: 0, payments: [] } as RecurringSettlement,
  }))
  type S = typeof state[number]
  const live = (s: S, occ: string) => !s.r.endDate || occ <= s.r.endDate
  const ownId = (s: S, occ: string) => deterministicUuid(`recur:${s.r.id}:${occ}`)
  // "Onayla" ile üretilmiş kayıt kendi dönemine aittir, başka döneme sayılmaz
  const used = new Set<string>()
  const skipGenerated = (s: S) => {
    for (let id = ownId(s, s.cursor); live(s, s.cursor) && ledger.has(id); id = ownId(s, s.cursor)) {
      used.add(id)
      s.cursor = advanceDueDate(s.cursor, s.r.frequency, s.anchor)
    }
  }
  for (const s of state) {
    for (let occ = s.r.nextDueDate, i = 0; occ <= asOf && i < 1000; i++, occ = advanceDueDate(occ, s.r.frequency, s.anchor)) {
      const id = ownId(s, occ)
      if (ledger.has(id)) used.add(id)
    }
    skipGenerated(s)
  }

  const strong = (s: S, t: Transaction) =>
    (!!s.r.recipientId && t.recipientId === s.r.recipientId) || templateTextMatches(s.texts, recurringKeyText(t.description))
  const weak = (s: S, t: Transaction) => {
    if (s.r.categoryId && t.categoryId === s.r.categoryId) return true
    for (const w of words(`${t.description} ${t.merchant ?? ''}`)) if (s.words.has(w)) return true
    return false
  }

  /** Ödemenin tam denk geldiği dönem sayısı ve sonraki imleç; denk değilse null */
  const fit = (s: S, t: Transaction, loose: boolean): { periods: number; next: string } | null => {
    const paid = toMinor(t.amount)
    let sum = 0, occ = s.cursor
    for (let k = 1; k <= MAX_PERIODS && live(s, occ); k++) {
      sum += toMinor(amountAt(s.r, occ))
      if (sum <= 0) return null
      occ = advanceDueDate(occ, s.r.frequency, s.anchor)
      if (Math.abs(paid - sum) <= sum * EXACT) return { periods: k, next: occ }
      if (sum > paid) break
    }
    const one = toMinor(amountAt(s.r, s.cursor))
    return loose && one > 0 && Math.abs(paid - one) <= one * LOOSE
      ? { periods: 1, next: advanceDueDate(s.cursor, s.r.frequency, s.anchor) }
      : null
  }

  for (const pass of ['strong', 'weak'] as const) {
    for (const t of pays) {
      if (used.has(t.id)) continue
      const day = t.date.slice(0, 10)
      for (const s of state) {
        if (t.type !== s.r.type || t.currency !== s.r.currency || !live(s, s.cursor)) continue
        if (t.type === 'transfer' && (t.accountId !== s.r.accountId || t.toAccountId !== s.r.toAccountId)) continue
        if (day < format(addDays(parseISO(s.cursor), -EARLY_DAYS[s.r.frequency]), 'yyyy-MM-dd')) continue
        if (!(pass === 'strong' ? strong(s, t) : weak(s, t))) continue
        const f = fit(s, t, pass === 'strong' && t.accountId === s.r.accountId)
        if (!f) continue
        s.cursor = f.next
        s.out.periods += f.periods
        s.out.payments.push({ id: t.id, date: day, amount: t.amount })
        used.add(t.id)
        skipGenerated(s)
        break
      }
    }
  }

  const next = new Map<string, string>()
  for (const s of state) {
    if (s.cursor !== s.r.nextDueDate) next.set(s.r.id, s.cursor)
    if (s.out.periods) settled.set(s.r.id, s.out)
  }
  return { recurring: recurring.map(r => (next.has(r.id) ? { ...r, nextDueDate: next.get(r.id)! } : r)), settled }
}
