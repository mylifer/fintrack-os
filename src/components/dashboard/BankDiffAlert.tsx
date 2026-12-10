'use client'

import Link from 'next/link'
import { IconAlertTriangle, IconChevronRight } from '@tabler/icons-react'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDateShort } from '@/lib/utils/date'
import { useBankDiffs } from '@/components/statement-import/useBankDiffs'

/** Masaüstü ana sayfa: son ekstresiyle tutmayan hesaplar. Fark yoksa hiçbir
 *  şey çizmez. Her hesap, açıklaması açık gelen hesap sayfasına götürür.
 *  (Telefonda aynı bilgi "Dikkat" listesinde: MobileDashboard.) */
export function BankDiffAlert() {
  const diffs = useBankDiffs()
  if (diffs.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300" data-testid="bank-diff-alert">
      <span className="flex items-center gap-2 font-semibold">
        <IconAlertTriangle className="size-4 shrink-0" />
        {diffs.length} hesap son ekstresiyle tutmuyor
      </span>
      {diffs.map(d => (
        <Link key={d.account.id} href={`/accounts/${d.account.id}?fark=1`}
          className="inline-flex items-center gap-1 rounded-lg bg-background/60 px-2.5 py-1 font-medium tabular-nums hover:bg-background">
          {d.account.name} · fark {formatCurrency(d.amount, 'TRY')}
          <span className="font-normal opacity-80">({formatDateShort(d.date)} {d.kind === 'card' ? 'ekstresi' : 'dökümü'})</span>
          <IconChevronRight className="size-4" />
        </Link>
      ))}
    </div>
  )
}
