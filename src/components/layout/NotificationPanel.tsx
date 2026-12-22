'use client'

import { amountAt } from '@/lib/utils/recurring-amount'
import { useState } from 'react'
import Link from 'next/link'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore, useCategoryStore, useTransactionStore, useUIStore } from '@/store'
import type { AppNotification } from '@/store/notifications.store'
import { approveRecurring, skipRecurring } from '@/lib/utils/recurring-actions'
import { approvePaymentRow, quickApproveBlocker, setRowStatus } from '@/lib/payments/actions'
import { paymentDescription, type PaymentRow } from '@/lib/payments/schedule'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import type { ExpectedRefund } from '@/lib/utils/expected-refund'
import { saveExpectedRefund } from '@/lib/utils/expected-refund-actions'
import { resolveBudgetCategories } from '@/lib/utils/calculations'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import type { CurrencyCode, RecurringFrequency, Transaction, TransactionType } from '@/types'

/* Zile tıklayınca açılan bildirim paneli. İki bölüm:
     1. "Onay bekleyen" — tarihi gelmiş öğeler (aksiyonlu):
        • tekrarlayan: Onayla (paylaşılan approveRecurring — catch-up +
          deterministik id'ler) / Atla (skip),
        • gelecek işlem: Onayla (approvalStatus → 'approved') / Reddet
          (mevcut remove akışı — soft delete + Undo toast, kalıcı silme değil),
        • kart/borç ödemesi: Onayla (approvePaymentRow — bugünün tarihiyle,
          kalan tutar kadar, deterministik id'li transfer) / Atla (bu ay ödeme
          yok) / Düzenle (Ödeme Takibi). Tutar ya da ödeme hesabı eksikse
          Onayla yerine Ödeme Takibi'ne yönlendirir.
     2. "Yaklaşan" — 7 gün içindeki pending işlemler (erken onay opsiyonel) +
        nextDueDate'i yaklaşan tekrarlayanlar + ödemeler (salt bilgi).
     3. "Bütçe uyarıları" — bu ay uyarı eşiğini geçen/aşılan bütçeler (salt
        bilgi, detay sayfasına bağlantı).
   Onay/atlama sonrası liste reaktif düşer: tüm bölümler store'lardan
   türetilir (useNotifications), ekstra senkron gerekmez. */

const FREQ_LABEL: Record<RecurringFrequency, string> = {
  daily: 'Günlük', weekly: 'Haftalık', monthly: 'Aylık', yearly: 'Yıllık',
}

const TYPE_LABEL: Record<TransactionType, string> = {
  expense: 'Gider', income: 'Gelir', transfer: 'Transfer',
}

/** Geçersiz tarih (ör. içe aktarılmış "2026-04-31") paneli çökertmesin ve
 *  sessizce sonraki aya kaymasın: formatDate geçersizse ham metni gösterir. */
function fmtDay(iso: string): string {
  return formatDate(iso.slice(0, 10), 'd MMMM yyyy')
}

function AmountText({ type, amount, currency }: { type: TransactionType; amount: number; currency: CurrencyCode }) {
  return (
    <span className={[
      'font-semibold tabular-nums text-sm flex-shrink-0',
      type === 'income' ? 'text-green-600' : type === 'transfer' ? 'text-blue-500' : 'text-destructive',
    ].join(' ')}>
      {type === 'income' ? '+' : type === 'expense' ? '−' : '⇄'}
      {formatCurrency(Math.abs(amount), currency)}
    </span>
  )
}

function RowShell({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-3 px-4 py-3">{children}</div>
}

function RowActions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 mt-2">{children}</div>
}

const actionBtn = 'text-xs font-semibold px-2.5 h-7 rounded-lg transition-colors disabled:opacity-50'
const primaryBtn = `${actionBtn} bg-primary text-primary-foreground hover:bg-primary/90`
const ghostBtn   = `${actionBtn} border border-border text-muted-foreground hover:text-foreground hover:bg-accent`
const dangerBtn  = `${actionBtn} border border-border text-muted-foreground hover:text-destructive hover:bg-destructive/5`
const linkBtn    = `${ghostBtn} inline-flex items-center`

const paymentKey = (row: PaymentRow) => `pay:${row.target.key}:${row.month}`

export function NotificationPanel({
  notifications, onClose,
}: {
  notifications: AppNotification[]
  onClose: () => void
}) {
  const accounts   = useAccountStore(useShallow(s => s.accounts))
  const categories = useCategoryStore(s => s.categories)
  const updateTx   = useTransactionStore(s => s.update)
  const removeTx   = useTransactionStore(s => s.remove)
  const openModal  = useUIStore(s => s.openModal)

  // Aynı öğede çift tık / eşzamanlı aksiyon koruması
  const [busyKey, setBusyKey] = useState<string | null>(null)
  // Başarısız aksiyon sessizce yutulmasın (öğe listede kalır, neden görünmez)
  const [actionError, setActionError] = useState<string | null>(null)

  const due = notifications.filter(n => n.kind === 'recurring-due' || n.kind === 'future-tx-due' || n.kind === 'payment-due' || n.kind === 'deposit-matured' || n.kind === 'refund-late')
  const upcoming = notifications.filter(n => n.kind === 'recurring-upcoming' || n.kind === 'future-tx-upcoming' || n.kind === 'payment-upcoming' || n.kind === 'deposit-upcoming')
  const refundsWaiting = notifications.filter(n => n.kind === 'refund-waiting')
  const budgetAlerts = notifications
    .filter((n): n is Extract<AppNotification, { kind: 'budget-alert' }> => n.kind === 'budget-alert')
    .sort((a, b) => b.budget.percentUsed - a.budget.percentUsed)

  const accountName  = (id?: string | null) => (id ? accounts.find(a => a.id === id)?.name : undefined)
  const categoryOf   = (id?: string) => (id ? categories.find(c => c.id === id) : undefined)

  async function run(key: string, fn: () => Promise<void>) {
    if (busyKey) return
    setBusyKey(key)
    setActionError(null)
    try {
      await fn()
    } catch (err) {
      console.error('[notifications:action]', err)
      setActionError(err instanceof Error && err.message ? `İşlem tamamlanamadı: ${err.message}` : 'İşlem tamamlanamadı. Tekrar dene.')
    } finally {
      setBusyKey(null)
    }
  }

  // Geçmiş kaynağı: Onay (hem onayla hem reddet bu panelden gelir)
  const approveTx = (tx: Transaction) =>
    run(`tx:${tx.id}`, () => updateTx(tx.id, { approvalStatus: 'approved', approvedAt: new Date().toISOString() }, 'approval'))
  // Reddet = mevcut remove akışı: soft delete + Undo toast (geri alınabilir)
  const rejectTx = (tx: Transaction) => run(`tx:${tx.id}`, () => removeTx(tx.id, undefined, 'approval'))

  /** "Vadesiz Hesap → Garanti Bonus" — hesap seçilmemişse yalnız hedef. */
  const paymentRoute = (row: PaymentRow) => {
    const from = accountName(row.fromAccountId)
    return from ? `${from} → ${row.target.name}` : row.target.name
  }

  /** Beklenen iade satırı: geciken "Onay bekleyen"de, süresi dolmayan kendi bölümünde. */
  function renderRefund(r: ExpectedRefund) {
    const key = `rf:${r.tx.id}`
    const save = (expected: { since: string; amount: number } | null) =>
      run(key, () => saveExpectedRefund(r.tx, expected))
    return (
      <RowShell key={key}>
        <div className="flex-1 min-w-0" data-testid="notif-refund">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-foreground truncate">{r.tx.description}</span>
            {r.late && <Badge variant="amber">İade gelmedi</Badge>}
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {accountName(r.tx.accountId)} · {r.days === 0 ? 'bugünden beri' : `${r.days} gündür`} iade bekleniyor
          </div>
          <RowActions>
            <button className={r.late ? primaryBtn : ghostBtn} disabled={busyKey !== null} onClick={() => { onClose(); openModal('refund-transaction', { id: r.tx.id }) }}>
              İade geldi
            </button>
            {r.late && (
              <button className={ghostBtn} disabled={busyKey !== null} onClick={() => save({ since: today(), amount: r.remaining })} title="Süreyi bugünden yeniden başlatır">
                14 gün daha bekle
              </button>
            )}
            <button className={ghostBtn} disabled={busyKey !== null} onClick={() => save(null)}>Beklemeyi bırak</button>
          </RowActions>
        </div>
        <AmountText type="income" amount={r.remaining} currency={r.tx.currency} />
      </RowShell>
    )
  }

  function renderDue(n: AppNotification) {
    switch (n.kind) {
      case 'recurring-due':
        return (
          <RowShell key={`rd:${n.recurring.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {categoryOf(n.recurring.categoryId) && (
                  <CategoryIcon
                    icon={categoryOf(n.recurring.categoryId)!.icon}
                    color={categoryOf(n.recurring.categoryId)!.color}
                    size={14}
                  />
                )}
                <span className="text-sm font-semibold text-foreground truncate">{n.recurring.name}</span>
                <Badge variant={n.recurring.type === 'income' ? 'ok' : n.recurring.type === 'transfer' ? 'info' : 'danger'}>
                  {FREQ_LABEL[n.recurring.frequency]}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {[accountName(n.recurring.accountId), fmtDay(n.dueSince)].filter(Boolean).join(' · ')}
                {n.missedCount > 1 && ` · ${n.missedCount} dönem birikti`}
              </div>
              <RowActions>
                <button
                  className={primaryBtn}
                  disabled={busyKey !== null}
                  onClick={() => run(`rec:${n.recurring.id}`, () => approveRecurring(n.recurring))}
                >
                  {busyKey === `rec:${n.recurring.id}` ? 'Onaylanıyor…' : 'Onayla'}
                </button>
                <button
                  className={ghostBtn}
                  disabled={busyKey !== null}
                  onClick={() => run(`rec-skip:${n.recurring.id}`, () => skipRecurring(n.recurring.id))}
                  title="Bu dönemleri üretmeden atla"
                >
                  Atla
                </button>
              </RowActions>
            </div>
            <AmountText type={n.recurring.type} amount={amountAt(n.recurring, n.recurring.nextDueDate)} currency={n.recurring.currency} />
          </RowShell>
        )

      case 'future-tx-due':
        return (
          <RowShell key={`td:${n.tx.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {categoryOf(n.tx.categoryId) && (
                  <CategoryIcon
                    icon={categoryOf(n.tx.categoryId)!.icon}
                    color={categoryOf(n.tx.categoryId)!.color}
                    size={14}
                  />
                )}
                <span className="text-sm font-semibold text-foreground truncate">{n.tx.description}</span>
                <Badge variant="amber">{TYPE_LABEL[n.tx.type]}</Badge>
                {n.tx.isInstallment && (
                  <span className="text-xs text-orange-500/80 flex-shrink-0">
                    {n.tx.installIndex}/{n.tx.installTotal}
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {[accountName(n.tx.accountId), fmtDay(n.tx.date)].filter(Boolean).join(' · ')}
              </div>
              <RowActions>
                <button className={primaryBtn} disabled={busyKey !== null} onClick={() => approveTx(n.tx)}>
                  {busyKey === `tx:${n.tx.id}` ? 'Onaylanıyor…' : 'Onayla'}
                </button>
                <button
                  className={dangerBtn}
                  disabled={busyKey !== null}
                  onClick={() => rejectTx(n.tx)}
                  title="İşlemi sil (geri alınabilir)"
                >
                  Reddet
                </button>
              </RowActions>
            </div>
            <AmountText type={n.tx.type} amount={n.tx.amount} currency={n.tx.currency} />
          </RowShell>
        )

      case 'payment-due': {
        const { row } = n
        const key = paymentKey(row)
        const blocker = quickApproveBlocker(row)
        return (
          <RowShell key={key}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-foreground truncate">{paymentDescription(row.target)}</span>
                <Badge variant={row.timing === 'overdue' ? 'danger' : 'amber'}>
                  {row.timing === 'overdue' ? `${-row.daysLeft} gün gecikti` : 'Son gün bugün'}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {paymentRoute(row)} · son gün {fmtDay(row.dueDate)}
              </div>
              {row.state === 'partial' && (
                <div className="text-xs text-amber-600 mt-0.5">
                  {formatCurrency(row.paidAmount, row.target.currency)} ödendi; onaylarsan kalanı ödenir.
                </div>
              )}
              <RowActions>
                {blocker ? (
                  <>
                    <span className="text-xs text-amber-600">{blocker}</span>
                    <Link href="/payments" onClick={onClose} className={linkBtn}>Ödeme Takibi&apos;nde aç</Link>
                  </>
                ) : (
                  <>
                    <button
                      className={primaryBtn}
                      disabled={busyKey !== null}
                      onClick={() => run(key, () => approvePaymentRow(row))}
                      title="Bugünün tarihiyle transfer işlemi oluşturur ve ayı ödendi işaretler"
                    >
                      {busyKey === key ? 'Onaylanıyor…' : 'Onayla'}
                    </button>
                    <button
                      className={ghostBtn}
                      disabled={busyKey !== null}
                      onClick={() => run(`${key}:skip`, () => setRowStatus(row, 'skipped'))}
                      title="Bu ay ödeme yapılmayacak"
                    >
                      Atla
                    </button>
                    <Link href="/payments" onClick={onClose} className={linkBtn} title="Tutarı, tarihi ya da hesabı değiştir">
                      Düzenle
                    </Link>
                  </>
                )}
              </RowActions>
            </div>
            {row.amount !== null
              ? <AmountText type="transfer" amount={row.remaining} currency={row.target.currency} />
              : <span className="text-xs text-muted-foreground flex-shrink-0">Tutar yok</span>}
          </RowShell>
        )
      }

      case 'deposit-matured':
        return (
          <RowShell key={`dm:${n.account.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-foreground truncate">{n.account.name}</span>
                <Badge variant="amber">Vade doldu</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                Vadeli mevduat · vade sonu {fmtDay(n.end)} · net faiz işlenmedi
              </div>
              <RowActions>
                <Link href={`/accounts/${n.account.id}`} onClick={onClose} className={linkBtn}>Hesapta işle</Link>
              </RowActions>
            </div>
            <AmountText type="income" amount={n.net} currency={n.account.currency} />
          </RowShell>
        )

      case 'refund-late':
        return renderRefund(n.refund)

      default:
        return null
    }
  }

  function renderUpcoming(n: AppNotification) {
    switch (n.kind) {
      case 'recurring-upcoming':
        return (
          <RowShell key={`ru:${n.recurring.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {categoryOf(n.recurring.categoryId) && (
                  <CategoryIcon
                    icon={categoryOf(n.recurring.categoryId)!.icon}
                    color={categoryOf(n.recurring.categoryId)!.color}
                    size={14}
                  />
                )}
                <span className="text-sm font-medium text-foreground truncate">{n.recurring.name}</span>
                <Badge variant="secondary">{FREQ_LABEL[n.recurring.frequency]}</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {[accountName(n.recurring.accountId), fmtDay(n.recurring.nextDueDate)].filter(Boolean).join(' · ')}
              </div>
            </div>
            <AmountText type={n.recurring.type} amount={amountAt(n.recurring, n.recurring.nextDueDate)} currency={n.recurring.currency} />
          </RowShell>
        )

      case 'future-tx-upcoming':
        return (
          <RowShell key={`tu:${n.tx.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {categoryOf(n.tx.categoryId) && (
                  <CategoryIcon
                    icon={categoryOf(n.tx.categoryId)!.icon}
                    color={categoryOf(n.tx.categoryId)!.color}
                    size={14}
                  />
                )}
                <span className="text-sm font-medium text-foreground truncate">{n.tx.description}</span>
                {n.tx.isInstallment && (
                  <span className="text-xs text-orange-500/80 flex-shrink-0">
                    {n.tx.installIndex}/{n.tx.installTotal}
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {[accountName(n.tx.accountId), fmtDay(n.tx.date)].filter(Boolean).join(' · ')}
              </div>
              <RowActions>
                <button
                  className={ghostBtn}
                  disabled={busyKey !== null}
                  onClick={() => approveTx(n.tx)}
                  title="Tarihini beklemeden onayla — tarihi gelince bakiyeye işlenir"
                >
                  {busyKey === `tx:${n.tx.id}` ? 'Onaylanıyor…' : 'Şimdi onayla'}
                </button>
              </RowActions>
            </div>
            <AmountText type={n.tx.type} amount={n.tx.amount} currency={n.tx.currency} />
          </RowShell>
        )

      case 'payment-upcoming': {
        const { row } = n
        return (
          <RowShell key={`pu:${row.target.key}:${row.month}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-medium text-foreground truncate">{paymentDescription(row.target)}</span>
                <Badge variant="secondary">{row.daysLeft === 1 ? 'Yarın' : `${row.daysLeft} gün`}</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {paymentRoute(row)} · son gün {fmtDay(row.dueDate)}
              </div>
            </div>
            {row.amount !== null
              ? <AmountText type="transfer" amount={row.remaining} currency={row.target.currency} />
              : <span className="text-xs text-muted-foreground flex-shrink-0">Tutar yok</span>}
          </RowShell>
        )
      }

      case 'deposit-upcoming':
        return (
          <RowShell key={`du:${n.account.id}`}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-medium text-foreground truncate">{n.account.name}</span>
                <Badge variant="secondary">Vade {fmtDay(n.end)}</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">Vadeli mevduat · tahmini net faiz</div>
            </div>
            <AmountText type="income" amount={n.net} currency={n.account.currency} />
          </RowShell>
        )

      default:
        return null
    }
  }

  return (
    <div
      className={[
        'fixed left-3 right-3 top-[calc(4rem+var(--safe-top))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[400px]',
        'z-50 rounded-xl border border-border bg-background shadow-xl overflow-hidden flex flex-col',
      ].join(' ')}
      role="dialog"
      aria-label="Bildirimler"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
        <span className="text-sm font-semibold text-foreground">Bildirimler</span>
        <button
          type="button"
          onClick={onClose}
          className="w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent text-sm transition-colors"
          aria-label="Kapat"
        >
          ✕
        </button>
      </div>

      <div className="overflow-y-auto overflow-x-hidden max-h-[70vh]">
        {actionError && (
          <div role="alert" className="px-4 py-2 text-xs text-destructive border-b border-border">{actionError}</div>
        )}
        {due.length === 0 && upcoming.length === 0 && refundsWaiting.length === 0 && budgetAlerts.length === 0 && (
          <EmptyState icon="🔔" title="Bekleyen bildirim yok" description="Onay bekleyen veya yaklaşan işlemin bulunmuyor." />
        )}

        {/* ── Onay bekleyen ─────────────────────────────────────────── */}
        {due.length > 0 && (
          <section>
            <div className="px-4 pt-3 pb-1 text-xs font-semibold text-orange-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 inline-block" />
              Onay bekleyen — {due.length}
            </div>
            <div className="divide-y divide-border">
              {due.map(renderDue)}
            </div>
          </section>
        )}

        {/* ── Yaklaşan (7 gün) ─────────────────────────────────────── */}
        {upcoming.length > 0 && (
          <section className={due.length > 0 ? 'border-t border-border' : ''}>
            <div className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
              Yaklaşan — {upcoming.length}
            </div>
            <div className="divide-y divide-border">
              {upcoming.map(renderUpcoming)}
            </div>
          </section>
        )}

        {/* ── Beklenen iadeler (süresi dolmamış) ───────────────────── */}
        {refundsWaiting.length > 0 && (
          <section className={due.length > 0 || upcoming.length > 0 ? 'border-t border-border' : ''}>
            <div className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
              Beklenen iadeler — {refundsWaiting.length}
            </div>
            <div className="divide-y divide-border">
              {refundsWaiting.map(n => renderRefund(n.refund))}
            </div>
          </section>
        )}

        {/* ── Bütçe uyarıları (bu ay) ──────────────────────────────── */}
        {budgetAlerts.length > 0 && (
          <section className={due.length > 0 || upcoming.length > 0 || refundsWaiting.length > 0 ? 'border-t border-border' : ''}>
            <div className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
              Bütçe uyarıları — {budgetAlerts.length}
            </div>
            <div className="divide-y divide-border">
              {budgetAlerts.map(({ budget: b, pace }) => {
                const { cats, label } = resolveBudgetCategories(b, categories)
                return (
                  <RowShell key={`ba:${b.id}${pace ? ':pace' : ''}`}>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        {cats[0] && <CategoryIcon icon={cats[0].icon} color={cats[0].color} size={14} />}
                        <span className="text-sm font-medium text-foreground truncate">{label}</span>
                        <Badge variant={b.status === 'exceeded' ? 'danger' : 'amber'}>
                          {pace ? 'Gidişat' : b.status === 'exceeded' ? 'Aşıldı' : `%${Math.round(b.percentUsed)}`}
                        </Badge>
                      </div>
                      {pace ? (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          Bu hızla ay sonunda ~{formatCurrency(pace.projected)} olur, limit {formatCurrency(b.limit)}
                          {' · '}<span className="text-amber-700 dark:text-amber-400">~{formatCurrency(pace.overBy)} aşım</span>
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground mt-0.5 truncate">
                          {formatCurrency(b.spent)} / {formatCurrency(b.limit)}
                          {b.status === 'exceeded'
                            ? ` · ${formatCurrency(b.spent - b.limit)} aşım`
                            : ` · ${formatCurrency(b.remaining)} kaldı`}
                        </div>
                      )}
                    </div>
                    <Link href={`/budgets/${b.id}`} onClick={onClose} className={linkBtn}>Detay</Link>
                  </RowShell>
                )
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
