'use client'

import { memo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, GripVertical, RotateCcw } from 'lucide-react'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { accountFlowMinor } from '@/lib/utils/accountFlow'
import { type ColumnSortHandle } from '@/lib/hooks/useColumnSort'
import { SortButton } from '@/components/ui/BoardBits'
import type { Transaction, Category, Account, Person } from '@/types'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { TagBadges } from '@/components/transactions/TagBadges'
import { SplitCountBadge } from '@/components/transactions/SplitCountBadge'
import { Checkbox } from '@/components/ui/Checkbox'
import { FOCUS_ROW_CLASS } from '@/lib/hooks/useFocusTxRow'
import { OpenModal, installmentLabel } from './helpers'
import { AltCol, COL_DEFS, TxSortCol, altGridTemplate, isTxSortCol } from './columns'
import { TxIcon, TxRowActions, TxTitle, XferPeer } from './parts'

export const AltTxRow = memo(function AltTxRow({
  variant, cols, tx, cat, account, toAccount, recipient, balanceAfter, balanceCurrency, projected, future,
  openModal, removeTx, selectable, selected, onToggleSelect, focused, purchaseTotal, primaryAccountId, dense,
}: {
  variant: 'statement' | 'twoLine'
  cols: readonly AltCol[]
  tx: Transaction
  cat?: Category
  account?: Account
  toAccount?: Account
  recipient?: Person
  balanceAfter?: number
  balanceCurrency?: Account['currency']
  projected?: boolean
  future?: boolean
  openModal: OpenModal
  removeTx: (id: string) => void
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  focused?: boolean
  purchaseTotal?: number
  primaryAccountId?: string
  /** Sıkı tablo (detay sayfaları): 36 px tek satır, rozet/alt satır yok,
   *  karo yerine ince ayırıcı çizgi. Marka/alıcı ikonu kalır (20 px). */
  dense?: boolean
}) {
  const flow = accountFlowMinor(tx, primaryAccountId)
  const abs = formatCurrency(Math.abs(flow) / 100, tx.currency)
  const isXfer = tx.type === 'transfer'
  const other = isXfer ? (tx.toAccountId === primaryAccountId ? account : toAccount) : undefined
  // Çok hesaplı listede (İşlemler) transfer harcama değildir: para bir
  // hesabından ötekine geçer. Çıkan/kırmızı yerine nötr (gri, ⇄) gösterilir;
  // hesap sütununda kaynak → hedef. Tek hesabın defterinde (primaryAccountId)
  // ise o hesap açısından gerçekten çıkış/giriş olduğu için yönlü kalır.
  const neutralXfer = isXfer && !primaryAccountId
  const showAccountCol = cols.includes('acc')
  const xferAmount = (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium tabular-nums whitespace-nowrap text-muted-foreground" title="Hesaplar arası transfer — harcama ya da gelir değil">
      <ArrowLeftRight className="size-3.5" aria-hidden />{abs}
    </span>
  )
  // Her satır kendi yüzeyi olan bir karo: çerçeveden bir kademe ayrışır, satırlar
  // arasında 4 px boşluk kalır (sarmalayıcıdaki py-0.5). Köşe 16 px = çerçeve
  // köşesi 24 px − 8 px iç boşluk, yani çerçeveyle eş merkezli. Seçili satırda
  // ince aksan halkası; bitişik seçimler boşluk sayesinde tek blokta erimez.
  const bg = selected ? 'bg-[var(--batch-accent-soft)] ring-1 ring-inset ring-[var(--batch-accent)]/40'
    : future ? 'bg-sky-500/[0.07] hover:bg-sky-500/[0.11] dark:bg-sky-400/[0.07] dark:hover:bg-sky-400/[0.11]'
    : dense ? 'hover:bg-muted/60 dark:hover:bg-white/[0.05]'
    : 'bg-muted/50 hover:bg-muted dark:bg-white/[0.035] dark:hover:bg-white/[0.06]'
  const py = dense ? 'py-0' : 'py-2'
  const dash = <span className="text-sm text-muted-foreground/25">—</span>
  const purchase = !dense && purchaseTotal !== undefined ? (
    <div className="text-sm tabular-nums text-muted-foreground/70 leading-tight truncate">
      {installmentLabel(tx)} · Alım {formatCurrency(purchaseTotal, tx.currency)}
    </div>
  ) : null
  const catPill = cat && dense ? (
    <Link href={`/categories/${cat.id}`} className="inline-flex items-center gap-1.5 min-w-0 max-w-full text-sm text-muted-foreground hover:text-foreground transition-colors">
      <span className="h-[7px] w-[7px] rounded-full flex-shrink-0" style={{ background: cat.color }} />
      <span className="truncate">{cat.name}</span>
      <SplitCountBadge tx={tx} />
    </Link>
  ) : cat ? (
    <Link
      href={`/categories/${cat.id}`}
      className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-border bg-[#f2f2f0] px-2 py-0.5 hover:bg-[#ebebe8] transition-all group/link dark:bg-[#1c1c1c] dark:hover:bg-[#232323] dark:border-[#262626]"
    >
      <span className="h-[7px] w-[7px] rounded-full flex-shrink-0" style={{ background: cat.color }} />
      <span className="text-sm font-medium text-foreground/80 truncate min-w-0 group-hover/link:text-foreground transition-colors">{cat.name}</span>
      <SplitCountBadge tx={tx} />
    </Link>
  ) : dash
  const sameYear = tx.date.slice(0, 4) === today().slice(0, 4)

  const cell = (c: AltCol): ReactNode => {
    switch (c) {
      case 'date': return (
        <div key={c} className={`px-3 ${py} flex items-center`}>
          <span className={`text-sm tabular-nums whitespace-nowrap ${future ? 'font-bold text-sky-600 dark:text-sky-400' : 'text-muted-foreground'}`}>
            {formatDate(tx.date, sameYear ? 'd MMM' : 'd MMM yy')}
          </span>
        </div>
      )
      case 'desc': return (
        <div key={c} className={`px-3 ${py} flex items-center gap-2 min-w-0 overflow-hidden`}>
          <TxIcon description={tx.description} recipient={recipient} toAccountId={tx.type === 'transfer' ? tx.toAccountId : undefined} />
          <div className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-2 min-w-0">
              <div className="min-w-0"><TxTitle tx={tx} projected={projected} /></div>
              {!dense && other && !(neutralXfer && showAccountCol) && <XferPeer account={other} incoming={flow > 0} />}
            </div>
            {purchase}
            {!dense && <TagBadges tags={tx.tags} className="mt-1" />}
          </div>
        </div>
      )
      case 'tx': return (
        <div key={c} className="flex items-center min-w-0">
          <div className={`flex w-[52px] flex-shrink-0 items-center justify-center ${py}`}>
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted"><TxIcon description={tx.description} recipient={recipient} toAccountId={tx.type === 'transfer' ? tx.toAccountId : undefined} /></span>
          </div>
          <div className={`min-w-0 ${py} pl-1 pr-3`}>
            <div className="flex items-center gap-1.5 min-w-0">
              {future && <span className="flex-shrink-0 text-sm font-bold tabular-nums text-sky-600 dark:text-sky-400">{formatDate(tx.date, 'd MMM')}</span>}
              <div className="min-w-0"><TxTitle tx={tx} projected={projected} /></div>
              {other && !(neutralXfer && showAccountCol) && <XferPeer account={other} incoming={flow > 0} />}
            </div>
            {purchase}
            <TagBadges tags={tx.tags} className="mt-1" />
          </div>
        </div>
      )
      case 'acc': return (
        <div key={c} className={`px-2 ${py} flex items-center min-w-0 overflow-hidden`}>
          {account ? (
            <div className="flex flex-col min-w-0 max-w-full text-sm text-foreground/80">
              <Link href={`/accounts/${account.id}`} className="inline-flex items-center gap-2 min-w-0 hover:text-foreground transition-colors">
                <AccountAvatar account={account} size="xs" />
                <span className="truncate">{account.name}</span>
              </Link>
              {/* Transferde hedef hesap alt satırda: dar sütunda iki ad yan yana kesiliyordu */}
              {!dense && neutralXfer && toAccount && (
                <Link href={`/accounts/${toAccount.id}`} className="pl-7 truncate leading-tight text-muted-foreground hover:text-foreground transition-colors">
                  <span aria-label="hesabına">→</span> {toAccount.name}
                </Link>
              )}
            </div>
          ) : dash}
        </div>
      )
      case 'rec': return (
        <div key={c} className={`px-2 ${py} flex items-center min-w-0 overflow-hidden`}>
          {recipient ? (
            <Link href={`/alicilar/${tx.recipientId}`} className="inline-flex items-center gap-1.5 min-w-0 max-w-full text-sm text-foreground/80 hover:text-foreground transition-colors">
              <PersonAvatar person={recipient} size="xs" className="flex-shrink-0" />
              <span className="truncate">{recipient.name}</span>
            </Link>
          ) : dash}
        </div>
      )
      case 'cat': return <div key={c} className={`px-2 ${py} flex items-center min-w-0 overflow-hidden`}>{catPill}</div>
      case 'out': return (
        <div key={c} className={`px-3 ${py} flex items-center justify-end`}>
          {neutralXfer ? xferAmount : flow < 0 ? <span className="text-sm font-semibold tabular-nums whitespace-nowrap text-destructive">{abs}</span> : dash}
        </div>
      )
      case 'in': return (
        <div key={c} className={`px-3 ${py} flex items-center justify-end`}>
          {!neutralXfer && flow > 0 ? <span className="text-sm font-semibold tabular-nums whitespace-nowrap text-green-600">{abs}</span> : dash}
        </div>
      )
      case 'amount': return (
        <div key={c} className={`px-3 ${py} flex items-center justify-end`}>
          {neutralXfer ? xferAmount : (
            <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${flow > 0 ? 'text-green-600' : isXfer ? 'text-foreground/60' : 'text-foreground'}`}>
              {flow > 0 ? '+' : '−'}{abs}
            </span>
          )}
        </div>
      )
      case 'bal': return (
        <div key={c} className={`px-3 ${py} flex items-center justify-end`}>
          {balanceAfter !== undefined ? (
            <span className={`text-sm tabular-nums whitespace-nowrap ${balanceAfter < 0 ? 'font-bold text-foreground' : 'text-muted-foreground'}`}>
              {formatCurrency(balanceAfter, balanceCurrency ?? account?.currency)}
            </span>
          ) : dash}
        </div>
      )
    }
  }

  return (
    <div
      className={['group grid items-center transition-colors', dense ? 'h-9 rounded-lg' : 'rounded-2xl', bg, projected ? 'opacity-60' : '', focused ? FOCUS_ROW_CLASS : ''].join(' ')}
      style={{ gridTemplateColumns: altGridTemplate(variant, cols, selectable) }}
    >
      {selectable && (
        <div className="flex items-center justify-center">
          {!projected && <Checkbox checked={!!selected} onChange={() => onToggleSelect?.(tx.id)} aria-label="İşlemi seç" />}
        </div>
      )}
      {cols.map(cell)}
      <div className={`row-actions px-2 ${py} flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity`}>
        <TxRowActions tx={tx} projected={projected} openModal={openModal} removeTx={removeTx} />
      </div>
    </div>
  )
})

// ── Sürüklenebilir sütun başlıkları (ekstre / liste düzeni) ─────────────────
export function AltHeader({ variant, cols, onReorder, onReset, isDefault, selectAll, locked, sort }: {
  /** Sütun sırası sabit (sıkı tablo): sürükle-bırak ve sıfırlama yok. */
  locked?: boolean
  /** Başlıktan sıralama (yalnız sıkı tablo, bkz. sortableColumns). */
  sort?: ColumnSortHandle<TxSortCol>
  variant: 'statement' | 'twoLine'
  cols: readonly AltCol[]
  onReorder: (from: AltCol, to: AltCol, after: boolean) => void
  onReset: () => void
  isDefault: boolean
  selectAll: ReactNode
}) {
  const [drag, setDrag] = useState<AltCol | null>(null)
  const [over, setOver] = useState<{ id: AltCol; after: boolean } | null>(null)
  const end = () => { setDrag(null); setOver(null) }
  return (
    <>
      {selectAll}
      {cols.map(c => {
        const d = COL_DEFS[variant][c]!
        const mark = over && over.id === c && drag && drag !== c ? (over.after ? 'right' : 'left') : null
        return (
          <div
            key={c}
            draggable={!locked}
            title={locked ? undefined : 'Sürükleyerek taşı'}
            onDragStart={e => { if (locked) return; setDrag(c); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c) }}
            onDragOver={e => {
              if (!drag) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              const after = e.clientX > r.left + r.width / 2
              if (over?.id !== c || over.after !== after) setOver({ id: c, after })
            }}
            onDrop={e => { e.preventDefault(); if (drag && over) onReorder(drag, over.id, over.after); end() }}
            onDragEnd={end}
            aria-sort={sort && sort.active?.id === c ? (sort.active.dir === 'asc' ? 'ascending' : 'descending') : undefined}
            className={[
              'group/h group/head relative flex h-full items-center gap-1 select-none text-xs font-medium text-muted-foreground/70',
              locked ? '' : 'cursor-grab active:cursor-grabbing hover:text-foreground transition-colors',
              d.align === 'right' ? 'justify-end' : '', d.headPad, drag === c ? 'opacity-40' : '',
            ].join(' ')}
          >
            {!locked && <GripVertical aria-hidden className={`size-3 flex-shrink-0 opacity-0 group-hover/h:opacity-60 transition-opacity ${d.align === 'right' ? '' : '-ml-4'}`} />}
            {sort && isTxSortCol(c)
              ? <SortButton id={c} sort={sort} align={d.align}>{d.label}</SortButton>
              : d.label}
            {mark && <span aria-hidden className={`pointer-events-none absolute inset-y-2.5 w-0.5 rounded-full bg-foreground ${mark === 'left' ? '-left-px' : '-right-px'}`} />}
          </div>
        )
      })}
      <div className="flex items-center justify-end pr-2">
        {!locked && !isDefault && (
          <button
            type="button"
            onClick={onReset}
            title="Sütun sırasını sıfırla"
            aria-label="Sütun sırasını sıfırla"
            className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            <RotateCcw className="size-3.5" />
          </button>
        )}
      </div>
    </>
  )
}
