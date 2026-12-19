'use client'

import { memo, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Wand2 } from 'lucide-react'
import { suggestPatternFrom } from '@/lib/utils/transaction-rules'
import { useAccountStore } from '@/store'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { awaitsApproval } from '@/lib/utils/calculations'
import type { Transaction, Category, Account, Person } from '@/types'
import { recipientIconDomain } from '@/components/people/PersonAvatar'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { BrandLogo } from '@/components/subscriptions/BrandLogo'
import { LogoTile } from '@/components/ui/LogoTile'
import { faviconUrl } from '@/lib/favicon'
import { detectBrand } from '@/lib/subscriptions/brands'
import { getBrandDomain } from '@/lib/people/brands'
import { usePrivacyStore } from '@/store/privacy.store'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { FUTURE_WINDOW_DAYS, OpenModal, installmentLabel } from './helpers'
import { DeleteConfirmDialog } from './DeleteConfirmDialog'

export const PencilIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
  </svg>
)
export const TrashIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
  </svg>
)
export const RefundIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
  </svg>
)

// İşlem ikonu, sırasıyla:
//   1. küratörlü marka eşleşmesi (gömülü SVG logo)
//   2. açıklamadaki marka deseninden bilinen domain → favicon
//   3. işlemin alıcısının ikonu (alıcı avatarıyla aynı kaynak: kayıtlı URL veya
//      küratörlü marka listesi) → favicon
//   4. baş harf monogramı
// Transferde ikon, paranın GİTTİĞİ hesabın logosudur (toAccountId) — açıklama
// ve alıcıdan önce gelir.
// Serbest metin AÇIKLAMA hiçbir dış servise gönderilmez (güvenlik denetimi F2:
// eskiden tanınmayan her açıklama /api/brand-logo üzerinden Clearbit ve
// Wikidata'ya gidiyordu — açıklamalar kişi adları, sağlık harcamaları, borç
// notları taşıyabilir). Favicon isteği alan adını Google'a gönderdiği için
// gizlilik tercihi kapalıyken hiç yapılmaz (usePrivacyStore.onlineLogos).
export const TxIcon = memo(function TxIcon({
  description,
  recipient,
  toAccountId,
}: {
  description: string
  recipient?: { name: string; url?: string }
  /** Transferin hedef hesabı: verilirse ikon o hesabın logosu olur. */
  toAccountId?: string
}) {
  const toAccount = useAccountStore(s => (toAccountId ? s.accounts.find(a => a.id === toAccountId) : undefined))
  const onlineLogos = usePrivacyStore(s => s.onlineLogos)
  const brand  = useMemo(() => detectBrand(description), [description])
  const known  = useMemo(() => (brand ? null : getBrandDomain(description)), [brand, description])
  const [failedDomain, setFailedDomain] = useState<string | null>(null)
  const [recipientFailed, setRecipientFailed] = useState(false)

  const recipientDomain = useMemo(
    () => (recipient ? recipientIconDomain(recipient) : null),
    [recipient],
  )

  if (toAccount) return <AccountAvatar account={toAccount} size="xs" className="flex-shrink-0" />

  if (onlineLogos && !brand && known && failedDomain !== known) {
    return <Favicon domain={known} alt={description} onError={() => setFailedDomain(known)} />
  }

  if (onlineLogos && !brand && recipientDomain && !recipientFailed) {
    return (
      <Favicon
        domain={recipientDomain}
        alt={recipient!.name}
        onError={() => setRecipientFailed(true)}
      />
    )
  }

  return <BrandLogo brand={brand} name={description} size={20} />
})

// 20px'lik favicon kutusu — ürün ve alıcı ikonu aynı çerçeveyi paylaşır ki
// açıklamadan alıcıya düşen satırlarda hiza/ölçü değişmesin.
export function Favicon({ domain, alt, onError }: { domain: string; alt: string; onError: () => void }) {
  return (
    <LogoTile
      src={faviconUrl(domain)}
      alt={alt}
      box="w-5 h-5"
      fallback={null}
      fallbackBg="var(--muted)"
      onError={onError}
    />
  )
}

// ── Date separator (both layouts share the same look, only top spacing differs) ─
export function DateSeparator({ date, topClass, future }: { date: string; topClass: string; future?: boolean }) {
  return (
    <div className={`flex items-center gap-3 ${topClass}`}>
      <span className={`text-xs font-medium whitespace-nowrap select-none ${future ? 'text-sky-500/80' : 'text-muted-foreground/80'}`}>
        {formatDate(date, 'd MMM')} · {formatDate(date, 'EEEE')}
      </span>
      <div className={`flex-1 h-px ${future ? 'bg-sky-500/20' : 'bg-border/60'}`} />
    </div>
  )
}

// ── Day label (table gün-bloğu düzeni): tarih, bloğun üstünde duran etiket ──
export function DayLabel({ date, future }: { date: string; future?: boolean }) {
  return (
    <div className={`text-xs font-medium whitespace-nowrap select-none ${future ? 'text-sky-500/90' : 'text-muted-foreground/80'}`}>
      {formatDate(date, 'd MMM')} · {formatDate(date, 'EEEE')}
    </div>
  )
}

// ── Section banner: gelecek işlemleri gerçekleşenlerden görsel olarak ayırır ──
export function SectionBanner({ id, count, topClass, hidden = 0, expanded = false, onToggle }: {
  id: 'future' | 'past'
  count: number
  topClass: string
  /** Gelecek bölümünde 30 günün ötesinde kalıp gizlenen satır sayısı. */
  hidden?: number
  expanded?: boolean
  onToggle?: () => void
}) {
  const future = id === 'future'
  const canToggle = future && onToggle && (hidden > 0 || expanded)
  return (
    <div className={`flex items-center gap-3 py-1.5 ${topClass}`}>
      <span className={[
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium select-none',
        future ? 'bg-sky-500/10 text-sky-500' : 'bg-muted text-muted-foreground',
      ].join(' ')}>
        {future ? (expanded || hidden === 0 ? 'Gelecek İşlemler' : `Önümüzdeki ${FUTURE_WINDOW_DAYS} gün`) : 'Gerçekleşen İşlemler'}
        <span className="font-semibold opacity-70">{count}</span>
      </span>
      <div className={`flex-1 h-px ${future ? 'bg-sky-500/25' : 'bg-border'}`} />
      {canToggle && (
        <button
          type="button"
          onClick={onToggle}
          data-testid="future-toggle"
          className="flex-shrink-0 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
        >
          {expanded ? `Yalnız ${FUTURE_WINDOW_DAYS} günü göster` : `Tümünü göster (+${hidden})`}
        </button>
      )}
    </div>
  )
}

// ── Satır başlığı (açıklama + fiş/taksit/İade/Planlandı/Onay bekliyor) ──────
// Tablo satırı ve hesap detayının alternatif satırları (AltTxRow) ortak kullanır.
/* Transferin karşı hesabı açıklamanın YANINDA: ok + soluk ad (kullanıcı
   seçimi E, Ara 2026; logo sonradan kaldırıldı: satır ikonuyla aynıydı).
   Önceden ikinci satırdaydı. Ad uzunsa
   açıklamayla birlikte kısalır. */
export function XferPeer({ account, incoming }: { account: Account; incoming: boolean }) {
  return (
    <Link
      href={`/accounts/${account.id}`}
      onClick={e => e.stopPropagation()}
      data-testid="xfer-peer"
      className="flex min-w-0 flex-shrink items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
    >
      {incoming
        ? <ArrowLeft aria-hidden className="size-3.5 flex-shrink-0 text-muted-foreground/70" />
        : <ArrowRight aria-hidden className="size-3.5 flex-shrink-0 text-muted-foreground/70" />}
      <span className="sr-only">{incoming ? 'kaynak hesap:' : 'hedef hesap:'}</span>
      <span className="truncate">{account.name}</span>
    </Link>
  )
}

export function TxTitle({ tx, projected }: { tx: Transaction; projected?: boolean }) {
  const isRefund = tx.type === 'expense' && tx.amount < 0
  return (
    <div className="text-sm font-medium text-foreground truncate leading-tight">
      {tx.description}
      {tx.receipt && <span className="ml-1 text-sm opacity-70" title="Fiş ekli" aria-label="Fiş ekli">📎</span>}
      {tx.isInstallment && (
        <span className="ml-1 font-normal text-orange-500/80">
          ({installmentLabel(tx)})
        </span>
      )}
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
  )
}

// ── Satır işlemleri (fare üstündeyken görünür): iade, kural, düzenle, sil ────
export function TxRowActions({ tx, projected, openModal, removeTx }: {
  tx: Transaction
  projected?: boolean
  openModal: OpenModal
  removeTx: (id: string) => void
}) {
  return projected ? (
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
    )
}

/* ── Mobil satır işlemleri ───────────────────────────────────────────────────
   Masaüstünde satır işlemleri yalnız fare satırın üstündeyken görünür
   (`group-hover`). Dokunmatikte hover diye bir şey yok: telefonda iade, kural
   ve silme listeden HİÇ açılamıyordu. Mobilde onların yerine satırın sağında
   duran bu "⋯" düğmesi alttan bir sayfa açar. Düzenleme ayrıca satıra
   dokununca da açılır. */
export const sheetItem = 'flex w-full items-center gap-3 rounded-xl px-3 min-h-12 text-sm font-medium text-foreground hover:bg-accent active:bg-accent transition-colors'

export function MobileRowActions({ tx, projected, openModal, removeTx, open, setOpen, summary }: {
  tx: Transaction
  projected?: boolean
  openModal: OpenModal
  removeTx: (id: string) => void
  open: boolean
  setOpen: (v: boolean) => void
  /** Sayfanın üstünde salt okunur işlem özeti (satıra dokununca açılır). */
  summary?: ReactNode
}) {
  const close = () => setOpen(false)
  const go = (fn: () => void) => { close(); fn() }
  return (
    <>
      <button
        onClick={e => { e.stopPropagation(); setOpen(true) }}
        className="lg:hidden flex-shrink-0 size-9 -mr-1 flex items-center justify-center rounded-lg text-muted-foreground active:bg-accent transition-colors"
        aria-label={`${tx.description} işlemleri`}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* Sayfa portalda çizilir ama React olayları bileşen ağacında yukarı
            kabarır: içerideki tıklama/tuş satıra ulaşırsa satır sayfayı yeniden
            açıyordu. */}
        <DialogContent
          onClick={e => e.stopPropagation()}
          onKeyDown={e => e.stopPropagation()}
          className="top-auto bottom-0 left-0 translate-x-0 translate-y-0 w-full max-w-none sm:max-w-none rounded-b-none rounded-t-2xl p-4 pb-[calc(1rem+var(--safe-bottom))] gap-2"
        >
          <DialogTitle className="px-3 pr-10 text-sm font-semibold truncate">{tx.description}</DialogTitle>
          {summary}
          <div className="flex flex-col">
            <button className={sheetItem} onClick={() => go(() => openModal('edit-transaction', projected ? { id: tx.id, plannedTx: tx } : { id: tx.id }))}>
              <PencilIcon size={16} />{projected ? 'Tarihi düzenle' : 'Düzenle'}
            </button>
            {!projected && tx.type === 'expense' && tx.amount > 0 && (
              <button className={sheetItem} onClick={() => go(() => openModal('refund-transaction', { id: tx.id }))}>
                <RefundIcon size={16} />İade işle
              </button>
            )}
            {!projected && tx.type !== 'transfer' && tx.description && (
              <Link href={`/categories/rules?yeni=${encodeURIComponent(suggestPatternFrom(tx.description))}`} onClick={close} className={sheetItem}>
                <Wand2 size={16} />Bu açıklamadan kural oluştur
              </Link>
            )}
            {!projected && (
              <DeleteConfirmDialog
                tx={tx}
                onDelete={() => removeTx(tx.id)}
                onSettled={close}
                trigger={<button className={`${sheetItem} text-destructive`}><TrashIcon size={16} />Sil</button>}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/* ── Telefonda işlem özeti ───────────────────────────────────────────────────
   Satıra dokununca düzenleme penceresi (ve klavye) hemen açılmasın; önce
   işlemin salt okunur özeti gelsin, düzenleme bir dokunuş ötede dursun
   (kullanıcı geri bildirimi, Ara 2026). */
export function TxSummary({ tx, account, toAccount, cat, recipient, family, purchaseTotal }: {
  tx: Transaction
  account?: Account
  toAccount?: Account
  cat?: Category
  recipient?: Person
  family?: Person
  purchaseTotal?: number
}) {
  const isIncome = tx.type === 'income'
  const isXfer   = tx.type === 'transfer'
  const isRefund = tx.type === 'expense' && tx.amount < 0
  const sign = isIncome || isRefund ? '+' : isXfer ? '' : '−'
  const kind = isRefund ? 'İade' : isIncome ? 'Gelir' : isXfer ? 'Transfer' : 'Gider'
  const rows: [string, ReactNode][] = [
    ['Tarih', formatDate(tx.date, 'd MMMM yyyy, EEEE')],
  ]
  if (account) rows.push([isXfer ? 'Gönderen' : 'Hesap', account.name])
  if (isXfer && toAccount) rows.push(['Alan', toAccount.name])
  if (cat) rows.push(['Kategori', (tx.categorySplits?.length ?? 0) > 1 ? `${cat.name} +${tx.categorySplits!.length - 1}` : cat.name])
  if (recipient) rows.push(['Alıcı', recipient.name])
  if (family) rows.push(['Kişi', family.name])
  if (tx.isInstallment) rows.push(['Taksit', installmentLabel(tx, purchaseTotal)])
  if (tx.tags?.length) rows.push(['Etiketler', tx.tags.map(t => `#${t}`).join(' ')])
  if (tx.notes) rows.push(['Not', <span key="n" className="whitespace-pre-wrap">{tx.notes}</span>])
  return (
    <div className="mx-1 mb-1 rounded-xl border border-border bg-muted/30 px-3 py-3" data-testid="tx-summary">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-muted-foreground">{kind}</span>
        <span className={[
          'text-lg font-semibold tabular-nums',
          isIncome || isRefund ? 'text-green-600' : isXfer ? 'text-foreground/70' : 'text-foreground',
        ].join(' ')}>
          {sign}{formatCurrency(Math.abs(tx.amount), tx.currency)}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-foreground text-right min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
