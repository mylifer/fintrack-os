import type { RecurringTransaction, Transaction } from '@/types'
import { calcPeriodFlow, isFlowTx, isPosted } from './calculations'
import { monthRange } from './date'
import { baseAmount, toBaseTry } from './fx'
import { deterministicUuid } from './id'
import { toMajor, toMinor } from './money'
import { recurringOccurrences } from './recurrence'
import { amountAt } from './recurring-amount'
import { recurringKeyText, templateTextMatches } from './recurring-detect'

/* ── Gelirine göre harcama hızı (Tahmin sayfası, 24 Ara 2026) ────────────────
   "Bu ay gelen paraya göre hızlı mı harcıyorum?" Hesap bakiyesi değil gelir
   ölçüdür: bakiye eski birikim ve transferlerle karışır.

   Ay sonu = bugüne kadarki harcama + bu ay daha ödenecekler + günlük hız × kalan gün.

   Günlük hıza KATILMAYANLAR (ayda bir ödenir, ikinci yarıda tekrar etmez):
   tekrarlayan şablonların ödemeleri, taksitli alımlar ve gelirin onda birini
   aşan tek kalemler (şablonu olmayan kira gibi).

   Gelir = bu ay gelen + ay bitmeden beklenen. Beklenen hiç yoksa ya da son 3
   ayın ortalamasının yarısını bulmuyorsa (maaş ay sonunda, şablonu yok)
   ortalama kullanılır ve bu kartta yazılır.

   Tahmin ayın 8'inde başlar: ilk haftanın hızı gürültüdür. Girdi, Ana Sayfa'nın
   gelir/gider kartlarıyla aynı süzülmüş defterdir (taksitler alış ayında toplu),
   bu yüzden `spent` oradaki "Bu Ay · Gider" ile aynıdır. Saf fonksiyon. */

export const INCOME_PACE_MIN_DAY = 8
const ONE_OFF_SHARE = 0.1
const AVG_MONTHS = 3

export interface IncomePace {
  day: number
  daysInMonth: number
  /** Kıyaslanan gelir (₺); hiç bilinmiyorsa 0 */
  income: number
  /** Gelir son 3 ayın ortalaması mı? */
  incomeIsAverage: boolean
  spent: number
  /** Ay sonunda tahmini harcama; ilk haftada null */
  projected: number | null
  /** Bugüne kadar günbegün toplam: [0] = 0, [n] = ayın n. günü */
  actual: number[]
  /** Bugünden ay sonuna tahmin: [0] = bugün; ilk haftada boş */
  forecast: number[]
  /** Kalan günlerde gelirde kalmak için günlük sınır; son gün ya da gelir yetmiyorsa null */
  dailyLimit: number | null
}

export function incomePace({ transactions, recurring, settledIds, todayStr }: {
  /** collapseInstallments'tan geçmiş, fon anahtarına göre süzülmüş defter */
  transactions: Transaction[]
  /** Ödenmiş dönemleri düşülmüş şablonlar (useSettledRecurring) */
  recurring: readonly RecurringTransaction[]
  /** Bir şablonun dönemini kapattığı bilinen kayıtlar */
  settledIds?: ReadonlySet<string>
  todayStr: string
}): IncomePace {
  const [year, month, day] = todayStr.split('-').map(Number)
  const { from, to } = monthRange({ year, month })
  const daysInMonth = Number(to.slice(8, 10))
  const dayOf = (iso: string) => Number(iso.slice(8, 10))

  const templates = recurring.filter(r => r.isActive && !r.deleted_at)
  const texts = templates.map(r => [recurringKeyText(r.name), recurringKeyText(r.description)].filter(Boolean))
  const isTemplatePayment = (t: Transaction) => {
    if (settledIds?.has(t.id)) return true
    const text = recurringKeyText(t.description)
    return templates.some((r, i) => r.type === t.type &&
      ((!!r.recipientId && r.recipientId === t.recipientId) || templateTextMatches(texts[i], text)))
  }

  // Bugüne kadar gerçekleşenler ve bu ay içinde kayıtlı duran gelecekler
  const posted: Transaction[] = []
  let incomeMinor = 0
  const planned = Array<number>(daysInMonth + 1).fill(0)
  const plan = (date: string, minor: number) => { planned[Math.max(day, dayOf(date))] += minor }
  const ids = new Set<string>()
  for (const t of transactions) {
    ids.add(t.id)
    const d = t.date.slice(0, 10)
    if (d < from || d > to || t.deleted_at) continue
    // Onay bekleyen kayıt da bu ay ödenecektir: onay damgası yok sayılıp akış kuralı aynen uygulanır
    if (!isFlowTx({ ...t, approvalStatus: undefined }, to)) continue
    const minor = toMinor(baseAmount(t))
    if (t.type === 'income') incomeMinor += minor
    else if (t.type === 'expense') {
      if (isPosted(t, todayStr)) posted.push(t)
      else plan(d, minor)
    }
  }
  // Şablonların bu ay daha gelecek dönemleri (vadesi geçip ödenmemiş olan bugüne yazılır)
  for (const r of templates) {
    if (r.type === 'transfer') continue
    for (const occ of recurringOccurrences(r, to)) {
      if (occ < from || ids.has(deterministicUuid(`recur:${r.id}:${occ}`))) continue
      const minor = toMinor(toBaseTry(amountAt(r, occ), r.currency))
      if (r.type === 'income') incomeMinor += minor
      else plan(occ, minor)
    }
  }

  // Gelir ölçüsü
  const past: number[] = []
  for (let i = 1; i <= AVG_MONTHS; i++) {
    const r = monthRange({ year, month: month - i })
    past.push(toMinor(calcPeriodFlow(transactions, r.from, r.to).income))
  }
  const known = past.filter(m => m > 0)
  const average = known.length ? Math.round(known.reduce((s, m) => s + m, 0) / known.length) : 0
  const incomeIsAverage = average > 0 && incomeMinor < average / 2
  const income = incomeIsAverage ? average : Math.max(0, incomeMinor)

  // Harcama eğrisi ve günlük hız
  const perDay = Array<number>(day + 1).fill(0)
  let pacedMinor = 0
  for (const t of posted) {
    const minor = toMinor(baseAmount(t))
    perDay[dayOf(t.date)] += minor
    const oneOff = !!t.installGroupId || (income > 0 && minor > income * ONE_OFF_SHARE) || isTemplatePayment(t)
    if (!oneOff) pacedMinor += minor
  }
  const actual: number[] = []
  let running = 0
  for (const m of perDay) actual.push(running += m)
  const spent = running

  const remaining = daysInMonth - day
  const plannedMinor = planned.reduce((s, m) => s + m, 0)
  const daily = Math.max(0, pacedMinor) / day
  const forecast: number[] = []
  if (day >= INCOME_PACE_MIN_DAY) {
    // Bugüne düşen gecikmiş kalemler çizgiyi bugünde sıçratmasın diye yarına yazılır
    let cum = spent
    forecast.push(cum)
    for (let d = day + 1; d <= daysInMonth; d++) {
      cum += daily + planned[d] + (d === day + 1 ? planned[day] : 0)
      forecast.push(Math.round(cum))
    }
    if (remaining === 0) forecast[0] = spent + plannedMinor
  }
  const left = income - spent - plannedMinor

  return {
    day, daysInMonth, incomeIsAverage,
    income: toMajor(income),
    spent: toMajor(spent),
    projected: forecast.length ? toMajor(forecast[forecast.length - 1]) : null,
    actual: actual.map(toMajor),
    forecast: forecast.map(toMajor),
    dailyLimit: remaining > 0 && left > 0 ? toMajor(Math.floor(left / remaining)) : null,
  }
}
