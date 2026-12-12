'use client'

import { AlertTriangle, FileText, ShieldCheck, ShieldQuestion } from 'lucide-react'
import { formatCurrency, formatSigned } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { STALE_DAYS, type ReconcileState } from '@/lib/utils/account-reconcile'
import type { CurrencyCode } from '@/types'

/* ── Mutabakat göstergeleri ──────────────────────────────────────────────────
   `ReconcileLine`  — hesap kartlarındaki tek satır (12 px, büyük harfsiz).
   `ReconcilePanel` — hesap detayındaki blok: son mutabakat, ekstre kapsaması,
                      son işlem, tazelik uyarısı ve mutabakat defteri.
   İkisi de aynı `ReconcileState`'i okur (lib/hooks/useReconcileState.ts).
──────────────────────────────────────────────────────────────────────────── */

const TONE = {
  ok:    'text-muted-foreground',
  stale: 'text-amber-600 dark:text-amber-500',
  none:  'text-muted-foreground/60',
} as const

function Icon({ status }: { status: ReconcileState['status'] }) {
  if (status === 'stale') return <AlertTriangle className="size-3.5 shrink-0" />
  if (status === 'none')  return <ShieldQuestion className="size-3.5 shrink-0" />
  return <ShieldCheck className="size-3.5 shrink-0" />
}

/** Kaç gün önce doğrulandı — "bugün" / "3 gün" / "47 gün". */
function agoLabel(days: number): string {
  if (days <= 0) return 'bugün'
  return `${days} gün`
}

export function ReconcileLine({ state, className = '' }: { state: ReconcileState | null; className?: string }) {
  if (!state) return null
  const { status, verifiedThrough, staleDays } = state

  const text = verifiedThrough === null
    ? 'Mutabakat yok'
    : `Mutabakat ${formatDate(verifiedThrough, 'd MMM')} · ${agoLabel(staleDays ?? 0)}`

  return (
    <span
      data-testid="reconcile-line"
      title={verifiedThrough === null
        ? 'Bu hesapta hiç mutabakat yok ve onaylanmış ekstre yüklenmemiş.'
        : `Bu tarihe kadar doğrulandı. Sonradan çıkan fark bu tarihten sonraki kayıtlardan gelir.`}
      className={`inline-flex items-center gap-1.5 text-xs font-medium ${TONE[status]} ${className}`}
    >
      <Icon status={status} />
      <span className="truncate">{text}</span>
    </span>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-xs font-medium text-muted-foreground shrink-0">{label}</span>
      <span className="text-sm text-right text-foreground min-w-0">{children}</span>
    </div>
  )
}

export function ReconcilePanel({
  state, currency, stamps, onReconcile,
}: {
  state: ReconcileState | null
  currency: CurrencyCode
  /** Mutabakat defteri — kartın İÇİNDE gösterilir */
  stamps?: readonly ReconcileStampLike[]
  onReconcile: () => void
}) {
  if (!state) return null
  const { stamp, coverage, lastEntry, verifiedThrough, staleDays, status } = state
  return (
    /* Hesap içgörü sütununun widget'ı: geniş ekranda sağda, dar ekranda
       işlem listesinin altında. Kart biçimi AccountInsights kartlarıyla aynı. */
    <section
      data-testid="reconcile-panel"
      aria-labelledby="ins-recon"
      className="rounded-3xl border border-border/70 bg-card p-5"
    >
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <h2 id="ins-recon" className="text-base font-bold">Mutabakat</h2>
        <ReconcileLine state={state} />
      </div>

      {/* Uyarı — bilgiyi işe yarar hale getirir */}
      {status === 'stale' && (
        <p className="text-xs font-medium text-amber-600 dark:text-amber-500 mb-2">
          {staleDays} gündür mutabakat yok (eşik {STALE_DAYS} gün). Bankadaki bakiyeyi karşılaştırmanın zamanı.
        </p>
      )}
      {status === 'none' && (
        <p className="text-xs font-medium text-muted-foreground mb-2">
          Hiç mutabakat yok. Bir kez yaparsan sonraki farkların nereden çıktığı tespit edilebilir hale gelir.
        </p>
      )}

      <div className="divide-y divide-border">
        <Row label="Son mutabakat">
          {stamp ? (
            <span className="tabular-nums">
              {formatDate(stamp.through)} · {stamp.balance < 0 ? '−' : ''}{formatCurrency(Math.abs(stamp.balance), currency)}
              {stamp.diff !== 0 && (
                <span className="text-muted-foreground"> · fark {formatSigned(stamp.diff, currency)}</span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">henüz yapılmadı</span>
          )}
        </Row>

        <Row label="Ekstre kapsaması">
          {coverage ? (
            <span>
              {formatDate(coverage.through)}&apos;a kadar
              {coverage.provisional && <span className="text-muted-foreground"> · dönem içi liste</span>}
            </span>
          ) : (
            <span className="text-muted-foreground">onaylanmış ekstre yok</span>
          )}
        </Row>

        <Row label="Son işlem">
          {lastEntry
            ? formatDate(lastEntry)
            : <span className="text-muted-foreground">kayıt yok</span>}
        </Row>
      </div>

      {verifiedThrough && (
        <p className="text-xs text-muted-foreground mt-2 flex items-start gap-1.5">
          <FileText className="size-3.5 shrink-0 mt-px" />
          <span>
            {formatDate(verifiedThrough)} tarihine kadar doğrulanmış. Bir uyuşmazlık çıkarsa
            kaynağı bu tarihten sonraki kayıtlardadır.
          </span>
        </p>
      )}

      <ReconcileLog stamps={stamps} currency={currency} limit={3} />

      <button
        type="button"
        onClick={onReconcile}
        className="mt-3 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary transition-colors"
      >
        Mutabakat Yap
      </button>
    </section>
  )
}

type ReconcileStampLike = { at: string; through: string; balance: number; diff: number }

/** Mutabakat defteri — son damgalar, en yenisi üstte. */
export function ReconcileLog({
  stamps, currency, limit = 6,
}: {
  stamps: readonly ReconcileStampLike[] | undefined
  currency: CurrencyCode
  limit?: number
}) {
  if (!stamps || stamps.length === 0) return null
  return (
    <div data-testid="reconcile-log" className="mt-3 pt-3 border-t border-border">
      <div className="text-xs font-medium text-muted-foreground mb-1.5">Mutabakat geçmişi</div>
      <div className="divide-y divide-border">
        {stamps.slice(0, limit).map(s => (
          <div key={`${s.through}-${s.at}`} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
            <span className="text-foreground">{formatDate(s.through)}</span>
            <span className="tabular-nums text-right">
              {s.balance < 0 ? '−' : ''}{formatCurrency(Math.abs(s.balance), currency)}
              <span className={s.diff === 0 ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-500'}>
                {' · '}{s.diff === 0 ? 'fark yok' : formatSigned(s.diff, currency)}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
