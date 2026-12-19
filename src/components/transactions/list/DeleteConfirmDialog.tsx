'use client'

import { useMemo, type ReactNode } from 'react'
import { AlertDialog } from 'radix-ui'
import { useInvestmentStore } from '@/store'
import { assetLabel } from '@/store/investment.store'
import type { Transaction } from '@/types'
import { findLinkedInvestBuy, findLinkedInvestSell } from './helpers'
import { TrashIcon } from './parts'

export function DeleteConfirmDialog({
  tx,
  onDelete,
  compact,
  trigger,
  onSettled,
}: {
  tx: Transaction
  onDelete: () => void
  compact?: boolean
  /** Varsayılan çöp kutusu ikonunun yerine kullanılacak tetikleyici (ör. modal altındaki "İşlemi sil" butonu). */
  trigger?: ReactNode
  /** Silme onaylandıktan sonra (yatırım satışı dalı dahil) çağrılır — ör. açık modalı kapatmak için. */
  onSettled?: () => void
}) {
  const investTxs = useInvestmentStore(s => s.transactions)
  const removeInvestTx = useInvestmentStore(s => s.removeTransaction)
  const investSell = useMemo(() => findLinkedInvestSell(tx, investTxs), [tx, investTxs])
  const investBuy  = useMemo(() => investSell ? undefined : findLinkedInvestBuy(tx, investTxs), [investSell, tx, investTxs])

  const btnCls = compact
    ? 'w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors'
    : 'w-7 h-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors'
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        {trigger ?? (
          <button className={btnCls} title="Sil">
            <TrashIcon size={compact ? 12 : 13} />
          </button>
        )}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <AlertDialog.Content className={[
          'fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2',
          'w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-6 shadow-xl',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        ].join(' ')}>
          <AlertDialog.Title className="text-base font-semibold text-foreground mb-1">
            {investSell ? 'Yatırım satışına bağlı işlemi sil'
              : investBuy ? 'Yatırım alımına bağlı işlemi sil'
              : tx.isInstallment ? 'Taksitli işlemi sil' : 'İşlemi sil'}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground mb-5">
            {investSell ? (
              <>
                <span className="font-medium text-foreground">&ldquo;{tx.description}&rdquo;</span> bir yatırım satışının parçası — yatırım hesabındaki{' '}
                <span className="font-medium text-foreground">satış kaydı</span> ve bu satışla hesaba yazılan{' '}
                <span className="font-medium text-foreground">tüm bağlı işlemler (satış tutarı + kâr/zarar)</span> birlikte kalıcı olarak silinecek. Bu işlem geri alınamaz.
              </>
            ) : investBuy ? (
              <>
                <span className="font-medium text-foreground">&ldquo;{tx.description}&rdquo;</span> bir yatırım alımının
                hesap bacağı — <span className="font-medium text-foreground">{assetLabel(investBuy.asset)}</span> alımında
                paranın hesaptan çıkışını temsil ediyor. Yalnızca bu satırı silersen{' '}
                <span className="font-medium text-foreground">varlık portföyde kalır ama para hesaba geri döner</span>;
                Net Varlık alım tutarı kadar fazla görünür. Alımı tamamen kaldırmak için{' '}
                <span className="font-medium text-foreground">Yatırımlar</span> sayfasından yatırım kaydını sil.
              </>
            ) : tx.isInstallment && tx.installGroupId ? (
              <>
                <span className="font-medium text-foreground">&ldquo;{tx.description}&rdquo;</span> taksitli bir satın almanın parçası — bu satın almaya ait{' '}
                <span className="font-medium text-foreground">tüm taksitler ({tx.installTotal ?? '?'} adet)</span> kalıcı olarak silinecek.
              </>
            ) : (
              <>
                <span className="font-medium text-foreground">&ldquo;{tx.description}&rdquo;</span> işlemi kalıcı olarak silinecek. Bu işlem geri alınamaz.
              </>
            )}
          </AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <button className="px-4 py-2 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-accent transition-colors">
                İptal
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                onClick={() => { if (investSell) void removeInvestTx(investSell.id); else onDelete(); onSettled?.() }}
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
