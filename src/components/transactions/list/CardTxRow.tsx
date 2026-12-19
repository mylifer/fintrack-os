'use client'

import { memo, useState } from 'react'
import Link from 'next/link'
import { Wand2 } from 'lucide-react'
import { suggestPatternFrom } from '@/lib/utils/transaction-rules'
import { formatCurrency } from '@/lib/utils/currency'
import { awaitsApproval } from '@/lib/utils/calculations'
import type { Transaction, Category, Account, Person } from '@/types'
import { TagBadges } from '@/components/transactions/TagBadges'
import { focusedSplitShare } from '@/lib/utils/categorySplits'
import { type CrossWsPeer } from '@/components/transactions/useCrossWorkspacePeers'
import { CrossWsLink, crossWsLabel } from '@/components/transactions/CrossWsLink'
import { FOCUS_ROW_CLASS } from '@/lib/hooks/useFocusTxRow'
import { OpenModal, installmentLabel } from './helpers'
import { MetaItem } from './columns'
import { MobileRowActions, PencilIcon, RefundIcon, TxIcon, TxSummary } from './parts'
import { DeleteConfirmDialog } from './DeleteConfirmDialog'

// ── CARDS row (compact minimal) ───────────────────────────────────────────
export const CardTxRow = memo(function CardTxRow({
  tx, cat, account, toAccount, crossWs, recipient, family, showAccount, projected, future, openModal, removeTx, focusCategoryIds, focused, mobile, purchaseTotal, hideTags,
}: {
  /** Transferin alan hesabı (özet sayfasında gösterilir) */
  toAccount?: Account
  /** Sıkı liste (detay sayfaları): etiket rozetleri gösterilmez. */
  hideTags?: boolean
  tx: Transaction
  cat?: Category
  account?: Account
  /** Alanlar arası transfer bacağıysa karşı taraf */
  crossWs?: CrossWsPeer
  recipient?: Person
  family?: Person
  showAccount: boolean
  projected?: boolean
  future?: boolean
  openModal: OpenModal
  removeTx: (id: string) => void
  /** Bkz. Props.focusCategoryIds */
  focusCategoryIds?: ReadonlySet<string>
  /** Bkz. TableTxRow.focused */
  focused?: boolean
  /** Telefon genişliği: satırın tamamı dokunulabilir (düzenlemeyi açar) ve
   *  işlemler hover yerine "⋯" sayfasından gelir. */
  mobile?: boolean
  /** Taksitli satırda alımın toplam tutarı (bkz. installmentLabel) */
  purchaseTotal?: number
}) {
  const isIncome  = tx.type === 'income'
  const isXfer    = tx.type === 'transfer'
  const isRefund  = tx.type === 'expense' && tx.amount < 0
  // Kategori odaklı listede bölünmüş satırın ana tutarı o kategorinin PAYI;
  // işlemin tamamı altında küçük yazılır.
  const focusShare = focusCategoryIds ? focusedSplitShare(tx, focusCategoryIds) : undefined
  const sign = isIncome || isRefund ? '+' : isXfer ? '' : '−'

  // Build meta items — each can have an href for navigation.
  // Taksit en başta: alt satır dar ekranda kırpıldığında ilk kaybolan şey
  // alımın toplamı olmasın (kullanıcı tam da onu arıyor).
  const metaItems: MetaItem[] = []
  if (tx.isInstallment) metaItems.push({ text: installmentLabel(tx, purchaseTotal) })
  if (showAccount && account) metaItems.push({ text: account.name, href: `/accounts/${tx.accountId}` })
  if (crossWs) metaItems.push({ text: crossWsLabel(crossWs), crossWs })
  // Bölünmüş satırda kategori adı "Market +2" olarak okunur (bkz. SplitCountBadge).
  if (cat) metaItems.push({
    text: (tx.categorySplits?.length ?? 0) > 1 ? `${cat.name} +${tx.categorySplits!.length - 1}` : cat.name,
    href: `/categories/${cat.id}`,
  })

  if (recipient) metaItems.push({ text: recipient.name, href: `/alicilar/${tx.recipientId}` })
  if (family)    metaItems.push({ text: family.name,    href: `/aile-uyeleri/${tx.familyMemberId}` })

  const hasSubline = metaItems.length > 0

  // Mobilde satırın kendisi özet sayfasını açar (düzenleme oradan); içteki
  // bağlantılar (kategori, hesap) kendi tıklamalarını zaten durduruyor.
  const [sheetOpen, setSheetOpen] = useState(false)
  const openEdit = () => setSheetOpen(true)
  return (
    <div
      {...(mobile ? {
        role: 'button' as const,
        tabIndex: 0,
        onClick: openEdit,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEdit() } },
      } : {})}
      className={[
      'group flex items-center gap-2.5 rounded-lg hover:bg-accent/40 transition-colors',
      mobile ? 'px-2 py-2 min-h-14 active:bg-accent/60' : 'px-2 py-[5px]',
      future ? 'bg-sky-500/[0.04]' : '',
      projected ? 'opacity-60' : '',
      focused ? FOCUS_ROW_CLASS : '',
    ].join(' ')}>
      {/* Icon — yalnızca açıklamadan */}
      <TxIcon description={tx.description} recipient={recipient} toAccountId={tx.type === 'transfer' ? tx.toAccountId : undefined} />

      {/* Description + meta */}
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-foreground truncate leading-snug">
          {tx.description}
          {tx.receipt && <span className="ml-1 text-sm opacity-70" title="Fiş ekli" aria-label="Fiş ekli">📎</span>}
          {isRefund && (
            <span className="ml-1.5 align-middle rounded-sm bg-green-500/10 px-1 py-px text-xs font-medium text-green-600">
              İade
            </span>
          )}
          {projected && (
            <span className="ml-1.5 align-middle rounded-sm bg-sky-500/10 px-1 py-px text-xs font-medium text-sky-500">
              Planlandı
            </span>
          )}
          {awaitsApproval(tx) && (
            <span className="ml-1.5 align-middle rounded-sm bg-orange-500/10 px-1 py-px text-xs font-medium text-orange-500">
              Onay bekliyor
            </span>
          )}
        </div>
        {hasSubline && (
          <div className="text-sm text-muted-foreground/60 truncate leading-snug">
            {metaItems.map((item, i) => (
              <span key={i}>
                {i > 0 && <span className="opacity-40"> · </span>}
                {item.href ? (
                  <Link
                    href={item.href}
                    onClick={e => e.stopPropagation()}
                    className="hover:text-foreground transition-colors"
                  >
                    {item.text}
                  </Link>
                ) : item.crossWs ? <CrossWsLink peer={item.crossWs} className="hover:text-foreground" /> : item.text}
              </span>
            ))}
          </div>
        )}
        {!hideTags && <TagBadges tags={tx.tags} className="mt-1" />}
      </div>

      {/* Amount */}
      <div className="flex flex-col items-end flex-shrink-0">
        <span className={[
          'text-sm font-medium tabular-nums',
          isIncome || isRefund ? 'text-green-600' : isXfer ? 'text-foreground/50' : 'text-foreground',
        ].join(' ')}>
          {sign}{formatCurrency(Math.abs(focusShare ?? tx.amount), tx.currency)}
        </span>
        {focusShare !== undefined && (
          <span
            className="text-sm tabular-nums text-muted-foreground/70 leading-tight"
            title={tx.isInstallment ? 'Bu taksidin tamamı (üstte kategorinin payı)' : 'İşlemin tamamı (üstte kategorinin payı)'}
          >
            {tx.isInstallment ? 'Bu taksit' : 'İşlem'} {sign}{formatCurrency(Math.abs(tx.amount), tx.currency)}
          </span>
        )}
      </div>

      {/* Actions — mobilde "⋯" sayfası, masaüstünde satır üstünde hover düğmeleri */}
      {mobile && (
        <MobileRowActions
          tx={tx} projected={projected} openModal={openModal} removeTx={removeTx}
          open={sheetOpen} setOpen={setSheetOpen}
          summary={<TxSummary tx={tx} account={account} toAccount={toAccount} cat={cat} recipient={recipient} family={family} purchaseTotal={purchaseTotal} />}
        />
      )}
      <div className={`row-actions items-center gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity ${mobile ? 'hidden' : 'flex'}`}>
        {projected ? (
          <button
            onClick={() => openModal('edit-transaction', { id: tx.id, plannedTx: tx })}
            className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            title="Tarihi Düzenle"
          >
            <PencilIcon size={12} />
          </button>
        ) : (
          <>
            {tx.type === 'expense' && tx.amount > 0 && (
              <button
                onClick={() => openModal('refund-transaction', { id: tx.id })}
                className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-green-600 hover:bg-green-500/10 transition-colors"
                title="İade İşle"
              >
                <RefundIcon size={12} />
              </button>
            )}
            {tx.type !== 'transfer' && tx.description && (
              <Link
                href={`/categories/rules?yeni=${encodeURIComponent(suggestPatternFrom(tx.description))}`}
                className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                title="Bu açıklamadan kural oluştur"
              >
                <Wand2 size={12} />
              </Link>
            )}
            <button
              onClick={() => openModal('edit-transaction', { id: tx.id })}
              className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title="Düzenle"
            >
              <PencilIcon size={12} />
            </button>
            <DeleteConfirmDialog tx={tx} onDelete={() => removeTx(tx.id)} compact />
          </>
        )}
      </div>
    </div>
  )
})
