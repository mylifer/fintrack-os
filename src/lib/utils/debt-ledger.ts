import type { Debt, Transaction } from '@/types'
import { isLive } from '@/lib/sync/tombstone'
import { baseAmount } from './fx'
import { toMajor, toMinor } from './money'

/* Borcun "ödenen" toplamı (paidAmount) bir sayaçtır ve satırla birlikte eşitlenir:
   iki cihaz çevrimdışıyken aynı borca ödeme girerse son yazan kazanır ve bir
   ödeme sayaçtan düşer (defterde iki ödeme durur, borç birini görür).
   Sayaç defterdeki ödemelerden AZ olamaz — fazlası olabilir (borç eklenirken
   girilen, uygulamadan önce ödenmiş tutar). Bu yüzden yalnız "defterden az"
   durumu kesin bozulmadır ve onarılır; fazlası olduğu gibi kalır. */

export interface DebtPaidFix {
  debt: Debt
  ledger: number          // debtId'li ödemelerin TL toplamı
  count: number           // ödeme satırı sayısı
  from: number            // mevcut paidAmount
  patch: Pick<Debt, 'paidAmount' | 'paidInstallments' | 'isSettled'>
}

export function findDebtPaidFixes(debts: readonly Debt[], transactions: readonly Transaction[]): DebtPaidFix[] {
  const sums = new Map<string, { minor: number; count: number }>()
  for (const t of transactions) {
    if (!t.debtId || !isLive(t)) continue
    const cur = sums.get(t.debtId) ?? { minor: 0, count: 0 }
    cur.minor += Math.abs(toMinor(baseAmount(t)))
    cur.count += 1
    sums.set(t.debtId, cur)
  }
  const fixes: DebtPaidFix[] = []
  for (const d of debts) {
    if (!isLive(d)) continue
    const s = sums.get(d.id)
    if (!s || s.minor <= toMinor(d.paidAmount)) continue
    const ledger = toMajor(s.minor)
    fixes.push({
      debt: d,
      ledger,
      count: s.count,
      from: d.paidAmount,
      patch: {
        paidAmount: ledger,
        paidInstallments: Math.max(d.paidInstallments ?? 0, s.count),
        isSettled: s.minor >= toMinor(d.totalAmount),
      },
    })
  }
  return fixes
}
