import { addMonths, format, parseISO } from 'date-fns'
import { recurringOccurrences } from './recurrence'
import { toMinor } from './money'
import type { RecurringAmountChange, RecurringTransaction } from '@/types'

/* ── Tekrarlayan işlemin tutar takvimi ───────────────────────────────────────
   `amount` şablonun BAŞLANGIÇ tutarıdır; `amountChanges` "şu aydan itibaren şu
   tutar" adımlarıdır (kullanıcı, Ara 2026: "x aydan itibaren işlem ücreti
   değişecek"). Bir dönemin tutarı, ayı o dönemin ayına eşit ya da önce olan
   SON adımdır; adım yoksa `amount`. Daha önce üretilmiş işlemler değişmez:
   yalnız yeni üretilen dönemler, planlananlar, tahmin ve hatırlatmalar bunu
   okur. Saf modül — store/Supabase importu yok. */

type WithAmounts = Pick<RecurringTransaction, 'amount' | 'amountChanges'>

/** Ay sırasıyla, ay başına tek adım (aynı ayda son yazılan kazanır), tutar kuruşa yuvarlı. */
export function normalizeChanges(changes: readonly RecurringAmountChange[] | null | undefined): RecurringAmountChange[] {
  const byMonth = new Map<string, RecurringAmountChange>()
  for (const c of changes ?? []) {
    if (!c || !/^\d{4}-\d{2}$/.test(c.from) || !Number.isFinite(c.amount)) continue
    byMonth.set(c.from, { from: c.from, amount: toMinor(c.amount) / 100, ...(c.note?.trim() ? { note: c.note.trim() } : {}) })
  }
  return [...byMonth.values()].sort((a, b) => a.from.localeCompare(b.from))
}

/** Verilen tarihteki (ISO gün ya da 'YYYY-MM') dönemin tutarı. */
export function amountAt(r: WithAmounts, date: string): number {
  const month = date.slice(0, 7)
  let amount = r.amount
  for (const c of normalizeChanges(r.amountChanges)) {
    if (c.from > month) break
    amount = c.amount
  }
  return amount
}

/** Tarihten sonraki ilk tutar değişikliği (etiket: "Mar 2027'den 32.500 ₺"). */
export function nextChangeAfter(r: WithAmounts, date: string): RecurringAmountChange | null {
  const month = date.slice(0, 7)
  return normalizeChanges(r.amountChanges).find(c => c.from > month) ?? null
}

export interface AmountStep {
  /** null = başlangıç tutarı (ilk adımdan önceki her şey) */
  from: string | null
  /** Bu adımın son ayı; null = sonraki adım yok */
  until: string | null
  amount: number
  note?: string
  status: 'past' | 'now' | 'future'
  /** Önceki adıma göre değişim yüzdesi (başlangıçta yok) */
  changePct: number | null
}

const prevMonth = (ym: string) => format(addMonths(parseISO(`${ym}-01`), -1), 'yyyy-MM')

/** Başlangıç tutarı + değişiklikler, bugüne göre geçmiş / şu an / gelecek. */
export function amountSteps(r: WithAmounts, todayStr: string): AmountStep[] {
  const month = todayStr.slice(0, 7)
  const changes = normalizeChanges(r.amountChanges)
  const raw = [{ from: null as string | null, amount: r.amount, note: undefined as string | undefined }, ...changes]
  return raw.map((s, i) => {
    const next = raw[i + 1]
    const until = next ? prevMonth(next.from!) : null
    const started = s.from === null || s.from <= month
    const ended = !!next && next.from! <= month
    const prev = raw[i - 1]
    return {
      from: s.from, until, amount: s.amount, ...(s.note ? { note: s.note } : {}),
      status: !started ? 'future' : ended ? 'past' : 'now',
      changePct: prev && prev.amount !== 0 ? ((s.amount - prev.amount) / Math.abs(prev.amount)) * 100 : null,
    }
  })
}

/** Bugünkü tutarı değiştirir: şu an geçerli olan bir değişiklik adımıysa o adım,
 *  değilse başlangıç tutarı güncellenir (düzenleme penceresinin "Tutar" alanı). */
export function withCurrentAmount(r: WithAmounts, amount: number, todayStr: string): Pick<RecurringTransaction, 'amount' | 'amountChanges'> {
  const month = todayStr.slice(0, 7)
  const changes = normalizeChanges(r.amountChanges)
  const current = [...changes].reverse().find(c => c.from <= month)
  if (!current) return { amount, amountChanges: changes }
  return { amount: r.amount, amountChanges: changes.map(c => (c === current ? { ...c, amount } : c)) }
}

/** Önümüzdeki 12 ayın toplamı ve dönem sayısı (bekleyenler dahil), işaretsiz. */
export function next12Months(r: RecurringTransaction, todayStr: string): { count: number; total: number; byAmount: { amount: number; count: number }[] } {
  if (!r.isActive) return { count: 0, total: 0, byAmount: [] }
  const horizon = format(addMonths(parseISO(todayStr), 12), 'yyyy-MM-dd')
  const occ = recurringOccurrences(r, horizon).filter(d => d < horizon)
  const groups = new Map<number, number>()
  let minor = 0
  for (const d of occ) {
    const a = Math.abs(amountAt(r, d))
    minor += toMinor(a)
    groups.set(a, (groups.get(a) ?? 0) + 1)
  }
  return { count: occ.length, total: minor / 100, byAmount: [...groups].map(([amount, count]) => ({ amount, count })) }
}
