'use client'

import { memo } from 'react'
import Link from 'next/link'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import type { Transaction, Category, Account, Person } from '@/types'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { TagBadges } from '@/components/transactions/TagBadges'
import { SplitCountBadge } from '@/components/transactions/SplitCountBadge'
import { focusedSplitShare } from '@/lib/utils/categorySplits'
import { Checkbox } from '@/components/ui/Checkbox'
import { type CrossWsPeer } from '@/components/transactions/useCrossWorkspacePeers'
import { CrossWsLink, crossWsLabel } from '@/components/transactions/CrossWsLink'
import { FOCUS_ROW_CLASS } from '@/lib/hooks/useFocusTxRow'
import { OpenModal, installmentLabel } from './helpers'
import { colsFor } from './columns'
import { TxIcon, TxRowActions, TxTitle } from './parts'

// ── TABLE row ─────────────────────────────────────────────────────────────
export const TableTxRow = memo(function TableTxRow({
  tx, cat, account, toAccount, crossWs, recipient, family, balanceAfter, balanceCurrency, projected, future, openModal, removeTx,
  selectable, selected, onToggleSelect, grouped, isFirst, isLast, compact, focusCategoryIds, focused, purchaseTotal,
}: {
  tx: Transaction
  cat?: Category
  account?: Account
  toAccount?: Account
  /** Alanlar arası transfer bacağıysa karşı taraf (Hesap sütununda okun sağında) */
  crossWs?: CrossWsPeer
  recipient?: Person
  family?: Person
  balanceAfter?: number
  /** Bakiyesi gösterilen hesabın para birimi (transferde hedef hesap olabilir). */
  balanceCurrency?: Account['currency']
  projected?: boolean
  future?: boolean
  openModal: OpenModal
  removeTx: (id: string) => void
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  /** Tarih bazlı gruplamada satır bir "gün bloğu"nun parçasıdır (kenarlıklı,
   *  köşeleri yuvarlatılmış ada). Miktar sıralamasında blok yoktur. */
  grouped?: boolean
  isFirst?: boolean
  isLast?: boolean
  /** Kompakt satır (gelecek konteyneri): hücre dolgusu yarıya iner ve açıklama
   *  hücresi tarihi satır içinde önek olarak taşır — üstünde gün etiketi yok. */
  compact?: boolean
  /** Bkz. Props.focusCategoryIds */
  focusCategoryIds?: ReadonlySet<string>
  /** Başka yerden bu satıra gidildi: kısa süre vurgulanır (bkz. useFocusTxRow) */
  focused?: boolean
  /** Taksitli satırda alımın toplam tutarı (bkz. installmentLabel) */
  purchaseTotal?: number
}) {
  const isIncome    = tx.type === 'income'
  const isXfer      = tx.type === 'transfer'
  const isRefund    = tx.type === 'expense' && tx.amount < 0
  const focusShare  = focusCategoryIds ? focusedSplitShare(tx, focusCategoryIds) : undefined
  // Kompaktta hücrelerin py-2'si tek yerden ezilir: alt seçici (0,2,0) tek
  // sınıftan (0,1,0) daha özgül olduğu için her hücreyi ayrı koşullamaya gerek
  // yok. Satır yüksekliği ~40px'ten ~30px'e iner.
  const compactCells = compact ? '[&>div]:py-1' : ''
  return (
    // Tarih gruplamasında her gün, kenarlıklı ve köşeleri yuvarlatılmış bir
    // "ada" (gün bloğu) olur → günler net ayrışır. Miktar sıralamasında blok
    // yoktur, satırlar sürekli ince ayraçla akar.
    <div
      className={
        grouped
          ? [
              // Dark'ta mockup B değerleri: kenarlık #232323 (nötr koyu gri,
              // beyaz-şeffaf yerine), iç ayraç ise daha soluk (beyaz %6).
              'group grid transition-colors mx-2 overflow-hidden border-l border-r border-b border-border dark:border-[#232323]',
              isFirst ? 'border-t rounded-t-[10px]' : '',
              isLast  ? 'rounded-b-[10px]' : 'border-b-border/40 dark:border-b-white/[0.06]',
              selected ? 'bg-[var(--batch-accent-soft)] hover:bg-[var(--batch-accent-soft)]'
                : future ? 'bg-sky-500/[0.06] hover:bg-sky-500/[0.09]'
                : 'bg-card hover:bg-accent/40',
              projected ? 'opacity-60' : '',
              focused ? FOCUS_ROW_CLASS : '',
              compactCells,
            ].join(' ')
          : [
              'group grid transition-colors border-b border-border/50',
              selected ? 'bg-[var(--batch-accent-soft)] hover:bg-[var(--batch-accent-soft)]' : future ? 'bg-sky-500/[0.04] hover:bg-accent/40' : 'hover:bg-accent/40',
              projected ? 'opacity-60' : '',
              focused ? FOCUS_ROW_CLASS : '',
              compactCells,
            ].join(' ')
      }
      style={{ gridTemplateColumns: colsFor(!!selectable) }}
    >
      {/* Seçim kutusu — planlanan (henüz gerçekleşmemiş) satırlar toplu düzenlenemez */}
      {selectable && (
        <div className="flex items-center justify-center">
          {!projected && (
            <Checkbox
              checked={!!selected}
              onChange={() => onToggleSelect?.(tx.id)}
              aria-label="İşlemi seç"
            />
          )}
        </div>
      )}

      {/* Açıklama — kompakt konteynerde gün etiketi olmadığı için tarih burada,
          satır içi bir önek olarak durur. */}
      <div className="px-3 py-2 flex items-center gap-2 min-w-0 overflow-hidden">
        {compact && (
          <span className="flex-shrink-0 text-sm font-bold tabular-nums text-sky-600 dark:text-sky-400">
            {formatDate(tx.date, 'd MMM')}
          </span>
        )}
        <TxIcon description={tx.description} recipient={recipient} toAccountId={tx.type === 'transfer' ? tx.toAccountId : undefined} />
        <div className="min-w-0 overflow-hidden">
          <TxTitle tx={tx} projected={projected} />
          {purchaseTotal !== undefined && (
            <div
              className="text-sm tabular-nums text-muted-foreground/70 leading-tight truncate"
              title={`Alımın toplam tutarı (${tx.installTotal} taksit); bu satır yalnız ${installmentLabel(tx)}. taksittir`}
            >
              {installmentLabel(tx)} · Alım {formatCurrency(purchaseTotal, tx.currency)}
            </div>
          )}
          <TagBadges tags={tx.tags} className="mt-1" />
        </div>
      </div>

      {/* Hesap — transferde hedef hesap da burada, okun sağında */}
      <div className="px-2 py-2 flex items-center gap-1.5 min-w-0 overflow-hidden">
        {account ? (
          <Link href={`/accounts/${tx.accountId}`} className="flex items-center gap-1.5 min-w-0 group/link">
            <AccountAvatar account={account} size="xs" className="flex-shrink-0" />
            <span className="text-sm text-muted-foreground truncate min-w-0 group-hover/link:text-primary transition-colors">{account.name}</span>
          </Link>
        ) : null}
        {(crossWs || (isXfer && toAccount)) && (
          <>
            <span className="flex-shrink-0 text-sm text-muted-foreground/50" aria-hidden>→</span>
            {crossWs ? (
              <CrossWsLink peer={crossWs} className="flex items-center gap-1.5 min-w-0 group/link">
                {crossWs.account && <AccountAvatar account={crossWs.account} size="xs" className="flex-shrink-0" />}
                <span className="text-sm text-muted-foreground truncate min-w-0 group-hover/link:text-primary transition-colors">{crossWsLabel(crossWs)}</span>
              </CrossWsLink>
            ) : (
              <Link href={`/accounts/${tx.toAccountId}`} className="flex items-center gap-1.5 min-w-0 group/link">
                <AccountAvatar account={toAccount!} size="xs" className="flex-shrink-0" />
                <span className="text-sm text-muted-foreground truncate min-w-0 group-hover/link:text-primary transition-colors">{toAccount!.name}</span>
              </Link>
            )}
          </>
        )}
      </div>

      {/* Alıcı */}
      <div className="px-2 py-2 flex items-center gap-1.5 min-w-0 overflow-hidden">
        {recipient ? (
          <Link href={`/alicilar/${tx.recipientId}`} className="flex items-center gap-1.5 min-w-0 group/link">
            <PersonAvatar person={recipient} size="xs" className="flex-shrink-0" />
            <span className="text-sm text-muted-foreground truncate min-w-0 group-hover/link:text-primary transition-colors">
              {recipient.name}
            </span>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground/25">—</span>
        )}
      </div>

      {/* Aile Üyesi */}
      <div className="px-2 py-2 flex items-center gap-1.5 min-w-0 overflow-hidden">
        {family ? (
          <Link href={`/aile-uyeleri/${tx.familyMemberId}`} className="flex items-center gap-1.5 min-w-0 group/link">
            <PersonAvatar person={family} size="xs" className="flex-shrink-0" />
            <span className="text-sm text-muted-foreground truncate min-w-0 group-hover/link:text-primary transition-colors">
              {family.name}
            </span>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground/25">—</span>
        )}
      </div>

      {/* Kategori — renkli noktalı "pill" (örnek/mockup görünümü) */}
      <div className="px-2 py-2 flex items-center min-w-0 overflow-hidden">
        {cat ? (
          <Link
            href={`/categories/${cat.id}`}
            className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-border bg-[#f2f2f0] px-2 py-0.5 hover:bg-[#ebebe8] hover:border-border/80 transition-all group/link dark:bg-[#1c1c1c] dark:hover:bg-[#232323] dark:border-[#262626] dark:hover:border-[#262626]"
          >
            <span className="h-[7px] w-[7px] rounded-full flex-shrink-0" style={{ background: cat.color }} />
            <span className="text-sm font-medium text-foreground/80 truncate min-w-0 group-hover/link:text-foreground transition-colors">{cat.name}</span>
            <SplitCountBadge tx={tx} />
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground/25">—</span>
        )}
      </div>

      {/* Miktar */}
      <div className="px-3 py-2 flex flex-col items-end justify-center">
        <span className={[
          'text-sm font-semibold tabular-nums whitespace-nowrap',
          isIncome || isRefund ? 'text-green-600' : isXfer ? 'text-foreground/50' : 'text-foreground',
        ].join(' ')}>
          {isIncome || isRefund ? '+' : isXfer ? '' : '−'}
          {formatCurrency(Math.abs(focusShare ?? tx.amount), tx.currency)}
        </span>
        {focusShare !== undefined && (
          <span
            className="text-sm tabular-nums text-muted-foreground/70 leading-tight whitespace-nowrap"
            title={tx.isInstallment ? 'Bu taksidin tamamı (üstte kategorinin payı)' : 'İşlemin tamamı (üstte kategorinin payı)'}
          >
            {tx.isInstallment ? 'Bu taksit' : 'İşlem'} {isIncome || isRefund ? '+' : '−'}{formatCurrency(Math.abs(tx.amount), tx.currency)}
          </span>
        )}
      </div>

      {/* Güncel Bakiye */}
      <div className="px-3 py-2 flex items-center justify-end">
        {balanceAfter !== undefined ? (
          <span className={[
            'text-sm tabular-nums whitespace-nowrap',
            balanceAfter < 0 ? 'font-bold text-foreground' : 'text-muted-foreground/60',
          ].join(' ')}>
            {formatCurrency(balanceAfter, balanceCurrency ?? account?.currency)}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground/25">—</span>
        )}
      </div>

      {/* Actions — planlanan (henüz gerçekleşmemiş) satırlar yalnızca düzenlenebilir
          (örn. erken yatan maaş için tarih öne çekilebilir); iade/silme yok, çünkü
          henüz gerçek bir işlem olarak var olmuyorlar. */}
      <div className="row-actions px-2 py-2 flex items-center justify-end gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <TxRowActions tx={tx} projected={projected} openModal={openModal} removeTx={removeTx} />
      </div>
    </div>
  )
})
