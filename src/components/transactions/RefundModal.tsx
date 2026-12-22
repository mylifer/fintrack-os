'use client'

import { useState } from 'react'
import { useUIStore, useTransactionStore } from '@/store'
import { Button } from '@/components/ui/button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { formatCurrency, formatNumberForInput, parseCurrencyInput } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { cn } from '@/lib/utils'
import { dedupeTags } from '@/lib/utils/tags'
import { rescaleSplits } from '@/lib/utils/categorySplits'
import { toMinor } from '@/lib/utils/money'
import { refundTarget } from '@/lib/utils/refund-target'
import { expectedRefundOf, REFUND_LATE_DAYS, withExpectedRefund } from '@/lib/utils/expected-refund'
import { X } from 'lucide-react'
import type { Transaction } from '@/types'

// Tag automatically appended to every refund so they can be filtered/summed apart.
const REFUND_TAG = '#İade'

type RefundMode = 'full' | 'partial' | 'wait'

/**
 * RefundModal — "İade İşle"
 *
 * Negative-Expense architecture: a refund never mutates the original expense.
 * It creates a NEW `expense` transaction whose amount is negative, so every
 * sum-based aggregate (account balance, category totals, reports) nets the
 * refund against the original spend without inflating income or gross expense.
 */
export function RefundModal() {
  const modal        = useUIStore(s => s.modal)
  const modalPayload = useUIStore(s => s.modalPayload)
  const closeModal   = useUIStore(s => s.closeModal)
  const transactions = useTransactionStore(s => s.transactions)
  const addTx        = useTransactionStore(s => s.add)
  const updateTx     = useTransactionStore(s => s.update)

  const open = modal === 'refund-transaction'
  const original: Transaction | undefined = open && modalPayload?.id
    ? transactions.find(t => t.id === modalPayload.id)
    : undefined

  // Fresh instance per open (keyed remount in layout) → seed state directly,
  // no reset-on-open effect needed.
  const [mode, setMode]         = useState<RefundMode>('full')
  const [amountStr, setAmountStr] = useState('')
  const [dateStr, setDateStr]   = useState(today())
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState('')

  if (!original) return null

  // Cumulative-refund guard (S4): prior refunds are summed against the purchase
  // so the total can never exceed the original spend (which would net to
  // phantom income). "Full" refunds only what's still refundable.
  // Taksitli alımda hepsi grup düzeyindedir: toplam, sınır ve bağ (1. taksit)
  // — banka iadeyi tek seferde yapar (bkz. refundTarget).
  const target = refundTarget(original, transactions)
  const { anchor, total: originalAmount, remaining } = target
  const waiting = expectedRefundOf(original, transactions, today())
  // Beklerken tutar boş bırakılırsa kalanın tamamı beklenir
  const refundAmount = mode === 'full' || (mode === 'wait' && !amountStr) ? remaining : parseCurrencyInput(amountStr)

  function validate(): boolean {
    if (remaining <= 0) {
      setError('Bu işlem zaten tamamen iade edilmiş')
      return false
    }
    if (mode !== 'full') {
      if (!refundAmount || refundAmount <= 0) {
        setError('Geçerli bir tutar gir')
        return false
      }
      if (toMinor(refundAmount) > toMinor(remaining)) {
        setError('İade tutarı kalan iade edilebilir tutarı aşamaz')
        return false
      }
    }
    setError('')
    return true
  }

  /** Beklemeyi yazar ya da (null) kaldırır; yalnız alımın notu değişir. */
  async function saveWaiting(expected: { since: string; amount: number } | null) {
    if (loading || (expected && !validate())) return
    setLoading(true)
    try {
      const holder = waiting?.tx ?? anchor
      await updateTx(holder.id, { notes: withExpectedRefund(holder.notes, expected) }, 'refund')
      closeModal()
    } catch (err) {
      console.error('[refund:wait]', err)
      setError('Kaydedilemedi, tekrar dene')
    } finally {
      setLoading(false)
    }
  }

  async function handleConfirm() {
    if (loading || !original || !validate()) return
    setLoading(true)
    try {
      const now = new Date().toISOString()
      const tags = dedupeTags([...(anchor.tags ?? []), REFUND_TAG])

      await addTx({
        id:             crypto.randomUUID(),
        type:           'expense',
        amount:         -Math.abs(refundAmount),   // negative expense → nets the original spend
        currency:       anchor.currency,
        date:           dateStr || today(),        // user-chosen refund date (period control, S4)
        accountId:      anchor.accountId,
        categoryId:     anchor.categoryId,
        // Bölünmüş işlemin iadesi payları ORANTILI geri alır — yalnız ana kategori
        // düşülünce ana kategori eksiye iniyor, diğer paylar şişik kalıyordu.
        // Paylar tutarla aynı işareti taşır; store değişmezi yeniden doğrular.
        // Taksitli alımda paylar grubun toplamından gelir.
        ...(target.splits
          ? { categorySplits: rescaleSplits(target.splits, -Math.abs(refundAmount)) }
          : {}),
        merchant:       anchor.merchant,
        description:    `[İade] ${anchor.description}`,
        refundOfId:     anchor.id,                 // link → purchase / 1. taksit (cumulative guard, S4)
        tags,
        familyMemberId: anchor.familyMemberId ?? null,
        recipientId:    anchor.recipientId ?? null,
        isInstallment:  false,
        createdAt:      now,
        updatedAt:      now,
      }, 'refund')   // geçmiş kaynağı: İade (bkz. lib/sync/history.ts)
      closeModal()
    } catch (err) {
      console.error('[refund:submit]', err)
      setError('İade kaydedilemedi, tekrar dene')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => !v && closeModal()}>
      <DialogContent className="sm:max-w-xl lg:max-w-2xl gap-0 p-0 overflow-hidden" showCloseButton={false}>

        {/* Header */}
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <div className="flex items-center justify-between">
            <DialogTitle>İade İşle</DialogTitle>
            <button
              type="button"
              onClick={closeModal}
              className="rounded-sm opacity-70 hover:opacity-100 transition-opacity focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="text-sm text-muted-foreground truncate">
            {anchor.description} · {formatCurrency(originalAmount, anchor.currency)}
          </p>
          {target.installments > 1 && (
            <p className="text-xs text-muted-foreground">
              {target.installments} taksitli alımın toplamı. Banka iadeyi tek seferde yapar; iade 1. taksite bağlanır.
            </p>
          )}
        </DialogHeader>

        {/* Body */}
        <div className="flex flex-col gap-5 px-6 py-5">

          {waiting && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-sm" data-testid="refund-waiting">
              <span>
                {formatDate(waiting.since, 'd MMMM')} tarihinden beri {formatCurrency(waiting.remaining, anchor.currency)} iade bekliyorsun.
              </span>
              <button type="button" onClick={() => saveWaiting(null)} disabled={loading} className="min-h-9 text-xs font-medium text-muted-foreground hover:text-foreground underline underline-offset-2">
                Beklemeyi bırak
              </button>
            </div>
          )}

          {/* Full / Partial choice — Bauhaus segmented control */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
            {([
              { key: 'full',    label: 'Tam İade'   },
              { key: 'partial', label: 'Kısmi İade' },
              { key: 'wait',    label: 'Bekliyorum' },
            ] as const).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => { setMode(key); setError('') }}
                className={cn(
                  'rounded-md py-2 text-sm font-medium transition-all',
                  mode === key
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Amount */}
          {mode !== 'full' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="refund-amount" className="text-sm font-medium">{mode === 'wait' ? 'Beklenen tutar' : 'İade Tutarı'}</label>
              <CurrencyInput
                id="refund-amount"
                currency={anchor.currency}
                value={amountStr}
                placeholder={mode === 'wait' ? formatNumberForInput(remaining) : undefined}
                onChange={v => { setAmountStr(v); if (error) setError('') }}
                error={error || undefined}
                autoFocus
              />
              <p className="text-xs text-muted-foreground">
                {mode === 'wait'
                  ? 'Boş bırakırsan tamamı beklenir.'
                  : <>Kalan iade edilebilir: {formatCurrency(remaining, anchor.currency)}</>}
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">İade Tutarı</span>
              <span className="text-xl font-bold tabular-nums text-green-600">
                +{formatCurrency(remaining, anchor.currency)}
              </span>
            </div>
          )}

          {/* İade tarihi — dönem ataması kullanıcı kontrolünde (S4) */}
          {mode === 'wait' ? (
            <p className="text-sm text-muted-foreground">
              Şimdi kayıt girilmez. İade geldiğinde (ekstreyle ya da elle) kendiliğinden kapanır; {REFUND_LATE_DAYS} gün içinde gelmezse bildirimlerde hatırlatılır.
            </p>
          ) : <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">İade Tarihi</label>
            <input
              type="date"
              value={dateStr}
              onChange={e => { setDateStr(e.target.value); if (error) setError('') }}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>}

          {error && mode === 'full' && (
            <p className="text-xs text-destructive">{error}</p>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="border-t px-6 py-4">
          <Button variant="outline" onClick={closeModal} disabled={loading}>
            İptal
          </Button>
          <Button onClick={mode === 'wait' ? () => saveWaiting({ since: today(), amount: refundAmount }) : handleConfirm} loading={loading} disabled={loading}>
            {mode === 'wait' ? 'İadeyi Bekle' : 'İadeyi Onayla'}
          </Button>
        </DialogFooter>

      </DialogContent>
    </Dialog>
  )
}
