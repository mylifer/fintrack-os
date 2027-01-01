'use client'

import Link from 'next/link'
import { IconCircleCheck, IconAlertTriangle } from '@tabler/icons-react'
import { type CalendarUpdate } from '@/lib/statement-import/card-calendar'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { type ParsedStatement } from '@/lib/statement-import/statement'
import { type ImportPlan } from '@/lib/statement-import/classify'
import { bankDiff } from '@/lib/statement-import/bank-diff'

/** Doğrulama özeti: okunan toplam tuttu mu, bankayla fark, kartın ekstre tarihleri. */
export function StatementSummary({ statement, plan, balance, calChanges, applyCalendar, onApplyCalendar }: {
  statement: ParsedStatement
  plan: ImportPlan | null
  balance: ReturnType<typeof bankDiff>
  calChanges: CalendarUpdate['changes']
  applyCalendar: boolean
  onApplyCalendar: (on: boolean) => void
}) {
  const s = statement.summary
  // Elle eşlenen vadesiz dökümde bakiye sütunu yoksa bakiye bilinmez: kıyas gösterilmez
  const accountInfo = statement.account && (!statement.mapped || statement.mapped.hasBalance) ? statement.account : null
  const calValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v, 'd MMM yyyy') : v ?? '—')
  return (
    <section className="rounded-xl border border-border bg-card px-4 py-3.5 flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        {statement.check.ok
          ? statement.mapped
            ? <span className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"><IconCircleCheck className="size-4 self-center" />{statement.lines.length} işlem okundu · sütunlar elle eşlendi, toplam kontrolü yapılamaz</span>
            : statement.provisional
            ? <span className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"><IconCircleCheck className="size-4 self-center" />{statement.lines.length} işlem okundu · ekstre henüz kesilmedi, toplam kontrolü yapılamaz</span>
            : <span className="flex items-center gap-1.5 text-sm font-semibold text-green-600"><IconCircleCheck className="size-4 self-center" />{statement.type === 'checking' ? 'Döküm eksiksiz okundu, bakiyeler birebir tuttu' : 'Ekstre bankayla birebir tuttu'}</span>
          : <span className="flex items-center gap-1.5 text-sm font-semibold text-destructive"><IconAlertTriangle className="size-4 self-center" />Ekstre okunamadı</span>}
        {s && <span className="text-lg font-semibold tabular-nums">{formatCurrency(s.debt)}</span>}
        {accountInfo && <span className="text-lg font-semibold tabular-nums">{formatCurrency(accountInfo.closingBalance)}</span>}
      </div>
      {accountInfo && (
        <div className="text-xs text-muted-foreground tabular-nums">
          Dönem başı bakiye {formatCurrency(accountInfo.openingBalance)} · {statement.lines.length} hareket · dönem sonu bakiye {formatCurrency(accountInfo.closingBalance)}
        </div>
      )}
      {s && (
        <div className="text-xs text-muted-foreground tabular-nums">
          Önceki dönem {formatCurrency(s.previous)} + harcamalar {formatCurrency(s.spending)} + faiz ve ücret {formatCurrency(s.fees)} − ödemeler {formatCurrency(s.payments)}
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs">
        {balance && (
          <span className="text-muted-foreground tabular-nums" title="Sistemdeki rakam kesim tarihi / dönem sonu itibarıyla; ileri tarihli taksitler dahil değil.">
            {balance.kind === 'card' ? 'Sistemde kesim tarihindeki borç' : 'Sistemde dönem sonu bakiyesi'} {formatCurrency(balance.before)}{balance.after !== balance.before && <> → onaydan sonra {formatCurrency(balance.after)}</>} · bankayla fark{' '}
            <b className={cn('font-semibold', balance.diff === 0 ? 'text-green-600' : 'text-amber-700 dark:text-amber-400')}>{formatCurrency(balance.diff)}</b>
            {balance.openingFuture > 0 && <> · açılış borcundaki gelecek taksitler ({formatCurrency(balance.openingFuture)}) hariç</>}
          </span>
        )}
        {plan && (
          <span className="text-muted-foreground tabular-nums" title={plan.openingDate ? `Hesabın açılışı ${formatDate(plan.openingDate)}; bundan önceki alımların taksitleri açılış bakiyesinde sayılır.` : undefined}>
            {plan.matchedLines}/{plan.totalLines} satır sistemdeki kayıtlarla eşleşti
          </span>
        )}
      </div>
      {calChanges.length > 0 && (
        <div className="mt-1.5 border-t border-border/60 pt-2.5 flex flex-col gap-1.5">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer w-fit">
            <input type="checkbox" checked={applyCalendar} onChange={e => onApplyCalendar(e.target.checked)} className="accent-primary" />
            Kartın ekstre tarihleri ekstreye göre güncellensin
          </label>
          <ul className={cn('flex flex-col gap-0.5 text-xs tabular-nums pl-6', !applyCalendar && 'opacity-50')}>
            {calChanges.map(c => (
              <li key={c.label} className="text-muted-foreground">
                {c.label}: {c.from !== null && <><span className="line-through decoration-muted-foreground/50">{calValue(c.from)}</span> → </>}
                <span className="text-foreground font-medium">{c.to === null ? 'temizlenir' : calValue(c.to)}</span>
              </li>
            ))}
          </ul>
          <span className="text-xs text-muted-foreground pl-6">
            Kayıtlarla birlikte yazılır ve birlikte geri alınır. <Link href="/payments" className="underline">Ödeme Takibi</Link>
          </span>
        </div>
      )}
    </section>
  )
}
