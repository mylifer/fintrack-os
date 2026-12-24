'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { Card } from '@/components/ui/card'
import { useSettingsStore, useTransactionStore } from '@/store'
import { useSettledRecurring } from '@/store/recurring-settled'
import { useToday } from '@/lib/hooks/useToday'
import { isRealizedInvestmentPnlTx } from '@/lib/utils/calculations'
import { formatWhole } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { INCOME_PACE_MIN_DAY, incomePace, type IncomePace } from '@/lib/utils/income-pace'
import { collapseInstallments } from '@/lib/utils/installments'

/* "Bu ay gelirime göre hızlı mı harcıyorum?" (kullanıcı seçimi B, 24 Ara 2026).
   Ana Sayfa düzenini bozduğu için Tahmin sayfasında durur. Süre, kapsam ve
   görünüm seçimlerinden bağımsızdır: hep içinde bulunulan ayı gösterir. */

const H = 210
const PAD = { left: 6, right: 8, top: 24, bottom: 24 }
const round100 = (n: number) => Math.round(n / 100) * 100

function Headline({ p }: { p: IncomePace }) {
  if (p.income <= 0) return <>Bu ay <span className="tabular-nums">{formatWhole(p.spent)}</span> harcadın</>
  if (p.spent > p.income) {
    return <>Gelirini <span className="text-destructive tabular-nums">{formatWhole(p.spent - p.income)} aştın</span></>
  }
  if (p.projected === null) return <>Bu ay gelirinden <span className="tabular-nums">{formatWhole(p.income - p.spent)}</span> kaldı</>
  const diff = round100(p.projected) - p.income
  if (Math.abs(diff) < 100) return <>Bu hızla gelirin ucu ucuna yetiyor</>
  return diff > 0
    ? <>Bu hızla gelirini <span className="text-destructive tabular-nums">{formatWhole(diff)} aşarsın</span></>
    : <>Bu hızla gelirinden <span className="text-green-600 tabular-nums">{formatWhole(-diff)} artar</span></>
}

function advice(p: IncomePace): string | null {
  if (p.income <= 0) return 'Bu ay ve son 3 ayda gelir kaydı yok. Gelirini ekleyince kıyas burada görünür.'
  if (p.projected === null) return `Ay sonu tahmini ayın ${INCOME_PACE_MIN_DAY}'inde başlar; ilk günlerin hızı yanıltır.`
  const left = p.daysInMonth - p.day
  if (left === 0) return null
  if (p.dailyLimit !== null) return `Kalan ${left} günde günlük ${formatWhole(p.dailyLimit)} sınırını geçmezsen gelirinin içinde kalırsın.`
  return p.spent > p.income ? null : 'Bu ay daha ödenecekler kalan gelirini aşıyor.'
}

export function IncomePaceCard() {
  const transactions = useTransactionStore(s => s.transactions)
  const includeFundGain = useSettingsStore(s => s.includeFundGain)
  const { recurring, settled } = useSettledRecurring()
  const todayStr = useToday()

  const p = useMemo(() => {
    // Ana Sayfa'nın gelir/gider kartlarıyla aynı defter
    const collapsed = collapseInstallments(transactions)
    const settledIds = new Set([...settled.values()].flatMap(s => s.payments.map(x => x.id)))
    return incomePace({
      transactions: includeFundGain ? collapsed : collapsed.filter(t => !isRealizedInvestmentPnlTx(t)),
      recurring, settledIds, todayStr,
    })
  }, [transactions, includeFundGain, recurring, settled, todayStr])

  if (p.income <= 0 && p.spent <= 0) return null
  const month = formatDate(todayStr, 'MMMM')
  const note = advice(p)

  return (
    <Card className="gap-0 py-0" data-testid="income-pace">
      <div className="grid gap-x-9 gap-y-4 px-5 py-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-center">
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">{month} · gelir ve harcama</div>
          <h2 className="mt-1 text-lg font-semibold leading-snug"><Headline p={p} /></h2>
          <dl className="mt-4 grid grid-cols-3 gap-3 sm:gap-5">
            <Fact label="Harcadığın" value={formatWhole(p.spent)} sub={p.income > 0 ? `gelirin %${Math.round(p.spent / p.income * 100)}` : ''} />
            <Fact label="Geçen gün" value={`${p.day} / ${p.daysInMonth}`} sub={`ayın %${Math.round(p.day / p.daysInMonth * 100)}`} />
            {p.projected !== null
              ? <Fact label="Ay sonu" value={`≈ ${formatWhole(round100(p.projected))}`} sub={p.income > 0 ? `gelir ${formatWhole(p.income)}` : ''} />
              : p.income > 0 && <Fact label="Gelirin" value={formatWhole(p.income)} sub="" />}
          </dl>
          {note && <p className="mt-3.5 text-sm">{note}</p>}
          {p.incomeIsAverage && (
            <p className="mt-1.5 text-xs text-muted-foreground">Bu ayın geliri henüz tam görünmüyor; son 3 ayın ortalaması kullanıldı.</p>
          )}
        </div>
        <PaceChart p={p} month={month} />
      </div>
    </Card>
  )
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold tabular-nums whitespace-nowrap">{value}</dd>
      <dd className="text-xs text-muted-foreground tabular-nums">{sub}</dd>
    </div>
  )
}

function PaceChart({ p, month }: { p: IncomePace; month: string }) {
  const [w, setW] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const box = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el) return
    observer.current = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    observer.current.observe(el)
  }, [])

  const { day, daysInMonth: n, income, spent, projected } = p
  const max = Math.max(income, projected ?? 0, ...p.actual, 1) * 1.1
  const min = Math.min(0, ...p.actual)
  const x = (d: number) => PAD.left + (w - PAD.left - PAD.right) * d / n
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - min) / (max - min))
  const line = (vals: number[], from: number) => vals.map((v, i) => `${x(from + i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const over = projected !== null && income > 0 && projected > income
  const tone = income <= 0 ? 'var(--muted-foreground)' : over ? 'var(--cf-expense)' : 'var(--cf-income)'

  // Etiketler çizgilerle ve birbiriyle çakışmasın: tahmin etiketi gelir
  // çizgisinin öbür tarafına, bugün etiketi grafiğin boş yanına yazılır.
  const endY = projected === null ? 0 : over
    ? Math.min(y(projected), y(income)) - 9
    : y(projected) - 9 < y(income) + 14 && income > 0 ? y(projected) + 19 : y(projected) - 9
  const flip = day > n * 0.55
  // Solda yazılınca yükselen çizginin altındaki dolgu alanına iner, üstüne binmez
  const todayY = Math.min(y(spent) + (flip ? 56 : 19), H - PAD.bottom - 6)
  const showEnd = projected !== null && day < n
  // Ay sonuna yakın iki etiket üst üste binerse yalnız tahmin kalır; bugünkü tutar solda yazılıdır
  const showToday = !(showEnd && flip && Math.abs(endY - todayY) < 16)

  const at = (d: number) => (d <= day ? p.actual[d] : p.forecast[d - day])
  const last = p.forecast.length ? n : day

  return (
    <div
      ref={box}
      className="relative min-w-0 touch-pan-y"
      style={{ height: H }}
      onPointerMove={e => {
        const px = e.clientX - e.currentTarget.getBoundingClientRect().left
        setHover(Math.max(1, Math.min(last, Math.round((px - PAD.left) / (w - PAD.left - PAD.right) * n))))
      }}
      onPointerLeave={() => setHover(null)}
      onPointerCancel={() => setHover(null)}
    >
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label={`${month}: günbegün harcama ve gelir`} className="block text-xs font-semibold tabular-nums">
          <line x1={PAD.left} x2={w - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--border)" />
          <polygon points={`${line(p.actual, 0)} ${x(day)},${y(0)} ${x(0)},${y(0)}`} fill="var(--foreground)" opacity={0.07} />
          {income > 0 && (
            <line x1={PAD.left} x2={w - PAD.right} y1={y(income)} y2={y(income)} stroke="var(--cf-income)" strokeWidth={1.5} />
          )}
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(0)} stroke="var(--muted-foreground)" strokeDasharray="2 3" />
          )}
          <polyline points={line(p.actual, 0)} fill="none" stroke="var(--foreground)" strokeWidth={2.5} strokeLinejoin="round" />
          {showEnd && (
            <>
              <polyline points={line(p.forecast, day)} fill="none" stroke={tone} strokeWidth={2.5} strokeDasharray="3 6" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={x(n)} cy={y(projected)} r={5} fill={tone} />
            </>
          )}
          <circle cx={x(day)} cy={y(spent)} r={5} fill="var(--foreground)" />
          <g stroke="var(--card)" strokeWidth={4} strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
            {income > 0 && <text x={PAD.left} y={y(income) - 7} fill="var(--cf-income)">Gelirin {formatWhole(income)}</text>}
            {showEnd && hover === null && <text x={w - PAD.right - 10} y={endY} textAnchor="end" fill={tone}>≈ {formatWhole(round100(projected))}</text>}
            {showToday && (
              <text x={x(day) + (flip ? -9 : 9)} y={todayY} textAnchor={flip ? 'end' : 'start'} fill="var(--foreground)">Bugün {formatWhole(spent)}</text>
            )}
          </g>
          <g fill="var(--muted-foreground)" className="font-medium">
            <text x={PAD.left} y={H - 6}>1</text>
            {day > 2 && day < n - 6 && <text x={x(day)} y={H - 6} textAnchor="middle">{day}</text>}
            <text x={w - PAD.right} y={H - 6} textAnchor="end">{n} {month}</text>
          </g>
        </svg>
      )}
      {hover !== null && w > 0 && (
        // Kutu grafiğin içinde kalır: kenarlarda yatayda, tepede dikeyde sıkıştırılır
        <div
          className="pointer-events-none absolute rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shadow-md"
          data-testid="income-pace-tip"
          style={{
            left: x(hover), top: Math.max(0, y(at(hover)) - 42),
            transform: `translateX(-${Math.round(hover / n * 100)}%)`,
          }}
        >
          {hover} {month} · {hover > day ? `≈ ${formatWhole(round100(at(hover)))}` : formatWhole(at(hover))}
        </div>
      )}
    </div>
  )
}
