'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ChevronDown, ShieldCheck, ShieldQuestion } from 'lucide-react'
import { useUIStore } from '@/store'
import { useReconcileStates } from '@/lib/hooks/useReconcileState'
import { STALE_DAYS, type ReconcileState } from '@/lib/utils/account-reconcile'
import { formatDate } from '@/lib/utils/date'
import type { Account } from '@/types'

/* ── Mutabakat genel görünümü ────────────────────────────────────────────────

   Mutabakat durumu her hesabın kendi sayfasındaydı; 18 hesapta hangisinin
   eskidiğini görmek için 18 sayfa gezmek gerekiyordu (kullanıcı talebi,
   13 Ara 2026). Burası tek bakışta onu söyler.

   Her şey yolundaysa TEK satır kalır: bu bir uyarı şeridi değil, durum
   özetidir. Kullanıcı 11 Ara 2026'da kendiliğinden çıkan fark uyarılarını
   kaldırtmıştı; bu kutu sayfanın başında sessizce durur, bağırmaz.
──────────────────────────────────────────────────────────────────────────── */

type Row = { account: Account; state: ReconcileState }

/** Kötüden iyiye: hiç yok → en eski → en yeni. */
function worstFirst(a: Row, b: Row): number {
  const rank = (s: ReconcileState) => (s.status === 'none' ? 2 : s.status === 'stale' ? 1 : 0)
  const d = rank(b.state) - rank(a.state)
  if (d !== 0) return d
  return (b.state.staleDays ?? 0) - (a.state.staleDays ?? 0)
}

export function ReconcileOverview({ accounts }: { accounts: Account[] }) {
  const states    = useReconcileStates()
  const openModal = useUIStore(s => s.openModal)
  const [expanded, setExpanded] = useState(false)

  const rows = useMemo(() => {
    const list: Row[] = []
    for (const account of accounts) {
      const state = states.get(account.id)
      if (state) list.push({ account, state })
    }
    return list.sort(worstFirst)
  }, [accounts, states])

  if (rows.length === 0) return null

  const needsWork = rows.filter(r => r.state.status !== 'ok')
  const shown = expanded ? rows : needsWork
  const freshest = rows.filter(r => r.state.status === 'ok')
  const oldestOk = freshest.length ? Math.max(...freshest.map(r => r.state.staleDays ?? 0)) : null

  return (
    <section
      data-testid="reconcile-overview"
      aria-labelledby="recon-overview"
      className="rounded-2xl border border-border/70 bg-card px-4 py-3 mb-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {needsWork.length === 0
            ? <ShieldCheck className="size-4 shrink-0 text-green-600" />
            : <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-500" />}
          <h2 id="recon-overview" className="text-sm font-medium text-foreground truncate">
            {needsWork.length === 0
              ? `Tüm hesaplarda mutabakat güncel${oldestOk !== null ? ` (en eskisi ${oldestOk} gün)` : ''}`
              /* Kısa tutulur: telefonda başlık kırpılıyordu. Toplam hesap
                 sayısı zaten sağdaki "tümü (N)" düğmesinde yazıyor. */
              : `${needsWork.length} hesapta mutabakat bekliyor`}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          data-testid="reconcile-overview-toggle"
          className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          {expanded ? 'yalnız bekleyenler' : `tümü (${rows.length})`}
          <ChevronDown className={`size-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {shown.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-border divide-y divide-border">
          {shown.map(({ account, state }) => (
            <div key={account.id} className="flex items-center justify-between gap-3 py-1.5">
              <Link
                href={`/accounts/${account.id}`}
                className="text-sm text-foreground hover:underline truncate min-w-0"
              >
                {account.name}
              </Link>
              <div className="flex items-center gap-3 shrink-0">
                <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                  state.status === 'stale' ? 'text-amber-600 dark:text-amber-500'
                  : state.status === 'none' ? 'text-muted-foreground/70'
                  : 'text-muted-foreground'
                }`}>
                  {state.status === 'none'
                    ? <><ShieldQuestion className="size-3.5" />Mutabakat yok</>
                    : state.status === 'stale'
                      ? <><AlertTriangle className="size-3.5" />{state.staleDays} gün ({formatDate(state.verifiedThrough!, 'd MMM')})</>
                      : <><ShieldCheck className="size-3.5" />{formatDate(state.verifiedThrough!, 'd MMM')}</>}
                </span>
                <button
                  type="button"
                  onClick={() => openModal('reconcile-balance', { id: account.id })}
                  className="rounded-lg border border-input bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary transition-colors"
                >
                  Mutabakat
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {needsWork.length > 0 && !expanded && (
        <p className="mt-2 text-xs text-muted-foreground">
          {STALE_DAYS} günden eski mutabakatlar burada listelenir. Bir hesabı doğruladığında
          sonraki farkların hangi tarihten sonra çıktığı belli olur.
        </p>
      )}
    </section>
  )
}
