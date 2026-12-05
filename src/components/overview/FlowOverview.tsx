'use client'

import { useMemo, type ReactNode } from 'react'
import { format, parseISO, subMonths } from 'date-fns'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { baseAmount } from '@/lib/utils/fx'
import { sumByType } from '@/lib/utils/calculations'
import { toMajor, toMinor, subMoney } from '@/lib/utils/money'
import { cn } from '@/lib/utils'
import type { Transaction } from '@/types'

/* ── Detay sayfası özeti (etiket, kategori) ─────────────────────────────────
   Kullanıcı seçimi A3 + döküm (Ara 2026): solda başlık, tarih aralığı ve tek
   büyük rakam (toplam harcama; yalnız gelir varsa toplam gelir), altında 3×2
   döküm — Gelir, Gider, Net / İşlem, Ortalama harcama, En büyük harcama.
   Sağda son 12 ayın gri çubukları (bu ay koyu).

   `txs`: akış kuralından (isFlowTx) geçmiş, gerekirse kategori paylarına
   bölünmüş (expandByCategory) satırlar. Bölünmüş bir işlemin iki payı aynı
   kümeye düşebilir; sayılar bu yüzden işlem kimliğine göre tekilleştirilir,
   tutarlar ise paylardan toplanır. */
export function FlowOverview({ heading, txs, testId }: {
  /** Sol üst: ad, ikon, düzenle düğmesi ya da düzenleme kutusu */
  heading: ReactNode
  txs: Transaction[]
  testId?: string
}) {
  const { income: totalIncome, expense: totalExpense } = sumByType(txs)
  const net = subMoney(totalIncome, totalExpense)

  const counts = useMemo(() => {
    const ids = (type: Transaction['type']) => new Set(txs.filter(t => t.type === type).map(t => t.id)).size
    return { income: ids('income'), expense: ids('expense'), all: new Set(txs.map(t => t.id)).size }
  }, [txs])

  const span = useMemo(() => {
    if (txs.length === 0) return null
    const ds = txs.map(t => t.date.slice(0, 10)).sort()
    return { first: ds[0], last: ds.at(-1)! }
  }, [txs])

  const biggest = useMemo(() => {
    let best: { desc: string; minor: number } | null = null
    for (const t of txs) {
      if (t.type !== 'expense') continue
      const m = Math.abs(toMinor(baseAmount(t)))
      if (!best || m > best.minor) best = { desc: t.description, minor: m }
    }
    return best
  }, [txs])
  const avgExpense = counts.expense > 0 ? toMajor(Math.round(toMinor(totalExpense) / counts.expense)) : 0

  // Büyük rakam: asıl soru "buna ne kadar harcadım?". Yalnız gelir taşıyan
  // etiket/kategoride (ör. "Maaş") büyük rakam ve çubuklar gelir olur.
  const incomeOnly = totalExpense === 0 && totalIncome > 0
  const barType: Transaction['type'] = incomeOnly ? 'income' : 'expense'

  // Son 12 ay (bu ay dahil), ₺ — kuruş üzerinden
  const months = useMemo(() => {
    const now = today()
    const keys = Array.from({ length: 12 }, (_, i) => format(subMonths(parseISO(`${now.slice(0, 7)}-01`), 11 - i), 'yyyy-MM'))
    const minor = new Map(keys.map(k => [k, 0]))
    for (const t of txs) {
      if (t.type !== barType) continue
      const k = t.date.slice(0, 7)
      if (minor.has(k)) minor.set(k, minor.get(k)! + toMinor(baseAmount(t)))
    }
    return keys.map(k => ({ month: k, value: Math.max(0, toMajor(minor.get(k)!)) }))
  }, [txs, barType])
  const maxMonth = Math.max(0, ...months.map(m => m.value))

  return (
    <div className="grid gap-6 px-6 pt-5 pb-6 border-b border-border flex-shrink-0 lg:grid-cols-2 lg:gap-10 lg:items-end">
      <div className="min-w-0" data-testid={testId}>
        {heading}

        {span && (
          <div className="mt-1 text-xs text-muted-foreground tabular-nums">
            {formatDate(span.first, 'd MMM yyyy')} – {formatDate(span.last, 'd MMM yyyy')}
          </div>
        )}

        <div className="mt-4 text-xs font-medium text-muted-foreground">{incomeOnly ? 'Toplam gelir' : 'Toplam harcama'}</div>
        <div className="mt-1 text-4xl lg:text-5xl font-bold tabular-nums leading-none text-foreground">
          {formatCurrency(incomeOnly ? totalIncome : totalExpense)}
        </div>

        {/* Döküm: gelir, gider, net yan yana; altında sayı ve ortalamalar */}
        <dl className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 border-t border-border pt-4">
          <Fact label="Gelir" value={`+${formatCurrency(totalIncome)}`} sub={`${counts.income} işlem`}
            cls={totalIncome > 0 ? 'text-green-600' : undefined} />
          <Fact label="Gider" value={`−${formatCurrency(totalExpense)}`} sub={`${counts.expense} işlem`} />
          <Fact label="Net" value={`${net >= 0 ? '+' : '−'}${formatCurrency(Math.abs(net))}`} sub="gelir − gider"
            cls={net > 0 ? 'text-green-600' : undefined} />
          <Fact label="İşlem" value={String(counts.all)} sub={`${counts.income} gelir · ${counts.expense} gider`} />
          <Fact label="Ortalama harcama" value={counts.expense > 0 ? formatCurrency(avgExpense) : '—'} sub="işlem başına" />
          <Fact label="En büyük harcama" value={biggest ? formatCurrency(toMajor(biggest.minor)) : '—'} sub={biggest?.desc ?? ''} />
        </dl>
      </div>

      <div className="min-w-0">
        <div className="mb-2 text-xs font-medium text-muted-foreground">{incomeOnly ? 'Aylık gelir' : 'Aylık gider'}</div>
        <div className="flex h-24 items-end gap-1.5" aria-label={incomeOnly ? 'Son 12 ay gelir grafiği' : 'Son 12 ay gider grafiği'}>
          {months.map((m, i) => (
            <div key={m.month} className="flex flex-1 h-full items-end"
              title={`${formatDate(`${m.month}-01`, 'MMMM yyyy')}: ${formatCurrency(m.value)}`}>
              <div
                className={cn('w-full rounded-t-[3px]', i === months.length - 1 ? 'bg-foreground/70' : 'bg-muted-foreground/25')}
                style={{ height: `${maxMonth > 0 && m.value > 0 ? Math.max(4, (m.value / maxMonth) * 100) : 2}%` }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1.5">
          {months.map(m => (
            <span key={m.month} className="flex-1 text-center text-xs text-muted-foreground/70 capitalize">
              {formatDate(`${m.month}-01`, 'MMM').slice(0, 1)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function Fact({ label, value, sub, cls }: { label: string; value: string; sub: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 text-base font-semibold tabular-nums truncate', cls ?? 'text-foreground')}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground truncate">{sub}</dd>}
    </div>
  )
}
