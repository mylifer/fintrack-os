'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Header } from '@/components/layout/Header'
import { PrintButton } from '@/components/layout/PrintSupport'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { Delta, KpiCard, Section, ShareRow, YearNav } from '@/components/reports/summary-bits'
import { TransactionList } from '@/components/transactions/TransactionList'
import { useAccountStore, useCategoryStore, useTransactionStore } from '@/store'
import { buildBankFees, FEE_KIND_LABEL } from '@/lib/reports/bank-fees'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'

/* Banka Masrafları — bir yılda bankalara ödenen faiz, kart aidatı, komisyon
   ve vergiler. Neyin sayıldığı lib/reports/bank-fees.ts'te. */

export default function BankFeesPage() {
  const asOf = today()
  const thisYear = Number(asOf.slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const transactions = useTransactionStore(s => s.transactions)
  const ready        = useTransactionStore(s => s.ready)
  const categories   = useCategoryStore(s => s.categories)
  const accounts     = useAccountStore(s => s.accounts)
  const fees = useMemo(() => buildBankFees(transactions, year, { categories, accounts, asOf }), [transactions, year, categories, accounts, asOf])
  const accById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])

  const months = fees.months.map((amount, i) => ({ amount, month: `${year}-${String(i + 1).padStart(2, '0')}` })).filter(m => m.amount !== 0)
  const maxMonth = Math.max(0, ...months.map(m => m.amount))
  const top = months.reduce<(typeof months)[number] | null>((a, m) => (!a || m.amount > a.amount ? m : a), null)

  return (
    <>
      <Header title="Banka Masrafları" />
      <div className="flex flex-wrap items-center gap-3 px-6 py-3 border-b border-border/50">
        <YearNav year={year} setYear={setYear} maxYear={thisYear} />
        <div className="ml-auto flex items-center gap-2">
          <Link href="/reports" className="print:hidden text-xs text-muted-foreground hover:text-foreground">Raporlar →</Link>
          <PrintButton />
        </div>
      </div>

      {fees.items.length === 0 ? (
        ready && (
          <div className="p-6">
            <EmptyState icon="🏦" title={`${year} yılında banka masrafı yok`} description="Faiz, kart aidatı, komisyon ve ücret kayıtların burada toplanır." />
          </div>
        )
      ) : (
        <div className="p-6 flex flex-col gap-5 max-w-5xl print:p-0" data-testid="bank-fees">
          <div className="grid grid-cols-2 gap-3">
            <KpiCard title={`${year} toplamı`} value={formatCurrency(fees.total)}>
              {fees.prevTotal > 0
                ? <Delta current={fees.total} prev={fees.prevTotal} goodWhenUp={false} label={year === thisYear ? 'Geçen yıl bu güne kadar' : 'Önceki yıl'} />
                : <div className="text-xs text-muted-foreground">Önceki yıl kayıt yok</div>}
            </KpiCard>
            <KpiCard title="En çok ödediğin ay" value={top && top.amount > 0 ? formatDate(`${top.month}-01`, 'MMMM') : '—'}>
              {top && top.amount > 0 && <div className="text-xs text-muted-foreground">{formatCurrency(top.amount)}</div>}
            </KpiCard>
          </div>

          <div className="grid gap-5 lg:grid-cols-2 items-start">
            <Section title="Ne için ödedin?">
              <ul className="flex flex-col gap-3">
                {fees.kinds.map(k => <ShareRow key={k.kind} name={FEE_KIND_LABEL[k.kind]} amount={k.amount} max={fees.kinds[0].amount} />)}
              </ul>
            </Section>
            <Section title="Hangi hesap ve kartta?">
              <ul className="flex flex-col gap-3">
                {fees.accounts.map(a => {
                  const acc = accById.get(a.accountId)
                  return (
                    <ShareRow
                      key={a.accountId}
                      mark={acc && <AccountAvatar account={acc} size="xs" />}
                      name={acc ? <Link href={`/accounts/${acc.id}`} className="hover:underline">{acc.name}</Link> : 'Silinmiş hesap'}
                      amount={a.amount} max={fees.accounts[0].amount} color={acc?.color}
                    />
                  )
                })}
              </ul>
            </Section>
          </div>

          <Section title="Ay ay">
            <ul className="flex flex-col gap-3">
              {months.map(m => <ShareRow key={m.month} name={formatDate(`${m.month}-01`, 'MMMM')} amount={m.amount} max={maxMonth} />)}
            </ul>
          </Section>

          <Section title="Kayıtlar">
            <TransactionList transactions={fees.items} showAccount heightClass="max-h-[32rem]" />
          </Section>
        </div>
      )}
    </>
  )
}
