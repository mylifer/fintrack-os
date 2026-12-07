import { addDays, format, parseISO } from 'date-fns'
import type { Account, CurrencyCode, RecurringTransaction, Transaction } from '@/types'
import type { PaymentRow } from '@/lib/payments/schedule'
import { recurringOccurrences } from '@/lib/utils/recurrence'
import { amountAt } from '@/lib/utils/recurring-amount'
import { awaitsApproval } from '@/lib/utils/calculations'
import { depositTerms } from '@/lib/utils/deposit'

/* ── Telefon bildirimi hatırlatmaları — SAF ─────────────────────────────────
   Uygulamanın kendi hesapladığı tarihlerden (ödeme takibi, tekrarlayanlar,
   onay bekleyen işlemler, vadeli mevduat) önümüzdeki günler için "hangi gün
   hangi bildirim" listesi üretir. İstemci bunu push_reminders tablosuna yazar,
   sunucu her sabah o günün satırlarını gönderir (bkz. 0031 migration).

   Anahtar (key) kaynağı ve türü taşır; (key, fireDate) çifti tekildir, böylece
   aynı hatırlatma yeniden yazılsa da ikinci kez gönderilmez. */

export interface PushReminder {
  key: string
  fireDate: string   // yyyy-MM-dd
  title: string
  body: string
  url: string
}

export const REMINDER_HORIZON_DAYS = 35
/** Ödeme son gününden kaç gün önce haber verilir. */
export const PAYMENT_HEADS_UP_DAYS = 2

export interface ReminderInput {
  todayStr: string
  horizonDays?: number
  payments: PaymentRow[]
  recurring: RecurringTransaction[]
  transactions: Transaction[]
  accounts: Account[]
  money: (amount: number, currency?: CurrencyCode) => string
}

const shift = (d: string, days: number) => format(addDays(parseISO(d), days), 'yyyy-MM-dd')

export function buildReminders(input: ReminderInput): PushReminder[] {
  const { todayStr, payments, recurring, transactions, accounts, money } = input
  const horizon = shift(todayStr, input.horizonDays ?? REMINDER_HORIZON_DAYS)
  const out: PushReminder[] = []
  const inWindow = (d: string) => d >= todayStr && d <= horizon
  const add = (r: PushReminder) => { if (inWindow(r.fireDate)) out.push(r) }

  // Kart / borç ödemeleri: 2 gün önce, son gün ve ertesi gün (gecikti).
  for (const row of payments) {
    if (row.timing === 'done' || row.remaining <= 0) continue
    const name = row.target.name
    const amount = money(row.remaining, row.target.currency)
    const url = '/payments'
    add({
      key: `payment:${row.id}:soon`, fireDate: shift(row.dueDate, -PAYMENT_HEADS_UP_DAYS),
      title: `${name} ödemesine ${PAYMENT_HEADS_UP_DAYS} gün kaldı`, body: `${amount} · son gün ${trDay(row.dueDate)}`, url,
    })
    add({
      key: `payment:${row.id}:due`, fireDate: row.dueDate,
      title: `${name} ödemesinin son günü bugün`, body: `Ödenecek: ${amount}`, url,
    })
    add({
      key: `payment:${row.id}:late`, fireDate: shift(row.dueDate, 1),
      title: `${name} ödemesi gecikti`, body: `Dün son gündü · kalan ${amount}`, url,
    })
  }

  // Tekrarlayan işlemler: her dönem tarihinde.
  for (const r of recurring) {
    if (!r.isActive) continue
    for (const d of recurringOccurrences(r, horizon)) {
      add({
        key: `recurring:${r.id}`, fireDate: d,
        title: r.type === 'income' ? `Beklenen gelir: ${r.name}` : `Bugün ödenecek: ${r.name}`,
        body: `${money(Math.abs(amountAt(r, d)), r.currency)} · onaylayınca işlem olarak kaydedilir`,
        url: '/recurring',
      })
    }
  }

  // Onay bekleyen ileri tarihli işlemler: tarihi gelince.
  for (const t of transactions) {
    if (!awaitsApproval(t)) continue
    const d = t.date.slice(0, 10)
    add({
      key: `tx:${t.id}`, fireDate: d,
      title: 'Onay bekleyen işlem',
      body: `${t.description || 'İşlem'} · ${money(Math.abs(t.amount), t.currency)}`,
      url: '/transactions',
    })
  }

  // Vadeli mevduat: vade sonu günü.
  for (const a of accounts) {
    if (a.isArchived) continue
    const terms = depositTerms(a)
    if (!terms) continue
    add({
      key: `deposit:${a.id}`, fireDate: terms.end,
      title: `${a.name} vadesi bugün doluyor`, body: 'Faizi işlemek için uygulamayı aç',
      url: `/accounts/${a.id}`,
    })
  }

  return out.sort((x, y) => x.fireDate.localeCompare(y.fireDate) || x.key.localeCompare(y.key))
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
function trDay(d: string): string {
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
}

/** Liste değişti mi? İstemci gereksiz yazmayı bununla atlar. */
export function remindersFingerprint(list: PushReminder[]): string {
  let h = 0
  for (const r of list) {
    const s = `${r.key}|${r.fireDate}|${r.title}|${r.body}|${r.url}\n`
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  }
  return `${list.length}:${h >>> 0}`
}
