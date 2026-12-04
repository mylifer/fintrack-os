'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import { Header } from '@/components/layout/Header'
import { PrintButton } from '@/components/layout/PrintSupport'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { useTransactionStore, useCategoryStore, useBudgetStore, useSettingsStore, useAccountStore, useUIStore } from '@/store'
import { Modal } from '@/components/ui/Modal'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, formatMonthYear, prevMonth, nextMonth, currentMonthYear, today } from '@/lib/utils/date'
import { enrichBudget, resolveBudgetCategories, isMonthlyCategoryBudget } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { baseAmount } from '@/lib/utils/fx'
import { pctChange } from '@/lib/utils/period-compare'
import { buildMonthlySummary, type CategoryRow, type MonthFlow } from '@/lib/utils/monthly-summary'
import type { MonthYear } from '@/types'

/* Aylık Özet — bir ayın tek sayfalık dökümü: gelir/gider/net/tasarruf oranı,
   önceki ay ve geçen yılın aynı ayıyla kıyas, kategoriler, hesaplara göre
   harcama, bütçe sonuçları ve en büyük giderler (hangi hesaptan ödendiğiyle). Yazdır / PDF ile arşivlenebilir. Hesap kuralları Raporlar ile
   aynıdır (bkz. buildMonthlySummary). */

/** Ayın ilk haftasında varsayılan geçen ay: "ay sonu özeti" en çok o zaman açılır. */
function defaultMonth(): MonthYear {
  const my = currentMonthYear()
  return new Date().getDate() <= 7 ? prevMonth(my) : my
}

function sameMonth(a: MonthYear, b: MonthYear) {
  return a.month === b.month && a.year === b.year
}

function rangeLabel(f: MonthFlow) {
  const from = formatDate(f.from, 'd'), to = formatDate(f.to, 'd MMMM yyyy')
  return `${from}–${to}`
}

/** % değişim rozeti. `goodWhenUp`: gelir/net için artış iyi, gider için kötü. */
function Delta({ current, prev, goodWhenUp, label }: { current: number; prev: number; goodWhenUp: boolean; label: string }) {
  const pct = pctChange(current, prev)
  if (pct === null) return <div className="text-xs text-muted-foreground">{label}: <span className="font-medium">yeni</span></div>
  const rounded = Math.round(pct)
  if (rounded === 0) return <div className="text-xs text-muted-foreground">{label}: <span className="font-medium">aynı</span> ({formatCurrency(prev)})</div>
  const tone = (rounded > 0) === goodWhenUp ? 'text-green-600' : 'text-destructive'
  return (
    <div className="text-xs text-muted-foreground">
      {label}: <span className={`font-semibold ${tone}`}>{rounded > 0 ? '▲' : '▼'} %{Math.abs(rounded)}</span>
      <span className="ml-1">({formatCurrency(prev)})</span>
    </div>
  )
}

function KpiCard({ title, value, tone, children }: { title: string; value: string; tone?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-1.5 break-inside-avoid">
      <div className="text-xs font-medium tracking-wide uppercase text-muted-foreground">{title}</div>
      <div className={`text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value}</div>
      {children}
    </div>
  )
}

/** Kategori simgesi; silinmiş/kategorisiz satırda renkli nokta. */
function CatMark({ icon, color }: { icon?: string; color?: string }) {
  if (icon) return <CategoryIcon icon={icon} color={color} size={14} />
  return <span className="inline-block w-6 h-6 flex-shrink-0 rounded-md" style={{ background: color ?? '#8C8C8C', opacity: 0.35 }} aria-hidden />
}

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 break-inside-avoid">
      <div className="flex items-baseline justify-between gap-3 mb-4">
        <h2 className="text-xs font-medium tracking-wide uppercase text-muted-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export default function MonthlySummaryPage() {
  const [my, setMy] = useState<MonthYear>(defaultMonth)
  const transactions = useTransactionStore(s => s.transactions)
  const categories   = useCategoryStore(s => s.categories)
  const budgets      = useBudgetStore(useShallow(s => s.budgets))
  const accounts     = useAccountStore(s => s.accounts)
  const includePnl   = useSettingsStore(s => s.includeFundGain)

  const summary = useMemo(
    () => buildMonthlySummary(transactions, my, categories, { includeRealizedPnl: includePnl, asOf: today() }),
    [transactions, my, categories, includePnl],
  )

  const monthBudgets = useMemo(() => {
    const ledger = collapseInstallments(transactions)
    return budgets
      .filter(isMonthlyCategoryBudget)
      .map(b => enrichBudget(b, ledger, my, categories))
      .sort((a, b) => b.percentUsed - a.percentUsed)
  }, [budgets, transactions, my, categories])

  const catById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  const accById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const accTotal = summary.accounts.reduce((s, a) => s + a.amount, 0)
  const openModal = useUIStore(s => s.openModal)

  // Kategori detayı: satıra tıklayınca o ayın o kategorideki harcamaları.
  const [openCat, setOpenCat] = useState<CategoryRow | null>(null)
  const catItems = useMemo(
    () => openCat ? summary.expenseItems.filter(t => (t.categoryId ?? null) === openCat.categoryId) : [],
    [openCat, summary.expenseItems],
  )
  const isFuture = my.year * 12 + my.month > currentMonthYear().year * 12 + currentMonthYear().month
  const { current: cur, previous: prev, lastYear: ly } = summary
  const exceeded = monthBudgets.filter(b => b.status === 'exceeded').length
  const topTotal = summary.categories.reduce((s, c) => s + c.amount, 0)

  return (
    <>
      <Header title="Aylık Özet" />

      <div className="flex flex-wrap items-center gap-3 px-6 py-3 border-b border-border/50">
        <button onClick={() => setMy(prevMonth(my))} aria-label="Önceki ay" className="print:hidden text-muted-foreground hover:text-foreground text-sm px-1">←</button>
        <span className="text-sm font-semibold text-foreground min-w-28 text-center capitalize">{formatMonthYear(my)}</span>
        <button onClick={() => setMy(nextMonth(my))} aria-label="Sonraki ay" disabled={sameMonth(my, currentMonthYear()) || isFuture}
          className="print:hidden text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:hover:text-muted-foreground text-sm px-1">→</button>
        {summary.partial && (
          <span className="text-xs rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 px-2 py-0.5">
            Ay sürüyor · {summary.daysCounted}/{summary.daysInMonth} gün — kıyaslar ayın ilk {summary.daysCounted} günüyle
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Link href="/reports" className="print:hidden text-xs text-muted-foreground hover:text-foreground">Raporlar →</Link>
          <PrintButton />
        </div>
      </div>

      <div className="p-6 flex flex-col gap-5 max-w-5xl print:p-0">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard title="Gelir" value={formatCurrency(cur.income)} tone="text-green-600">
            <Delta current={cur.income} prev={prev.income} goodWhenUp label="Önceki ay" />
            <Delta current={cur.income} prev={ly.income} goodWhenUp label="Geçen yıl" />
          </KpiCard>
          <KpiCard title="Gider" value={formatCurrency(cur.expense)} tone="text-destructive">
            <Delta current={cur.expense} prev={prev.expense} goodWhenUp={false} label="Önceki ay" />
            <Delta current={cur.expense} prev={ly.expense} goodWhenUp={false} label="Geçen yıl" />
          </KpiCard>
          <KpiCard title="Net" value={formatCurrency(cur.net)} tone={cur.net < 0 ? 'text-destructive' : undefined}>
            <div className="text-xs text-muted-foreground">Önceki ay: <span className="font-medium">{formatCurrency(prev.net)}</span></div>
            <div className="text-xs text-muted-foreground">Geçen yıl: <span className="font-medium">{formatCurrency(ly.net)}</span></div>
          </KpiCard>
          <KpiCard
            title="Tasarruf oranı"
            value={cur.savingsRate === null ? '—' : `%${Math.round(cur.savingsRate)}`}
            tone={cur.savingsRate !== null && cur.savingsRate < 0 ? 'text-destructive' : undefined}
          >
            <div className="text-xs text-muted-foreground">
              Önceki ay: <span className="font-medium">{prev.savingsRate === null ? '—' : `%${Math.round(prev.savingsRate)}`}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              Günlük ort. gider: <span className="font-medium">{formatCurrency(summary.dailyAvgExpense)}</span>
            </div>
          </KpiCard>
        </div>

        <div className="text-xs text-muted-foreground -mt-2">
          {rangeLabel(cur)} · {summary.txCount} işlem · kıyas: {rangeLabel(prev)} ve {rangeLabel(ly)}
        </div>

        {summary.increases.length > 0 && (
          <Section title="Dikkat çekenler">
            <ul className="flex flex-col gap-2 text-sm">
              {summary.increases.map(c => (
                <li key={c.categoryId ?? 'none'} className="flex items-center gap-2">
                  <span className="text-destructive">▲</span>
                  <span className="font-medium">{c.name}</span>
                  <span className="text-muted-foreground">
                    önceki aya göre {formatCurrency(c.amount - c.prevAmount)} fazla
                    {c.change !== null && <> (%{Math.round(c.change)})</>}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Kategoriler" aside={<span className="text-xs text-muted-foreground">Gider · önceki ay · geçen yıl</span>}>
          {summary.categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu ay gider yok.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sr-only">
                <tr><th>Kategori</th><th>Bu ay</th><th>Önceki ay</th><th>Değişim</th><th>Geçen yıl</th></tr>
              </thead>
              <tbody>
                {summary.categories.map(c => {
                  const cat = c.categoryId ? catById.get(c.categoryId) : undefined
                  const share = topTotal > 0 ? (c.amount / topTotal) * 100 : 0
                  const change = c.change === null ? null : Math.round(c.change)
                  return (
                    <tr
                      key={c.categoryId ?? 'none'}
                      onClick={() => setOpenCat(c)}
                      className="border-t border-border/50 first:border-t-0 cursor-pointer hover:bg-secondary/40 transition-colors"
                    >
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <CatMark icon={cat?.icon} color={c.color} />
                          {/* Klavyeyle de açılsın diye ad bir düğme; tıklama satırın tamamında */}
                          <button type="button" onClick={e => { e.stopPropagation(); setOpenCat(c) }} className="truncate text-left hover:underline focus-visible:underline outline-none">
                            {c.name}
                          </button>
                          <span className="text-xs text-muted-foreground">%{Math.round(share)}</span>
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">{formatCurrency(c.amount)}</td>
                      <td className="py-2 pr-3 text-right text-muted-foreground tabular-nums whitespace-nowrap hidden sm:table-cell print:table-cell">{formatCurrency(c.prevAmount)}</td>
                      <td className={`py-2 pr-3 text-right text-xs tabular-nums whitespace-nowrap ${change === null || change === 0 ? 'text-muted-foreground' : change > 0 ? 'text-destructive' : 'text-green-600'}`}>
                        {change === null ? 'yeni' : change === 0 ? '=' : `${change > 0 ? '▲' : '▼'} %${Math.abs(change)}`}
                      </td>
                      <td className="py-2 text-right text-muted-foreground tabular-nums whitespace-nowrap hidden md:table-cell print:table-cell">{formatCurrency(c.yearAmount)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Section>

        {summary.accounts.length > 0 && (
          <Section title="Hesaplara göre harcama" aside={<span className="text-xs text-muted-foreground">Gider · önceki aya göre</span>}>
            <ul className="flex flex-col gap-3">
              {summary.accounts.map(a => {
                const acc = accById.get(a.accountId)
                const share = accTotal > 0 ? (a.amount / accTotal) * 100 : 0
                const change = a.change === null ? null : Math.round(a.change)
                const name = acc?.name ?? 'Silinmiş hesap'
                return (
                  <li key={a.accountId} className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-sm min-w-0">
                      {acc ? <AccountAvatar account={acc} size="xs" /> : <span className="w-5 h-5 rounded-full bg-muted flex-shrink-0" aria-hidden />}
                      {acc
                        ? <Link href={`/accounts/${acc.id}`} className="truncate hover:underline">{name}</Link>
                        : <span className="truncate text-muted-foreground">{name}</span>}
                      <span className="text-xs text-muted-foreground">%{Math.round(share)}</span>
                      <span className={`ml-auto text-xs tabular-nums whitespace-nowrap ${change === null || change === 0 ? 'text-muted-foreground' : change > 0 ? 'text-destructive' : 'text-green-600'}`}>
                        {change === null ? 'yeni' : change === 0 ? '=' : `${change > 0 ? '▲' : '▼'} %${Math.abs(change)}`}
                      </span>
                      <span className="w-28 text-right font-semibold tabular-nums whitespace-nowrap">{formatCurrency(a.amount)}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-foreground/[0.07] overflow-hidden" aria-hidden>
                      <div className="h-full rounded-full" style={{ width: `${share}%`, background: acc?.color ?? 'var(--muted-foreground)' }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          </Section>
        )}

        {monthBudgets.length > 0 && (
          <Section
            title="Bütçeler"
            aside={
              <span className={`text-xs font-medium ${exceeded ? 'text-destructive' : 'text-green-600'}`}>
                {monthBudgets.length - exceeded}/{monthBudgets.length} limit içinde
              </span>
            }
          >
            <ul className="flex flex-col gap-3">
              {monthBudgets.map(b => (
                <li key={b.id} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate">{resolveBudgetCategories(b, categories).label}</span>
                    <span className="tabular-nums whitespace-nowrap text-xs text-muted-foreground">
                      <span className={b.status === 'exceeded' ? 'text-destructive font-semibold' : 'text-foreground font-medium'}>{formatCurrency(b.spent)}</span>
                      {' / '}{formatCurrency(b.limit)}
                    </span>
                  </div>
                  <ProgressBar percent={b.percentUsed} status={b.status} />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {summary.largestExpenses.length > 0 && (
          <Section title="En büyük giderler" aside={<span className="text-xs text-muted-foreground hidden sm:inline">Hesap · tutar</span>}>
            <ul className="flex flex-col">
              {summary.largestExpenses.map(t => {
                const cat = t.categoryId ? catById.get(t.categoryId) : undefined
                const acc = accById.get(t.accountId)
                return (
                  <li key={t.id} className="flex items-center gap-3 py-2 border-t border-border/50 first:border-t-0 text-sm">
                    <CatMark icon={cat?.icon} color={cat?.color} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{t.description || cat?.name || 'Gider'}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {formatDate(t.date.slice(0, 10), 'd MMMM')}{cat ? ` · ${cat.name}` : ''}
                        {/* Telefonda hesap sütunu yok: hesap alt satırda */}
                        {acc && <span className="sm:hidden print:hidden"> · {acc.name}</span>}
                      </div>
                    </div>
                    {/* Hesap sütunu: harcama hangi hesaptan yapıldı */}
                    <div className="hidden sm:flex print:flex items-center gap-2 w-44 min-w-0 flex-shrink-0 text-muted-foreground">
                      {acc ? <AccountAvatar account={acc} size="xs" /> : null}
                      <span className="truncate">{acc?.name ?? 'Silinmiş hesap'}</span>
                    </div>
                    <span className="sm:w-28 text-right font-semibold tabular-nums whitespace-nowrap">{formatCurrency(baseAmount(t))}</span>
                  </li>
                )
              })}
            </ul>
          </Section>
        )}
      </div>

      <Modal open={!!openCat} onClose={() => setOpenCat(null)} title={openCat ? `${openCat.name} · ${formatMonthYear(my)}` : undefined} size="lg">
        {openCat && (
          <div className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-2xl font-semibold tabular-nums">{formatCurrency(openCat.amount)}</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {catItems.length} harcama · önceki ay {formatCurrency(openCat.prevAmount)}
                </div>
              </div>
            </div>
            <ul className="flex flex-col -mx-2">
              {catItems.map((t, i) => {
                const acc = accById.get(t.accountId)
                const amt = baseAmount(t)
                return (
                  <li key={`${t.id}:${i}`}>
                    <button
                      type="button"
                      onClick={() => { setOpenCat(null); openModal('edit-transaction', { id: t.id }) }}
                      className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left text-sm hover:bg-secondary/60 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{t.description || openCat.name}</div>
                        <div className="text-xs text-muted-foreground truncate flex items-center gap-1.5">
                          <span>{formatDate(t.date.slice(0, 10), 'd MMMM')}</span>
                          {acc && <><span aria-hidden>·</span><AccountAvatar account={acc} size="xs" /><span className="truncate">{acc.name}</span></>}
                        </div>
                      </div>
                      <span className={`font-semibold tabular-nums whitespace-nowrap ${amt < 0 ? 'text-green-600' : ''}`}>
                        {amt < 0 ? `+${formatCurrency(-amt)}` : formatCurrency(amt)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {catItems.some(t => baseAmount(t) < 0) && (
              <p className="text-xs text-muted-foreground">Yeşil tutarlar iadedir; toplamdan düşülür.</p>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}
