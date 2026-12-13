'use client'

import { useUIStore, useAccountStore } from '@/store'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { TransactionList } from '@/components/transactions/TransactionList'
import { useSinceReview } from '@/lib/hooks/useReconcileState'
import { formatCurrency, formatSigned } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { AlertTriangle, CheckCircle2, X } from 'lucide-react'

/* ── "Mutabakattan bu yana" ──────────────────────────────────────────────────

   Mutabakat damgasının asıl işi burada görülür. Damga bir ÇAPADIR: o gün
   bakiyenin bankayla tuttuğu teyit edildi. O günden bugüne giren işlemlerin
   net etkisi çapaya eklenince bugünkü bakiye çıkmalıdır.

   Çıkmıyorsa fark, mutabakat gününden ÖNCEKİ kayıtlarda sonradan yapılan bir
   değişiklikten gelir — silinen, tutarı düzeltilen ya da geriye dönük eklenen
   bir satır. Kullanıcının asıl kazancı bu: 1400 işlem yerine bir tarih
   aralığına bakılır.

   Bu bir UYARI DEĞİLDİR, istenince açılan bir rapordur. Kullanıcı 11 Ara
   2026'da kendiliğinden çıkan fark uyarılarını "işime yaramıyor" diye
   kaldırtmıştı (bkz. DURUM.md).
──────────────────────────────────────────────────────────────────────────── */

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className={`tabular-nums text-right ${strong ? 'text-base font-bold' : 'text-sm'}`}>{value}</span>
    </div>
  )
}

export function ReconcileReviewModal() {
  const modal        = useUIStore(s => s.modal)
  const modalPayload = useUIStore(s => s.modalPayload)
  const closeModal   = useUIStore(s => s.closeModal)
  const openModal    = useUIStore(s => s.openModal)
  const accounts     = useAccountStore(s => s.accounts)

  const open = modal === 'reconcile-review'
  const account = open && modalPayload?.id ? accounts.find(a => a.id === modalPayload.id) : undefined
  const review = useSinceReview(account?.id)

  if (!account || !review) return null
  const currency = account.currency
  const money = (v: number) => `${v < 0 ? '−' : ''}${formatCurrency(Math.abs(v), currency)}`

  return (
    <Dialog open={open} onOpenChange={v => !v && closeModal()}>
      <DialogContent className="sm:max-w-2xl lg:max-w-3xl gap-0 p-0 overflow-hidden" showCloseButton={false}>

        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <div className="flex items-center justify-between">
            <DialogTitle>Mutabakattan bu yana</DialogTitle>
            <button
              type="button"
              onClick={closeModal}
              aria-label="Kapat"
              className="rounded-sm opacity-70 hover:opacity-100 transition-opacity focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="text-sm text-muted-foreground truncate">
            {account.name}
            {review.from && <> · {formatDate(review.from)} sonrası</>}
          </p>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-6 py-5 overflow-auto overflow-x-hidden max-h-[70dvh]">

          {review.from === null ? (
            <p className="text-sm text-muted-foreground">
              Bu hesapta hiç mutabakat yok ve onaylanmış ekstre de yüklenmemiş. Bir kez mutabakat
              yaparsan bundan sonraki farkların nereden çıktığı buradan görülebilir hale gelir.
            </p>
          ) : (
            <>
              {/* Hesap özeti */}
              <div className="rounded-lg bg-muted px-4 py-3 divide-y divide-border/70">
                {review.anchored && (
                  <Row label={`${formatDate(review.from)} mutabakatı`} value={money(review.anchorBalance ?? 0)} />
                )}
                <Row
                  label={`Bu yana hareket (${review.transactions.length} işlem)`}
                  value={formatSigned(review.movement, currency)}
                />
                {review.expected !== null && (
                  <Row label="Olması gereken bakiye" value={money(review.expected)} />
                )}
                <Row label="Bugünkü bakiye" value={money(review.actual)} strong />
              </div>

              {/* Asıl soru: çapa ile bugünkü bakiye tutuyor mu */}
              {review.drift === null ? (
                <p data-testid="review-noanchor" className="text-xs text-muted-foreground">
                  Bu tarih onaylanmış bir ekstreden geliyor, elle yapılmış bir mutabakat değil.
                  Ekstre işlemlerin eksiksiz olduğunu gösterir ama bakiyeyi teyit etmez, bu yüzden
                  &ldquo;olması gereken bakiye&rdquo; hesaplanamıyor. Bir mutabakat yaparsan hesaplanır.
                </p>
              ) : review.drift === 0 ? (
                <p data-testid="review-clean" className="flex items-start gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="size-4 shrink-0 mt-0.5 text-green-600" />
                  <span>
                    Tutuyor. Mutabakattan bu yana geçmiş kayıtlara dokunulmamış; bir uyuşmazlık
                    varsa kaynağı aşağıdaki işlemlerden biridir.
                  </span>
                </p>
              ) : (
                <div
                  data-testid="review-drift"
                  className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 flex items-start gap-2.5"
                >
                  <AlertTriangle className="size-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-500" />
                  <div className="text-sm">
                    <span className="font-medium text-foreground">
                      Açıklanamayan fark: {formatSigned(review.drift, currency)}
                    </span>
                    <p className="text-xs text-muted-foreground mt-1">
                      Aşağıdaki işlemler bu farkı açıklamıyor. Demek ki {formatDate(review.from)}
                      {' '}tarihinden ÖNCEKİ kayıtlarda sonradan bir değişiklik olmuş: silinen,
                      tutarı düzeltilen ya da geriye dönük eklenen bir satır. Aramaya oradan başla.
                    </p>
                  </div>
                </div>
              )}

              {/* Giriş / çıkış ayrımı */}
              {review.transactions.length > 0 && (
                <div className="flex flex-wrap gap-x-6 gap-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Giriş: <span className="tabular-nums text-foreground">{formatCurrency(review.inflow, currency)}</span>
                  </span>
                  <span className="text-xs font-medium text-muted-foreground">
                    Çıkış: <span className="tabular-nums text-foreground">{formatCurrency(review.outflow, currency)}</span>
                  </span>
                </div>
              )}

              {/* İşlemler — sıkı tablo (AGENTS.md: detay listeleri dense) */}
              <div data-testid="review-list">
                <TransactionList
                  transactions={review.transactions}
                  dense
                  /* Tek hesabın listesi: hesap sütunu her satırda aynı,
                     yerini tutar sütununa bırakır (pencerede dar kalıyordu) */
                  showAccount={false}
                  primaryAccountId={account.id}
                  heightClass="max-h-[40dvh]"
                  emptyTitle="Bu tarihten sonra işlem yok"
                  emptyDescription="Mutabakattan bu yana bu hesapta hareket olmamış."
                />
              </div>
            </>
          )}
        </div>

        <DialogFooter className="border-t px-6 py-4">
          <Button variant="outline" onClick={closeModal}>Kapat</Button>
          <Button onClick={() => openModal('reconcile-balance', { id: account.id })}>
            Mutabakat Yap
          </Button>
        </DialogFooter>

      </DialogContent>
    </Dialog>
  )
}
