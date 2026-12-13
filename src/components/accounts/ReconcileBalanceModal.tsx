'use client'

import { useState } from 'react'
import { useUIStore, useAccountStore, useTransactionStore } from '@/store'
import { Button } from '@/components/ui/button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { calcAvailableCredit } from '@/lib/utils/calculations'
import { formatCurrency, formatSigned, parseCurrencyInput } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { RECONCILE_TAG, RECONCILE_DESCRIPTION } from '@/lib/utils/reconciliation'
import { lastStamp, pushStamp } from '@/lib/utils/account-reconcile'
import { DateStepperInput } from '@/components/ui/DateStepperInput'
import { CheckCircle2, X } from 'lucide-react'

/**
 * ReconcileBalanceModal — "Bakiye Eşitle / Mutabakat"
 *
 * İki iş birlikte yapılır:
 *   1. MUTABAKAT DAMGASI — "şu tarih itibarıyla bakiye şuydu ve tuttu".
 *      Fark SIFIR olsa bile yazılır: eskiden fark yoksa hiç iz kalmıyor,
 *      "kontrol ettim, tutuyor" bilgisi kayboluyordu. Damga fark analizinde
 *      aramanın başlangıç noktasıdır (bkz. lib/utils/account-reconcile.ts).
 *   2. FARK VARSA DÜZELTME KAYDI — aşağıdaki hayalet işlem.
 *
 * Bridges the account's app-calculated balance to the user's real bank
 * balance WITHOUT touching `initialBalance` (which would destroy historical
 * Net Worth charts). It posts a single "ghost" transaction for the delta:
 *   Delta = Actual Balance − App Calculated Balance
 *   Delta > 0 → income,  Delta < 0 → expense,  amount = |Delta|
 * The ghost carries the canonical RECONCILE_TAG so every income/expense
 * analytic can filter it out — it exists strictly to correct the ledger.
 */
export function ReconcileBalanceModal() {
  const modal        = useUIStore(s => s.modal)
  const modalPayload = useUIStore(s => s.modalPayload)
  const closeModal   = useUIStore(s => s.closeModal)
  const accounts   = useAccountStore(s => s.accounts)
  const updateAcc  = useAccountStore(s => s.update)
  const addTx      = useTransactionStore(s => s.add)
  const transactions = useTransactionStore(s => s.transactions)

  const open = modal === 'reconcile-balance'
  const account = open && modalPayload?.id
    ? accounts.find(a => a.id === modalPayload.id)
    : undefined

  const isCreditCard = account?.type === 'credit_card'
  /* Limiti girilmiş kartta mutabakat KALAN LİMİT üzerinden sorulur (kullanıcı
     talebi, 13 Ara 2026): banka uygulaması ve SMS'i borcu değil kalan limiti
     gösteriyor, borcu hesaplamak kullanıcıya düşüyordu. Limit girilmemişse
     eski soru (güncel borç) sorulmaya devam eder — kalan limitten borca
     çeviremeyiz. */
  const byLimit = isCreditCard && !!account?.creditLimit

  // Fresh instance per open (keyed remount in layout) → seed state directly,
  // no reset-on-open effect needed.
  const [actualStr, setActualStr] = useState('')
  const [through, setThrough]     = useState(today())
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState('')

  // App-calculated balance in the app's signed convention (credit-card debt is
  // negative). Credit-card input is entered as a positive debt, mirroring the
  // AccountFormModal convention.
  const appBalance = account?.balance ?? 0
  const parsedActual = parseCurrencyInput(actualStr)

  /* Uygulamanın kalan limiti: limit + bakiye − henüz bakiyeye düşmemiş
     taksitler (calcAvailableCredit). Banka da satın almanın tamamını ilk gün
     bloke ettiği için karşılaştırılan iki sayı aynı şeyi ölçer. */
  const appAvailable = account && byLimit ? calcAvailableCredit(account, transactions) : 0

  /* Kalan limitten girilen fark, bakiyeye birebir aynı tutarda yansır:
     kalan = limit + bakiye − taksit ⇒ Δbakiye = Δkalan. */
  const delta = byLimit
    ? Math.round((parsedActual - appAvailable) * 100) / 100
    : Math.round(((isCreditCard ? -Math.abs(parsedActual) : parsedActual) - appBalance) * 100) / 100
  const actualSigned = byLimit
    ? Math.round((appBalance + delta) * 100) / 100
    : (isCreditCard ? -Math.abs(parsedActual) : parsedActual)
  const hasInput = actualStr.trim() !== ''

  if (!account) return null

  async function handleConfirm() {
    if (loading || !account) return
    if (!hasInput) { setError(byLimit ? 'Bankadaki kalan limiti gir' : 'Gerçek bakiyeyi gir'); return }
    if (!through) { setError('Mutabakat tarihini gir'); return }
    if (through > today()) { setError('Mutabakat tarihi ileri bir gün olamaz'); return }

    setLoading(true)
    try {
      const now = new Date().toISOString()

      // Fark varsa düzeltme kaydı — tarihi MUTABAKAT gününe yazılır: "21 Kasım
      // itibarıyla tuttu" diyen bir mutabakatın düzeltmesi bugüne düşerse
      // aradaki günlerin bakiyesi yanlış kalır.
      if (delta !== 0) {
        await addTx({
          id:             crypto.randomUUID(),
          type:           delta > 0 ? 'income' : 'expense',
          amount:         Math.abs(delta),        // amount is always positive; direction from type
          currency:       account.currency,
          date:           through,
          accountId:      account.id,
          description:    RECONCILE_DESCRIPTION,
          systemKind:     'reconciliation',        // first-class marker → excluded from analytics (S7)
          tags:           [RECONCILE_TAG],         // kept for display/back-compat
          familyMemberId: null,
          recipientId:    null,
          isInstallment:  false,
          createdAt:      now,
          updatedAt:      now,
        })
      }

      // Damga her durumda yazılır (fark sıfırken de): mutabakatın yapıldığı
      // tarih sonraki fark analizinin başlangıç noktasıdır.
      await updateAcc(account.id, {
        reconciliations: pushStamp(account.reconciliations, {
          at: now, through, balance: actualSigned, diff: delta,
        }),
      })
      closeModal()
    } catch (err) {
      console.error('[reconcile:submit]', err)
      setError('Mutabakat kaydedilemedi, tekrar dene')
    } finally {
      setLoading(false)
    }
  }

  const currency  = account.currency
  const prev      = lastStamp(account)
  const balLabel  = byLimit ? 'Uygulamadaki Kalan Limit'
    : isCreditCard ? 'Uygulama Borcu' : 'Uygulama Bakiyesi'
  const inpLabel  = byLimit ? 'Bankadaki Kalan Limit'
    : isCreditCard ? 'Gerçek Güncel Borç' : 'Gerçek Güncel Bakiye'
  const refValue  = byLimit ? appAvailable : appBalance

  return (
    <Dialog open={open} onOpenChange={v => !v && closeModal()}>
      <DialogContent className="sm:max-w-xl lg:max-w-2xl gap-0 p-0 overflow-hidden" showCloseButton={false}>

        {/* Header */}
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <div className="flex items-center justify-between">
            <DialogTitle>{byLimit ? 'Kalan Limit Mutabakatı' : 'Bakiye Eşitle'}</DialogTitle>
            <button
              type="button"
              onClick={closeModal}
              className="rounded-sm opacity-70 hover:opacity-100 transition-opacity focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="text-sm text-muted-foreground truncate">{account.name}</p>
          {prev && (
            <p className="text-xs font-medium text-muted-foreground">
              Son mutabakat: {formatDate(prev.through)} · {isCreditCard ? 'borç ' : ''}{formatCurrency(Math.abs(prev.balance), currency)}
              {prev.diff !== 0 && ` · o gün ${formatSigned(prev.diff, currency)} fark bulundu`}
            </p>
          )}
        </DialogHeader>

        {/* Body */}
        <div className="flex flex-col gap-5 px-6 py-5">

          {/* App-calculated balance (read-only reference) */}
          <div className="flex items-baseline justify-between rounded-lg bg-muted px-4 py-3">
            <span className="text-sm text-muted-foreground">{balLabel}</span>
            <span className={`text-sm tabular-nums ${refValue < 0 ? 'font-bold text-foreground' : 'font-semibold text-foreground'}`}>
              {refValue < 0 ? '−' : ''}{formatCurrency(Math.abs(refValue), currency)}
            </span>
          </div>

          {/* Actual balance input */}
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">{inpLabel}</label>
            <CurrencyInput
              currency={currency}
              value={actualStr}
              onChange={v => { setActualStr(v); if (error) setError('') }}
              error={error || undefined}
              autoFocus
            />
          </div>

          {/* Mutabakat tarihi — "şu tarih itibarıyla tuttu". Geçmişe de
              yazılabilir: ekstre 21 Kasım'a kadarsa mutabakat o gündür. */}
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Mutabakat Tarihi</label>
            <DateStepperInput value={through} onValueChange={v => { setThrough(v); if (error) setError('') }} />
            <span className="text-xs text-muted-foreground">
              {byLimit
                ? 'Bu tarih itibarıyla kalan limitin bankayla tuttuğu kaydedilir.'
                : 'Bu tarih itibarıyla bakiyenin bankayla tuttuğu kaydedilir.'}
            </span>
          </div>

          {/* Delta preview / fark yok onayı */}
          {hasInput && delta !== 0 && (
            <div className="rounded-lg border border-dashed p-4 flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">
                {delta > 0 ? 'Eklenecek düzeltme (Gelir)' : 'Düşülecek düzeltme (Gider)'}
              </span>
              <span className={`text-xl font-bold tabular-nums ${delta > 0 ? 'text-green-600' : 'text-destructive'}`}>
                {formatSigned(delta, currency)}
              </span>
            </div>
          )}
          {hasInput && delta === 0 && (
            <div
              data-testid="reconcile-no-diff"
              className="rounded-lg border border-dashed p-4 flex items-center gap-2.5 text-sm"
            >
              <CheckCircle2 className="size-4 shrink-0 text-green-600" />
              <span className="text-muted-foreground">
                Fark yok. Düzeltme kaydı atılmaz, yalnız mutabakat tarihi kaydedilir.
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="border-t px-6 py-4">
          <Button variant="outline" onClick={closeModal} disabled={loading}>
            İptal
          </Button>
          <Button onClick={handleConfirm} loading={loading} disabled={loading}>
            {hasInput && delta === 0 ? 'Mutabakatı Kaydet' : 'Eşitle ve Kaydet'}
          </Button>
        </DialogFooter>

      </DialogContent>
    </Dialog>
  )
}
