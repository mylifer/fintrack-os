import { addDays, format, parseISO } from 'date-fns'
import { amountAt } from './recurring-amount'
import { recurringKeyText } from './recurring-detect'
import { isReconciliation } from './reconciliation'
import { toMinor } from './money'
import type { RecurringTransaction, Transaction } from '@/types'

/* ── Tekrarlayan tutarı değişti mi? ──────────────────────────────────────────
   Abonelik zammı, kira artışı, fatura değişimi: şablon eski tutarla planlamaya
   devam eder, tahmin ve hatırlatmalar yanlış kalır. Bu modül her etkin şablon
   için son gerçek ödemeyi bulur; tutar şablonun o aydaki tutarından farklıysa
   "şablonu güncelleyeyim mi?" önerisi üretir.

   Eşleşme (hepsi): aynı tür, hesap ve para birimi; şablonun başlangıcından
   sonra; son 60 gün içinde; alıcı aynı ya da sadeleştirilmiş açıklama şablonun
   adı/açıklamasıyla kelime kelime başlıyor. Taksit, borç, mutabakat ve simgeli satırlar sayılmaz.
   Farkın büyüğü (yarısından az, iki katından çok) başka bir ödeme sayılır,
   önerilmez. Şablon bir sonraki dönem için zaten yeni tutarı biliyorsa
   (kullanıcı güncellemiş) öneri çıkmaz. Saf fonksiyon. */

export interface RecurringPriceChange {
  /** Gizle anahtarı: şablon + ay + yeni tutar (kuruş). Yeni bir zam yeniden sorulur. */
  key:        string
  recurring:  RecurringTransaction
  tx:         Transaction
  /** Şablonun ödeme ayındaki tutarı */
  oldAmount:  number
  newAmount:  number
  /** Tutar takviminin başlayacağı ay (YYYY-MM) */
  from:       string
}

const LOOKBACK_DAYS = 60
const MIN_RATIO = 0.5
const MAX_RATIO = 2

/** Kelime kelime önek eşleşmesi: şablon "Netflix", banka satırı "NETFLIX.COM 9921"
 *  ("netflix com") — biri ötekinin başıysa aynı ödeme sayılır. */
function textMatches(templateTexts: ReadonlySet<string>, text: string): boolean {
  if (!text) return false
  const words = text.split(' ')
  for (const tt of templateTexts) {
    const tw = tt.split(' ')
    const n = Math.min(tw.length, words.length)
    if (n > 0 && tw.slice(0, n).join(' ') === words.slice(0, n).join(' ')) return true
  }
  return false
}

export function detectPriceChanges(
  transactions: readonly Transaction[],
  recurring: readonly RecurringTransaction[],
  opts: { asOf: string; dismissed?: readonly string[] },
): RecurringPriceChange[] {
  const { asOf } = opts
  const since = format(addDays(parseISO(asOf), -LOOKBACK_DAYS), 'yyyy-MM-dd')
  const dismissed = new Set(opts.dismissed ?? [])

  const candidates = transactions.filter(t => {
    if (t.deleted_at || (t.type !== 'income' && t.type !== 'expense')) return false
    const d = t.date.slice(0, 10)
    if (d < since || d > asOf) return false
    if (t.isInstallment || t.installGroupId || t.debtId || t.debtPrincipalId || t.icon) return false
    return !isReconciliation(t) && t.amount > 0
  })

  const out: RecurringPriceChange[] = []
  for (const r of recurring) {
    if (r.deleted_at || !r.isActive) continue
    if (r.type !== 'income' && r.type !== 'expense') continue
    const texts = new Set([recurringKeyText(r.name), recurringKeyText(r.description)].filter(Boolean))
    const start = (r.startDate ?? '').slice(0, 10)

    const matches = candidates.filter(t =>
      t.type === r.type && t.accountId === r.accountId && t.currency === r.currency
      && t.date.slice(0, 10) >= start
      && ((r.recipientId && t.recipientId === r.recipientId) || textMatches(texts, recurringKeyText(t.description))))
    if (!matches.length) continue

    const last = [...matches].sort((a, b) =>
      a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
    ).at(-1)!
    const day = last.date.slice(0, 10)
    const oldAmount = amountAt(r, day)
    const newMinor = toMinor(last.amount)
    const oldMinor = toMinor(oldAmount)
    if (newMinor === oldMinor || oldMinor <= 0) continue
    const ratio = newMinor / oldMinor
    if (ratio < MIN_RATIO || ratio > MAX_RATIO) continue
    // Şablon bir sonraki dönemde zaten bu tutarı biliyorsa sorulacak bir şey yok.
    if (toMinor(amountAt(r, r.nextDueDate || asOf)) === newMinor) continue

    const from = day.slice(0, 7)
    const key = `${r.id}|${from}|${newMinor}`
    if (dismissed.has(key)) continue
    out.push({ key, recurring: r, tx: last, oldAmount, newAmount: newMinor / 100, from })
  }
  return out.sort((a, b) => Math.abs(b.newAmount - b.oldAmount) - Math.abs(a.newAmount - a.oldAmount))
}
