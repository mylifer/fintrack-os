'use client'

import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { addDays, format, parseISO } from 'date-fns'
import type { Account, BudgetWithSpent, MonthYear, RecurringTransaction, Transaction } from '@/types'
import { useRecurringStore } from './recurring.store'
import { dueRecurring, getSettledRecurring } from './recurring-settled'
import { useTransactionStore } from './transactions.store'
import { useAccountStore } from './accounts.store'
import { useDebtStore } from './debts.store'
import { usePaymentsStore } from './payments.store'
import { useBudgetStore } from './budgets.store'
import { useCategoryStore } from './categories.store'
import { recurringOccurrences } from '@/lib/utils/recurrence'
import { collapseInstallments } from '@/lib/utils/installments'
import { today, currentMonthYear } from '@/lib/utils/date'
import { awaitsApproval, enrichTotalBudget, isTotalBudget } from '@/lib/utils/calculations'
import { expectedRefunds, type ExpectedRefund } from '@/lib/utils/expected-refund'
import { depositTerms, projectDeposit } from '@/lib/utils/deposit'
import { budgetPace, type BudgetPace } from '@/lib/utils/budget-pace'
import { assignCardPayments, buildSchedule, buildTargets, monthOf, type PaymentRow } from '@/lib/payments/schedule'

/* ── Bildirim merkezi ─────────────────────────────────────────────────────
   Bildirimler TÜRETİLMİŞ veridir — ayrı tablo/entity yok. Kaynaklar:
     • vadesi gelmiş tekrarlayanlar (recurring store getDue),
     • onay bekleyen gelecek işlemler (awaitsApproval — taksitler hariç),
     • ödeme takibi: son günü bugün ya da geçmiş, ödenmemiş kart/borç ödemeleri
       (lib/payments/schedule.ts — sayfadaki "Gecikmiş/Bugün" ile aynı satırlar),
     • yaklaşan (7 gün) pending işlemler + tekrarlayanlar + ödemeler (salt bilgi),
     • vadesi dolan (aksiyon: faizi işle) ve 7 gün içinde dolacak vadeli mevduat,
     • bu ay uyarı eşiğini geçen ya da aşılan bütçeler, toplam aylık limit
       dahil (aynı 'budget-alert' türü; etiketi resolveBudgetCategories verir)
       (salt bilgi — rozete sayılmaz: ay boyunca kapatılamaz, sayaç hep dolu kalırdı. Onun yerine
       zil, GÖRÜLMEMİŞ bir bütçe uyarısında nokta gösterir; bkz. budgetAlertKey).
   Ödeme bildirimi, tekrarlayanlar gibi onay ANINDA işlem üretir; önceden taslak
   işlem YAZILMAZ. Kullanıcı transferi elle girerse ay tespitle ödendi olur ve
   bildirim kendiliğinden düşer — çift kayıt ya da silinecek taslak oluşmaz.
   Persist edilenler: lastSeenAt ve görülmüş bütçe uyarısı anahtarları.
   planned.ts projeksiyonları (kaydedilmemiş satırlar) burada GÖRÜNMEZ — kaynak
   şablon zaten recurring-due olarak listede, çift bildirim olmasın. */

export type AppNotification =
  | { kind: 'recurring-due'; recurring: RecurringTransaction; dueSince: string; missedCount: number }
  | { kind: 'recurring-upcoming'; recurring: RecurringTransaction }
  | { kind: 'future-tx-due'; tx: Transaction }        // pending && date <= today
  | { kind: 'future-tx-upcoming'; tx: Transaction }   // pending && today < date <= today+7
  | { kind: 'payment-due'; row: PaymentRow }          // kart/borç ödemesi: son günü bugün ya da geçti
  | { kind: 'payment-upcoming'; row: PaymentRow }     // kart/borç ödemesi: 7 gün içinde
  // bu ay: eşik geçildi ya da aşıldı; `pace` varsa eşik henüz geçilmedi ama bu
  // hızla ay sonunda aşılacak (status 'ok' kalır, anahtarı da ayrı olur)
  | { kind: 'budget-alert'; budget: BudgetWithSpent; month: MonthYear; pace?: BudgetPace }
  | { kind: 'deposit-matured'; account: Account; end: string; net: number }   // vade doldu, faiz işlenmedi
  | { kind: 'deposit-upcoming'; account: Account; end: string; net: number }  // vade 7 gün içinde
  | { kind: 'refund-late'; refund: ExpectedRefund }     // beklenen iade 14 günde gelmedi
  | { kind: 'refund-waiting'; refund: ExpectedRefund }  // beklenen iade (salt bilgi)

const UPCOMING_DAYS = 7

/** Bir bütçe uyarısının kimliği: ay VE durum dahil — aynı ay 'warning'ten
 *  'exceeded'a geçen bütçe, görülmüş olsa bile yeniden "yeni" sayılır. */
export function budgetAlertKey(n: Extract<AppNotification, { kind: 'budget-alert' }>): string {
  return `${n.budget.id}:${n.month.year}-${n.month.month}:${n.budget.status}`
}

interface NotificationsState {
  lastSeenAt: string | null   // "yeni" vurgusu için
  seenBudgetAlerts: string[]  // panel açıldığında görülen bütçe uyarıları (budgetAlertKey)
  dayTick: number             // gün değişiminde artar → türetilmiş listeler tazelenir
  markSeen: (budgetAlertKeys?: string[]) => void
  refresh: () => void
}

export const useNotificationsStore = create<NotificationsState>()(
  persist(
    set => ({
      lastSeenAt: null,
      seenBudgetAlerts: [],
      dayTick: 0,
      markSeen: budgetAlertKeys => set(s => ({
        lastSeenAt: new Date().toISOString(),
        // Yalnız GÜNCEL uyarılar saklanır: geçen ayların anahtarları birikmesin
        seenBudgetAlerts: budgetAlertKeys ?? s.seenBudgetAlerts,
      })),
      // DataProvider gece yarısı geçişinde çağırır: bildirimler today()'e bağlı
      // türetildiğinden, store'lar değişmese de sayaç/panel yeniden hesaplanmalı.
      refresh: () => set(s => ({ dayTick: s.dayTick + 1 })),
    }),
    {
      name: 'fintrack-notifications',
      partialize: s => ({ lastSeenAt: s.lastSeenAt, seenBudgetAlerts: s.seenBudgetAlerts }),
    },
  ),
)

/** Anlık bildirim listesi (store state'lerinden türetilir, reaktif değildir —
 *  bileşenlerde useNotifications() kullanın). */
export function getNotifications(): AppNotification[] {
  const todayStr = today()
  const horizon = format(addDays(parseISO(todayStr), UPCOMING_DAYS), 'yyyy-MM-dd')
  const out: AppNotification[] = []

  // Defterde ödemesi bulunan dönemler bekleyen sayılmaz
  const settled = getSettledRecurring()
  for (const r of dueRecurring(settled, todayStr)) {
    out.push({
      kind: 'recurring-due',
      recurring: r,
      dueSince: r.nextDueDate,
      missedCount: recurringOccurrences(r, todayStr).length,
    })
  }
  for (const r of settled.recurring) {
    if (!r.isActive) continue
    // Sıradaki dönem bitişten sonraysa şablon bitmiştir — yaklaşan da yok
    if (r.endDate && r.nextDueDate > r.endDate) continue
    if (r.nextDueDate > todayStr && r.nextDueDate <= horizon) {
      out.push({ kind: 'recurring-upcoming', recurring: r })
    }
  }

  const transactions = useTransactionStore.getState().transactions
  for (const t of transactions) {
    if (!awaitsApproval(t)) continue   // taksitler onay beklemez
    const d = t.date.slice(0, 10)
    if (d <= todayStr) out.push({ kind: 'future-tx-due', tx: t })
    else if (d <= horizon) out.push({ kind: 'future-tx-upcoming', tx: t })
  }

  // Ödeme takibi — ödeme günü girilmemiş kartlar satır üretmez (varsayım yok).
  const accounts = useAccountStore.getState().accounts
  const { plans, occurrences } = usePaymentsStore.getState()
  const targets = buildTargets({ accounts, debts: useDebtStore.getState().debts, plans })
  if (targets.length > 0) {
    const current = monthOf(todayStr)
    const from = targets.reduce((m, t) => (t.startMonth < m ? t.startMonth : m), current)
    const rows = buildSchedule({
      targets, occurrences, transactions, from, to: monthOf(horizon), todayStr,
      cardPayments: assignCardPayments(accounts, transactions),
    })
    for (const row of rows) {
      if (row.timing === 'overdue' || row.timing === 'today') out.push({ kind: 'payment-due', row })
      else if (row.timing === 'soon') out.push({ kind: 'payment-upcoming', row })
    }
  }

  // Vadeli mevduat — faiz işlenince koşullar ileri kayar ya da silinir (bkz.
  // deposit-actions), bu yüzden dolmuş vade bildirimi kendiliğinden düşer.
  for (const a of accounts) {
    if (a.isArchived) continue
    const terms = depositTerms(a)
    if (!terms || terms.end > horizon) continue
    const net = projectDeposit(a.balance, terms, todayStr).net
    out.push({ kind: terms.end <= todayStr ? 'deposit-matured' : 'deposit-upcoming', account: a, end: terms.end, net })
  }

  // Beklenen iadeler — iade deftere girince kendiliğinden düşer
  for (const refund of expectedRefunds(transactions, todayStr)) {
    out.push({ kind: refund.late ? 'refund-late' : 'refund-waiting', refund })
  }

  // Bütçeler — Bütçeler sayfasıyla AYNI taban (taksitler satın alma ayına
  // toplu yazılır), yoksa sayfa "ok" derken bildirim "aşıldı" diyebilirdi.
  const month = currentMonthYear()
  const ledger = collapseInstallments(transactions)
  // Toplam aylık limit (bkz. calculations.ts → isTotalBudget) — aynı defter,
  // aynı eşik kuralı; panel onu kategori bütçesi uyarısıyla aynı satırda gösterir.
  const total = useBudgetStore.getState().budgets.find(isTotalBudget)
  // Eşik geçilmediyse gidişat: bu hızla ay sonunda aşılacak mı (bkz. budget-pace)
  const categories = useCategoryStore.getState().categories
  const pushBudget = (budget: BudgetWithSpent) => {
    if (budget.status !== 'ok') { out.push({ kind: 'budget-alert', budget, month }); return }
    const pace = budgetPace(budget, budget.spent, budget.limit, ledger, categories, month, todayStr)
    if (pace) out.push({ kind: 'budget-alert', budget, month, pace })
  }
  if (total) pushBudget(enrichTotalBudget(total, ledger, month))
  for (const budget of useBudgetStore.getState().getMonthBudgets(month, ledger)) pushBudget(budget)

  return out
}

/** Panel açıldığından beri görülmemiş bir bütçe uyarısı var mı? (zil noktası) */
export function hasUnseenBudgetAlert(list: AppNotification[], seen: string[]): boolean {
  return list.some(n => n.kind === 'budget-alert' && !seen.includes(budgetAlertKey(n)))
}

/** Şu anki bütçe uyarılarının anahtarları — markSeen'e verilir. */
export function currentBudgetAlertKeys(list: AppNotification[]): string[] {
  return list.flatMap(n => (n.kind === 'budget-alert' ? [budgetAlertKey(n)] : []))
}

/** Rozet sayısı = aksiyon bekleyenler (recurring-due + future-tx-due + payment-due + deposit-matured + refund-late). */
export function getActionableCount(list: AppNotification[] = getNotifications()): number {
  return list.reduce(
    (n, x) => n + (x.kind === 'recurring-due' || x.kind === 'future-tx-due' || x.kind === 'payment-due' || x.kind === 'deposit-matured' || x.kind === 'refund-late' ? 1 : 0),
    0,
  )
}

/** Reaktif bildirim listesi — kaynak store'lar ve gün değişimi (dayTick)
 *  değiştikçe yeniden türetilir. */
export function useNotifications(): AppNotification[] {
  const recurring    = useRecurringStore(s => s.recurring)
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(s => s.accounts)
  const debts        = useDebtStore(s => s.debts)
  const plans        = usePaymentsStore(s => s.plans)
  const occurrences  = usePaymentsStore(s => s.occurrences)
  const budgets      = useBudgetStore(s => s.budgets)
  const categories   = useCategoryStore(s => s.categories)
  const dayTick      = useNotificationsStore(s => s.dayTick)
  return useMemo(
    () => cachedNotifications([recurring, transactions, accounts, debts, plans, occurrences, budgets, categories, dayTick]),
    [recurring, transactions, accounts, debts, plans, occurrences, budgets, categories, dayTick],
  )
}

/* Zil her sayfanın başlığında yeniden kurulur; useMemo bileşene özel olduğu
   için her sayfa geçişinde bildirimler baştan hesaplanıyordu (25 bin işlemde
   ~0,4 sn donma, Ara 2026 hız ölçümü). Girdiler aynı nesnelerse son sonuç
   modül düzeyinde yeniden kullanılır. */
let lastNotif: { deps: readonly unknown[]; value: AppNotification[] } | null = null
function cachedNotifications(deps: readonly unknown[]): AppNotification[] {
  if (lastNotif && lastNotif.deps.length === deps.length && lastNotif.deps.every((d, i) => d === deps[i])) return lastNotif.value
  const value = getNotifications()
  lastNotif = { deps, value }
  return value
}
