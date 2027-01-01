'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Header } from '@/components/layout/Header'
import { PrintButton } from '@/components/layout/PrintSupport'
import { EmptyState } from '@/components/ui/EmptyState'
import { CatMark, Delta, KpiCard, Section, ShareRow, YearNav } from '@/components/reports/summary-bits'
import { TransactionList } from '@/components/transactions/TransactionList'
import { useAccountStore, useCategoryStore, usePeopleStore, useSettingsStore, useTransactionStore } from '@/store'
import { buildYearSummary } from '@/lib/reports/year-summary'
import { buildBankFees } from '@/lib/reports/bank-fees'
import { formatCurrency, formatWhole } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { useMounted } from '@/lib/hooks/useMounted'

/* Yıl Özeti — Aylık Özet'in yıllık hâli: ne kazandın, ne harcadın, ne kadar
   biriktirdin; en pahalı ay, en çok harcanan kategoriler ve yerler, bankalara
   ödenen, en büyük giderler. Kurallar buildYearSummary'de. */

const monthName = (m: string) => formatDate(`${m}-01`, 'MMMM')
/** Ocak ayında "yıl özeti" biten yıldır. */
const defaultYear = (t: string) => Number(t.slice(0, 4)) - (t.slice(5, 7) === '01' ? 1 : 0)

export default function YearSummaryPage() {
  return useMounted() ? <YearSummary /> : <Header title="Yıl Özeti" />
}

function YearSummary() {
  const asOf = today()
  const thisYear = Number(asOf.slice(0, 4))
  const [year, setYear] = useState(() => defaultYear(asOf))
  const transactions = useTransactionStore(s => s.transactions)
  const ready        = useTransactionStore(s => s.ready)
  const categories   = useCategoryStore(s => s.categories)
  const people       = usePeopleStore(s => s.people)
  const accounts     = useAccountStore(s => s.accounts)
  const includePnl   = useSettingsStore(s => s.includeFundGain)

  const s = useMemo(
    () => buildYearSummary(transactions, year, { categories, people, includeRealizedPnl: includePnl, asOf }),
    [transactions, year, categories, people, includePnl, asOf],
  )
  const fees = useMemo(() => buildBankFees(transactions, year, { categories, accounts, asOf }), [transactions, year, categories, accounts, asOf])
  const catById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  const { current: cur, previous: prev } = s
  const maxMonth = Math.max(0, ...s.months.flatMap(m => [m.expense, m.income]))
  const noPrev = <div className="text-xs text-muted-foreground">Geçen yıl kayıt yok</div>

  return (
    <>
      <Header title="Yıl Özeti" />
      <div className="flex flex-wrap items-center gap-3 px-6 py-3 border-b border-border/50">
        <YearNav year={year} setYear={setYear} maxYear={thisYear} />
        {s.partial && (
          <span className="text-xs rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 px-2 py-0.5">
            Yıl sürüyor · kıyas: 1 Oca – {formatDate(asOf, 'd MMM')}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Link href="/reports" className="print:hidden text-xs text-muted-foreground hover:text-foreground">Raporlar →</Link>
          <PrintButton />
        </div>
      </div>

      {s.txCount === 0 ? (
        ready && <div className="p-6"><EmptyState icon="📅" title={`${year} yılında kayıt yok`} description="Başka bir yıl seç ya da işlem ekle." /></div>
      ) : (
        <div className="p-6 flex flex-col gap-5 max-w-5xl print:p-0" data-testid="year-summary">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard title="Kazandığın" value={formatCurrency(cur.income)} tone="text-green-600">
              {prev ? <Delta current={cur.income} prev={prev.income} goodWhenUp label="Geçen yıl" /> : noPrev}
            </KpiCard>
            <KpiCard title="Harcadığın" value={formatCurrency(cur.expense)} tone="text-destructive">
              {prev ? <Delta current={cur.expense} prev={prev.expense} goodWhenUp={false} label="Geçen yıl" /> : noPrev}
            </KpiCard>
            <KpiCard title={cur.net < 0 ? 'Fazla harcadığın' : 'Biriktirdiğin'} value={formatCurrency(Math.abs(cur.net))} tone={cur.net < 0 ? 'text-destructive' : undefined}>
              <div className="text-xs text-muted-foreground">
                {cur.savingsRate === null ? 'Gelir kaydı yok' : cur.net < 0 ? 'Gelirinden fazla harcadın' : `Gelirinin %${Math.round(cur.savingsRate)} kadarı`}
              </div>
              {prev && <div className="text-xs text-muted-foreground">Geçen yıl: <span className="font-medium">{formatCurrency(prev.net)}</span></div>}
            </KpiCard>
            <KpiCard title="En çok harcadığın ay" value={s.topMonth ? monthName(s.topMonth.month) : '—'}>
              {s.topMonth && <div className="text-xs text-muted-foreground">{formatCurrency(s.topMonth.expense)}</div>}
              <div className="text-xs text-muted-foreground">Aylık ortalama: <span className="font-medium">{formatCurrency(s.avgExpense)}</span></div>
            </KpiCard>
          </div>

          <Section
            title="Ay ay gelir ve gider"
            aside={
              <span className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-green-600" />Gelir</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-destructive" />Gider</span>
              </span>
            }
          >
            <ul className="flex flex-col gap-2.5">
              {s.months.filter(m => !m.future).map(m => (
                <li key={m.month} className="flex items-center gap-3 text-xs" data-testid="year-month">
                  <span className="w-14 flex-shrink-0 text-muted-foreground">{monthName(m.month)}</span>
                  <span className="flex-1 min-w-0 flex flex-col gap-1" aria-hidden>
                    <span className="h-1.5 rounded-full bg-green-600" style={{ width: `${maxMonth > 0 ? Math.max(0, m.income / maxMonth) * 100 : 0}%` }} />
                    <span className="h-1.5 rounded-full bg-destructive" style={{ width: `${maxMonth > 0 ? Math.max(0, m.expense / maxMonth) * 100 : 0}%` }} />
                  </span>
                  <span className="flex-shrink-0 w-32 sm:w-40 grid grid-cols-2 gap-2 text-right tabular-nums">
                    <span className="text-green-600">{formatWhole(m.income)}</span>
                    <span className="text-destructive">{formatWhole(m.expense)}</span>
                  </span>
                </li>
              ))}
            </ul>
            {s.bestMonth && (
              <p className="mt-4 text-sm text-muted-foreground">
                En çok biriktirdiğin ay <span className="font-medium text-foreground">{monthName(s.bestMonth.month)}</span>: {formatCurrency(s.bestMonth.net)}
              </p>
            )}
          </Section>

          <div className="grid gap-5 lg:grid-cols-2 items-start">
            {s.categories.length > 0 && (
              <Section title="En çok harcadığın kategoriler">
                <ul className="flex flex-col gap-3">
                  {s.categories.slice(0, 8).map(c => {
                    const change = c.change === null ? null : Math.round(c.change)
                    return (
                      <ShareRow
                        key={c.categoryId ?? 'none'}
                        mark={<CatMark icon={c.categoryId ? catById.get(c.categoryId)?.icon : undefined} color={c.color} />}
                        name={c.name}
                        note={<>%{Math.round(c.share)}{change !== null && change !== 0 && <span className={change > 0 ? 'text-destructive' : 'text-green-600'}> · {change > 0 ? '▲' : '▼'} %{Math.abs(change)}</span>}</>}
                        amount={c.amount} max={s.categories[0].amount} color={c.color}
                      />
                    )
                  })}
                </ul>
              </Section>
            )}
            <div className="flex flex-col gap-5">
              {s.places.length > 0 && (
                <Section title="En çok harcadığın yerler">
                  <ul className="flex flex-col gap-3">
                    {s.places.map(p => <ShareRow key={p.key} name={p.name} note={`${p.count} harcama`} amount={p.amount} max={s.places[0].amount} />)}
                  </ul>
                </Section>
              )}
              {fees.total > 0 && (
                <Section title="Bankalara ödediğin" aside={<Link href="/reports/bank-fees" className="print:hidden text-xs font-medium text-primary hover:underline">Ayrıntı</Link>}>
                  <div className="text-xl font-semibold tabular-nums">{formatCurrency(fees.total)}</div>
                  <div className="mt-1 text-xs text-muted-foreground">Faiz, kart aidatı, komisyon ve vergiler</div>
                </Section>
              )}
            </div>
          </div>

          {s.largest.length > 0 && (
            <Section title="En büyük giderler">
              <TransactionList transactions={s.largest} sort="amount-desc" showAccount heightClass="max-h-[24rem]" />
            </Section>
          )}
        </div>
      )}
    </>
  )
}
