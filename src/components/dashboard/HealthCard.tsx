'use client'

import Link from 'next/link'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/Badge'
import { formatCompact } from '@/lib/utils/currency'
import { useFinancialHealth } from '@/lib/hooks/useFinancialHealth'
import { HEALTH_MONTHS_BACK, MAX_SINGLE_ASSET_PCT, type HealthStatus } from '@/lib/utils/financial-health'

/* Ana sayfa → "Durum" kartı (Bütçe + Borç satırının üçüncü kartı).

   Üç gösterge, üç halka: özgürlük ayı, tasarruf oranı, en büyük tek varlık.
   Halka dili Bütçe kartıyla aynı (MobileBudgets'teki SVG halkanın aynısı,
   aynı renkler) — kullanıcı seçimi E, 12 Ara 2026.

   Hesabın tamamı lib/utils/financial-health.ts'de; burada yalnız gösterim var.
   Telefon karşılığı: HealthStrip (aynı hook, aynı sayılar). */

/** Bütçe halkalarıyla aynı renkler (MobileBudgets → RING). */
const RING: Record<HealthStatus, string> = {
  ok:   '#16a34a',
  warn: '#f59e0b',
  bad:  '#dc2626',
}

const R = 26
const LEN = 2 * Math.PI * R

function Ring({ fill, status, label }: { fill: number; status: HealthStatus; label: string }) {
  const clamped = Math.max(0, Math.min(1, fill))
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" className="shrink-0" aria-hidden>
      <circle cx="32" cy="32" r={R} fill="none" strokeWidth="7" className="stroke-secondary" />
      {clamped > 0 && (
        <circle
          cx="32" cy="32" r={R} fill="none" stroke={RING[status]} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${LEN * clamped} ${LEN}`} transform="rotate(-90 32 32)"
        />
      )}
      <text x="32" y="37" textAnchor="middle" fontSize="13" fontWeight="700" className="fill-foreground">
        {label}
      </text>
    </svg>
  )
}

function Row({
  href, fill, status, ringLabel, title, detail, ariaLabel,
}: {
  href: string
  fill: number
  status: HealthStatus
  ringLabel: string
  title: React.ReactNode
  detail: React.ReactNode
  ariaLabel: string
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      className="flex items-center gap-4 rounded-lg px-2 -mx-2 py-1 hover:bg-muted/50 transition-colors"
    >
      <Ring fill={fill} status={status} label={ringLabel} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </Link>
  )
}

/** Veri gelene kadar kartın boyu aynı kalsın: üç satırlık nefes alan iskelet. */
function Skeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      {[0, 1, 2].map(i => (
        <div key={i} className="flex items-center gap-4">
          <div className="size-16 rounded-full skel-breathe bg-foreground/[0.08] shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-2/3 rounded skel-breathe bg-foreground/[0.08]" />
            <div className="h-3 w-5/6 rounded skel-breathe bg-foreground/[0.08]" />
          </div>
        </div>
      ))}
    </div>
  )
}

const pct1 = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 })

/** Halkanın içine sığan yüzde: 64 px halkada en çok 5 karakter yer var
 *  ("−%120,5" taşıyordu) — ondalık atılır, üç haneyi aşan oran kırpılır. */
function ringPct(n: number): string {
  const sign = n < 0 ? '−' : ''
  const abs = Math.round(Math.abs(n))
  return abs > 999 ? `${sign}%999+` : `${sign}%${abs}`
}

export function HealthCard() {
  const { health, ready } = useFinancialHealth()
  const { runway, savings, concentration } = health

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            Durum
            {ready && health.warnings > 0 && (
              <Badge variant="danger">{health.warnings} uyarı</Badge>
            )}
          </CardTitle>
          <Link href="/reports/monthly" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            Rapor →
          </Link>
        </div>
        <CardDescription>Son {HEALTH_MONTHS_BACK} ayın ortalamasıyla</CardDescription>
      </CardHeader>
      <CardContent>
        {!ready ? <Skeleton /> : (
          <div className="space-y-4">

            {/* 1 — özgürlük ayı: nakit kaç ay yeter */}
            <Row
              href="/accounts"
              fill={runway.months === null ? 0 : runway.months / runway.target}
              status={runway.status}
              ringLabel={runway.months === null ? '—' : pct1(runway.months)}
              ariaLabel={`Özgürlük ayı ${runway.months === null ? 'hesaplanamadı' : pct1(runway.months)}, hedef ${runway.target} ay`}
              title={
                runway.months === null
                  ? <>Özgürlük ayı <span className="text-muted-foreground font-normal">hesaplanamadı</span></>
                  : <>Özgürlük <span className="font-normal">{pct1(runway.months)} ay</span> <span className="text-muted-foreground font-normal">/ hedef {runway.target}</span></>
              }
              detail={
                runway.months === null
                  ? 'Gider kaydı yok'
                  : runway.shortfall > 0
                    ? <>{formatCompact(runway.cash)} nakit · hedefe {formatCompact(runway.shortfall)} eksik</>
                    : <>{formatCompact(runway.cash)} nakit · aylık {formatCompact(runway.burn)} gider</>
              }
            />

            {/* 2 — tasarruf oranı: her ay biriken mi, eriyen mi */}
            <Row
              href="/reports/monthly"
              fill={savings.rate === null ? 0 : savings.rate < 0 ? 1 : savings.rate / 20}
              status={savings.status}
              ringLabel={savings.rate === null ? '—' : ringPct(savings.rate)}
              ariaLabel={`Tasarruf oranı ${savings.rate === null ? 'hesaplanamadı' : `yüzde ${pct1(savings.rate)}`}`}
              title={
                savings.net < 0
                  ? <>Aylık açık <span className="font-normal text-destructive">−{formatCompact(-savings.net)}</span></>
                  : <>Aylık fazla <span className="font-normal">{formatCompact(savings.net)}</span></>
              }
              detail={
                savings.monthsToZero !== null
                  ? <>Bu hızla nakit <span className="text-destructive">{pct1(savings.monthsToZero)} ay</span> sonra biter</>
                  : <>{formatCompact(savings.income)} gelir · {formatCompact(savings.expense)} gider</>
              }
            />

            {/* 3 — yoğunlaşma: tek varlıkta biriken pay */}
            <Row
              href="/investments"
              fill={concentration.pct === null ? 0 : concentration.pct / 100}
              status={concentration.status}
              ringLabel={concentration.pct === null ? '—' : ringPct(concentration.pct)}
              ariaLabel={`En büyük tek varlık ${concentration.label ?? 'yok'}, payı yüzde ${concentration.pct === null ? 0 : pct1(concentration.pct)}, sınır yüzde ${MAX_SINGLE_ASSET_PCT}`}
              title={
                concentration.label === null
                  ? <>En büyük varlık <span className="text-muted-foreground font-normal">yatırım yok</span></>
                  : <>{concentration.label} <span className="font-normal">%{pct1(concentration.pct ?? 0)}</span> <span className="text-muted-foreground font-normal">/ sınır %{MAX_SINGLE_ASSET_PCT}</span></>
              }
              detail={
                concentration.label === null
                  ? 'Portföy eklendiğinde burada görünür'
                  : <>{formatCompact(concentration.value)} · tek varlık sınırı {formatCompact(concentration.limit)}</>
              }
            />

          </div>
        )}
      </CardContent>
    </Card>
  )
}
