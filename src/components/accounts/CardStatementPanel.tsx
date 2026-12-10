'use client'

import { Fragment, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronRightIcon, XIcon } from 'lucide-react'
import { useAccountStore, usePaymentsStore, useTransactionStore } from '@/store'
import { buildCardStatements, type StatementStatus } from '@/lib/utils/card-statement'
import { assignCardPayments } from '@/lib/payments/schedule'
import { planIdFor } from '@/lib/payments/ids'
import { resolveCardDays } from '@/lib/payments/bank-rules'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { toMajor, toMinor } from '@/lib/utils/money'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog'
import type { Account } from '@/types'

const STATUS: Record<StatementStatus, { label: string; variant: 'ok' | 'danger' | 'amber' | 'secondary' }> = {
  clear:   { label: 'Borç yok', variant: 'secondary' },
  paid:    { label: 'Ödendi',   variant: 'ok' },
  partial: { label: 'Kısmi',    variant: 'amber' },
  open:    { label: 'Bekliyor', variant: 'secondary' },
  overdue: { label: 'Gecikti',  variant: 'danger' },
}

const fmtDay = (iso: string) => formatDate(iso, 'd MMM')

/** Kredi kartı hesabının ekstreleri (lib/utils/card-statement). Uygulamaya
 *  girilen işlemlerden hesaplanır — bankanın ekstresiyle farkı eksik girilmiş
 *  işlemdir. */
function useCardStatements(account: Account) {
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(s => s.accounts)
  const plan = usePaymentsStore(s => s.plans.find(p => p.id === planIdFor('card', account.id)))
  const occurrences = usePaymentsStore(s => s.occurrences)

  const todayStr = today()
  // Kesim + fark ve tatil kuralı (Kart Takvimi ile aynı — bank-rules)
  const resolved = resolveCardDays(account, plan)
  const result = useMemo(() => buildCardStatements(account, transactions, {
    days: resolved.days,
    payments: assignCardPayments(accounts, transactions).get(account.id) ?? [],
    dueDay: plan?.dayOfMonth ?? null,
    minPayPct: account.minPayPct && account.minPayPct !== 3 ? account.minPayPct : null,
    todayStr,
    // Kart Takvimi'nde aya özel girilen kesim / son ödeme tarihleri
    overrides: new Map(occurrences
      .filter(o => o.targetKind === 'card' && o.targetId === account.id && !o.deleted_at)
      .map(o => [o.month, { statementDate: o.statementDate ?? null, dueDate: o.dueDate ?? null }])),
    // resolved.days: account + plan değerlerinden türer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [account, accounts, transactions, plan?.dayOfMonth, todayStr, occurrences])

  return { result, plan, resolved }
}

/** Hesap detayının üst kısmındaki "Ekstre" düğmesi. Ödenmemiş son ekstrenin
 *  son ödeme günü düğmenin içinde küçük bir etiketle görünür; tıklanınca
 *  ekstre penceresi açılır (telefonda alttan açılan sayfa). */
export function CardStatementButton({ account }: { account: Account }) {
  const [open, setOpen] = useState(false)
  const { result, plan, resolved } = useCardStatements(account)
  const last = result.statements[0]
  const due = last?.dueDate && (last.status === 'open' || last.status === 'partial' || last.status === 'overdue')
    ? last : null

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog">
        Ekstre
        {due && (
          <span
            className={cn(
              'rounded-full px-1.5 py-px text-xs font-semibold tabular-nums',
              due.status === 'overdue'
                ? 'bg-destructive/10 text-destructive'
                : 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
            )}
            title={due.status === 'overdue' ? 'Son ödeme günü geçti' : 'Son ödeme günü'}
          >
            {fmtDay(due.dueDate!)}
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className={cn(
            'flex max-h-[calc(100dvh-3rem)] flex-col gap-0 overflow-hidden rounded-3xl bg-card p-0 sm:max-w-[760px]',
            // Telefonda alttan açılan sayfa
            'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none',
            'max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0',
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-6 pt-5 pb-3.5 max-sm:px-4">
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold text-foreground">Ekstre · {account.name}</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-muted-foreground">
                Kesim her ayın {account.statementDay ?? 1}&apos;i
                {resolved.days.gapDays
                  ? ` · son ödeme kesimden ${resolved.days.gapDays} gün sonra`
                  : plan?.dayOfMonth ? ` · son ödeme ${plan.dayOfMonth}'i` : ''}
                {' · '}<Link href="/payments" className="text-primary hover:underline">Ödeme Takibi</Link>
              </DialogDescription>
            </div>
            <DialogClose
              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label="Kapat"
            >
              <XIcon className="size-4" />
            </DialogClose>
          </div>
          <StatementBody account={account} result={result} hasDueDay={!!plan?.dayOfMonth} />
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Kart detayında sayfada duran ödeme kartı: ödenmemiş son ekstrenin kalanı,
 *  son ödeme tarihi ve "Bu ekstreyi öde" (Ödeme Takibi'nin ödeme penceresini
 *  açar; ödeme orada kaydedilir ve takip güncellenir). Ödenecek ekstre yoksa
 *  çizilmez. Son ödeme günü girilmemişse önce onu girmeye yönlendirir. */
export function CardDueCard({ account }: { account: Account }) {
  const { result, plan } = useCardStatements(account)
  const last = result.statements[0]
  if (!last || !(last.status === 'open' || last.status === 'partial' || last.status === 'overdue')) return null
  const remaining = toMajor(Math.max(0, toMinor(last.total) - toMinor(last.paid)))
  if (remaining <= 0) return null
  const money = (n: number) => formatCurrency(n, account.currency)
  const overdue = last.status === 'overdue'
  const daysLeft = last.dueDate
    ? Math.round((Date.parse(last.dueDate) - Date.parse(today())) / 86_400_000)
    : null
  const when = daysLeft === null ? null
    : daysLeft < 0 ? `${-daysLeft} gün gecikti`
      : daysLeft === 0 ? 'bugün son gün'
        : `${daysLeft} gün kaldı`

  return (
    <div className="px-6 lg:px-8 py-4 border-b border-border bg-card flex-shrink-0" data-testid="card-due">
      <div className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3',
        overdue ? 'bg-destructive/10' : 'bg-muted/60',
      )}>
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">
            Son ekstre · {fmtDay(last.period.from)} – {fmtDay(last.period.to)}
          </div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums">{money(remaining)}</div>
          <div className={cn('text-sm', overdue ? 'text-destructive font-medium' : 'text-muted-foreground')}>
            {last.dueDate
              ? <>Son ödeme {formatDate(last.dueDate, 'd MMMM')}{when ? ` · ${when}` : ''}</>
              : 'Son ödeme günü girilmemiş'}
            {last.minPayment !== null ? ` · asgari ${money(last.minPayment)}` : ''}
          </div>
        </div>
        {plan?.dayOfMonth
          ? (
            <Link
              href={`/payments?ode=${encodeURIComponent(`card:${account.id}`)}`}
              className="inline-flex items-center h-9 px-4 rounded-xl bg-foreground text-background text-sm font-medium hover:opacity-90 transition-opacity"
            >
              Bu ekstreyi öde
            </Link>
          )
          : (
            <Link href="/payments" className="text-sm font-medium text-primary hover:underline">
              Son ödeme gününü gir
            </Link>
          )}
      </div>
    </div>
  )
}

type Result = ReturnType<typeof useCardStatements>['result']

function StatementBody({ account, result, hasDueDay }: { account: Account; result: Result; hasDueDay: boolean }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const money = (n: number) => formatCurrency(n, account.currency)
  const last = result.statements[0]
  const lastTotal = last ? toMinor(last.total) : 0
  const lastPaid  = last ? toMinor(last.paid) : 0
  const remaining = toMajor(Math.max(0, lastTotal - lastPaid))
  const paidPct   = lastTotal > 0 ? Math.min(100, Math.round((lastPaid / lastTotal) * 100)) : 0

  return (
    <div className="flex min-h-0 flex-col gap-5 overflow-y-auto overflow-x-hidden px-6 pt-4.5 pb-6 max-sm:px-4 max-sm:pb-[calc(1.5rem+var(--safe-bottom))]">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {last && (
          <div className="rounded-2xl bg-muted/60 px-4 py-3.5">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Son ekstre · {fmtDay(last.period.from)} – {fmtDay(last.period.to)}</span>
              <Badge variant={STATUS[last.status].variant}>{STATUS[last.status].label}</Badge>
            </div>
            <div className="mt-1 mb-0.5 text-2xl font-semibold tabular-nums">{money(last.total)}</div>
            {lastTotal > 0 && (
              <div className="mt-2.5 mb-1.5 h-1.5 overflow-hidden rounded-full bg-border" aria-hidden>
                <div className="h-full rounded-full bg-green-600" style={{ width: `${paidPct}%` }} />
              </div>
            )}
            {lastTotal > 0 && (
              <div className="text-xs text-muted-foreground tabular-nums">
                Ödenen {money(last.paid)} · kalan {money(remaining)}
              </div>
            )}
            <div className="text-xs text-muted-foreground tabular-nums">
              {last.dueDate
                ? <>Son ödeme <b className="font-semibold text-foreground">{fmtDay(last.dueDate)}</b></>
                : 'Son ödeme günü girilmemiş'}
              {last.minPayment !== null && lastTotal > 0 ? ` · asgari ${money(last.minPayment)}` : ''}
            </div>
          </div>
        )}
        <div className="rounded-2xl border border-border px-4 py-3.5">
          <div className="text-xs text-muted-foreground">
            Dönem içi · {fmtDay(result.open.period.from)} – {fmtDay(result.open.period.to)}
          </div>
          <div className="mt-1 mb-0.5 text-2xl font-semibold tabular-nums">{money(result.open.total)}</div>
          <div className="text-xs text-muted-foreground">{fmtDay(result.open.period.to)}&apos;de kesilecek</div>
        </div>
      </div>

      {!hasDueDay && (
        <p className="m-0 text-xs text-muted-foreground">
          Son ödeme gününü ve asgari ödeme oranını &quot;Düzenle&quot;den girersen gecikme durumu ve asgari tutar da gösterilir.
        </p>
      )}

      {result.statements.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-sm font-semibold">Geçmiş ekstreler</h3>
          <div
            className="grid grid-cols-[20px_minmax(130px,1.3fr)_repeat(3,minmax(90px,1fr))_90px] items-center gap-2 border-b border-border px-2 py-2 text-xs font-medium text-muted-foreground max-sm:hidden"
          >
            <span /><span>Dönem</span><span className="text-right">Borç</span>
            <span className="text-right">Asgari</span><span className="text-right">Ödenen</span><span>Durum</span>
          </div>
          {result.statements.map(s => {
            const key = s.period.to
            const isOpen = expanded === key
            return (
              <Fragment key={key}>
                <button
                  type="button"
                  className={cn(
                    'grid w-full items-center gap-2 rounded-lg border-b border-border/50 px-2 py-2.5 text-left text-sm hover:bg-accent/40',
                    'grid-cols-[20px_minmax(130px,1.3fr)_repeat(3,minmax(90px,1fr))_90px]',
                    'max-sm:grid-cols-[20px_minmax(0,1fr)_auto] max-sm:gap-y-0.5',
                  )}
                  onClick={() => setExpanded(isOpen ? null : key)}
                  aria-expanded={isOpen}
                >
                  <ChevronRightIcon className={cn('size-4 text-muted-foreground transition-transform', isOpen && 'rotate-90')} />
                  <span>
                    {fmtDay(s.period.from)} – {formatDate(s.period.to, 'd MMM yy')}
                    {s.dueDate && <span className="block text-xs text-muted-foreground">son ödeme {fmtDay(s.dueDate)}</span>}
                  </span>
                  <span className="text-right tabular-nums">{money(s.total)}</span>
                  <span className="text-right tabular-nums text-muted-foreground max-sm:hidden">
                    {s.minPayment !== null && s.total > 0 ? money(s.minPayment) : '—'}
                  </span>
                  <span className={cn('text-right tabular-nums max-sm:hidden', s.paid > 0 ? '' : 'text-muted-foreground')}>
                    {s.paid > 0 ? money(s.paid) : '—'}
                  </span>
                  <span className="max-sm:col-start-2 max-sm:col-end-4">
                    <Badge variant={STATUS[s.status].variant}>{STATUS[s.status].label}</Badge>
                  </span>
                </button>
                {isOpen && (
                  <div className="mt-0.5 mb-2 ml-7 rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm max-sm:ml-0">
                    {s.charges.length === 0 ? (
                      <span className="text-muted-foreground">Bu dönemde işlem yok.</span>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {s.charges.map(t => (
                          <li key={t.id} className="flex items-center justify-between gap-3">
                            <span className="min-w-0 truncate">
                              <span className="mr-2 tabular-nums text-muted-foreground">{fmtDay(t.date)}</span>
                              {t.description}
                              {t.isInstallment && t.installTotal ? (
                                <span className="ml-1 text-muted-foreground">({t.installIndex}/{t.installTotal})</span>
                              ) : null}
                            </span>
                            <span className={cn('flex-shrink-0 tabular-nums', t.type === 'income' && 'text-green-600')}>
                              {t.type === 'income' ? '−' : ''}{formatCurrency(t.amount, t.currency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
      )}

      <p className="m-0 text-xs text-muted-foreground">
        Ekstreler uygulamaya girdiğin işlemlerden hesaplanır; bankanınkiyle fark varsa eksik girilmiş bir işlem vardır.
      </p>
    </div>
  )
}
