'use client'

import { useMemo, useState } from 'react'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { AlertTriangle, FileText, ShieldCheck, ShieldQuestion, Trash2 } from 'lucide-react'
import { deleteReconcileStamp } from '@/lib/reconcile-actions'
import { formatCurrency, formatSigned } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { STALE_DAYS, stampCorrection, type ReconcileState } from '@/lib/utils/account-reconcile'
import { useTransactionStore } from '@/store/transactions.store'
import type { Account, ReconcileStamp } from '@/types'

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
  state, account, onReconcile, onReview,
}: {
  state: ReconcileState | null
  /** Defteri göstermek ve bir damgayı silmek için gerekir */
  account: Pick<Account, 'id' | 'currency' | 'reconciliations'>
  onReconcile: () => void
  /** "Mutabakattan bu yana" raporunu açar */
  onReview?: () => void
}) {
  const currency = account.currency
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

      <ReconcileLog account={account} limit={3} />

      <div className="mt-3 flex flex-col gap-2">
        {/* Rapor yalnız doğrulanmış bir tarih varken anlamlı */}
        {onReview && verifiedThrough && (
          <button
            type="button"
            onClick={onReview}
            data-testid="reconcile-review-open"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary transition-colors"
          >
            Mutabakattan bu yana
          </button>
        )}
        <button
          type="button"
          onClick={onReconcile}
          className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary transition-colors"
        >
          Mutabakat Yap
        </button>
      </div>
    </section>
  )
}

/** Mutabakat defteri — son damgalar, en yenisi üstte. Her satır silinebilir:
 *  yanlış tarihe ya da yanlış bakiyeye atılmış bir damga, sonraki her fark
 *  analizini yanlış günden başlatır. */
export function ReconcileLog({
  account, limit = 6,
}: {
  account: Pick<Account, 'id' | 'currency' | 'reconciliations'>
  limit?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const stamps = account.reconciliations
  if (!stamps || stamps.length === 0) return null

  const shown = expanded ? stamps : stamps.slice(0, limit)
  const hidden = stamps.length - shown.length

  return (
    <div data-testid="reconcile-log" className="mt-3 pt-3 border-t border-border">
      <div className="text-xs font-medium text-muted-foreground mb-1.5">Mutabakat geçmişi</div>
      <div className="divide-y divide-border">
        {shown.map(s => (
          <div key={`${s.through}-${s.at}`} className="flex items-baseline justify-between gap-2 py-1.5 text-sm">
            <span className="text-foreground">{formatDate(s.through)}</span>
            <span className="flex items-baseline gap-2 min-w-0">
              <span className="tabular-nums text-right">
                {s.balance < 0 ? '−' : ''}{formatCurrency(Math.abs(s.balance), account.currency)}
                <span className={s.diff === 0 ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-500'}>
                  {' · '}{s.diff === 0 ? 'fark yok' : formatSigned(s.diff, account.currency)}
                </span>
              </span>
              <StampDeleteButton account={account} stamp={s} />
            </span>
          </div>
        ))}
      </div>
      {(hidden > 0 || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          className="mt-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          {expanded ? 'daha az göster' : `tümünü göster (${stamps.length})`}
        </button>
      )}
    </div>
  )
}

/** Tek damganın silme düğmesi ve onay penceresi.
 *
 *  Fark varken Bakiye Eşitle bir düzeltme ("hayalet") işlemi yazmıştı; o satır
 *  bakiyeyi oynatır. Pencere ikisini ayrı ayrı anlatır ve düzeltmenin de
 *  silinmesini varsayılan yapar: yanlış bir mutabakatın yazdığı düzeltme de
 *  yanlıştır, defterde bırakılırsa bakiye sebebi belirsiz biçimde kaymış
 *  kalır. Tek "geri al" ikisini birlikte geri getirir. */
function StampDeleteButton({
  account, stamp,
}: {
  account: Pick<Account, 'id' | 'currency' | 'reconciliations'>
  stamp: ReconcileStamp
}) {
  const transactions = useTransactionStore(s => s.transactions)
  const correction = useMemo(
    () => stampCorrection(transactions, account.id, stamp),
    [transactions, account.id, stamp],
  )
  const [alsoCorrection, setAlsoCorrection] = useState(true)
  const [busy, setBusy] = useState(false)

  async function handleDelete() {
    if (busy) return
    setBusy(true)
    try {
      await deleteReconcileStamp(account, stamp, alsoCorrection ? correction : null)
    } catch (err) {
      console.error('[reconcile:delete]', err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog.Root onOpenChange={o => o && setAlsoCorrection(true)}>
      <AlertDialog.Trigger asChild>
        <button
          type="button"
          title="Mutabakat kaydını sil"
          aria-label={`${formatDate(stamp.through)} mutabakat kaydını sil`}
          data-testid="reconcile-stamp-delete"
          className="size-6 shrink-0 flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
        >
          <Trash2 className="size-3.5" />
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <AlertDialog.Content
          data-testid="reconcile-stamp-delete-dialog"
          className={[
            'fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2',
            'w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-6 shadow-xl',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          ].join(' ')}
        >
          <AlertDialog.Title className="text-base font-semibold text-foreground mb-1">
            Mutabakat kaydını sil
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground mb-4">
            <span className="font-medium text-foreground">{formatDate(stamp.through)}</span> tarihli
            mutabakat defterden kaldırılacak. &ldquo;Buraya kadar doğrulanmış&rdquo; noktası bir
            önceki mutabakata ya da ekstre kapsamasına geri döner.
          </AlertDialog.Description>

          {correction ? (
            <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 mb-4 cursor-pointer">
              <input
                type="checkbox"
                checked={alsoCorrection}
                onChange={e => setAlsoCorrection(e.target.checked)}
                className="mt-1 size-4 shrink-0 accent-primary cursor-pointer"
              />
              <span className="text-sm text-foreground">
                Bu mutabakatın yazdığı{' '}
                <span className="font-medium">{formatSigned(stamp.diff, account.currency)}</span>{' '}
                düzeltme işlemini de sil
                <span className="block text-xs text-muted-foreground mt-0.5">
                  Hesap bakiyesi o tutar kadar geri döner. İşaretlemezsen bakiye aynı kalır,
                  yalnız kayıt silinir.
                </span>
              </span>
            </label>
          ) : stamp.diff === 0 ? (
            <p className="text-xs text-muted-foreground mb-4">
              Bu mutabakatta fark yoktu; silmek bakiyeyi değiştirmez.
            </p>
          ) : (
            /* Fark vardı ama düzeltme satırı bulunamadı: elle silinmiş ya da
               tarihi/tutarı değiştirilmiş olabilir. Bakiyeye dokunulmaz. */
            <p className="text-xs text-muted-foreground mb-4">
              O gün {formatSigned(stamp.diff, account.currency)} fark bulunmuştu, ama yazdığı
              düzeltme işlemi artık yok. Bakiye değişmeden yalnız kayıt silinir.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <button className="px-4 py-2 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-accent transition-colors">
                İptal
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                onClick={() => void handleDelete()}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-destructive text-white hover:bg-destructive/90 transition-colors"
              >
                Sil
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
