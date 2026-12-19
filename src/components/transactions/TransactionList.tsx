'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowLeftRight, ArrowRight, GripVertical, RotateCcw, Wand2 } from 'lucide-react'
import { suggestPatternFrom } from '@/lib/utils/transaction-rules'
import { AlertDialog } from 'radix-ui'
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCategoryStore, useAccountStore, useUIStore, usePeopleStore, useTransactionStore, useInvestmentStore } from '@/store'
import { assetLabel } from '@/store/investment.store'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { awaitsApproval, groupByDate } from '@/lib/utils/calculations'
import { accountFlowMinor } from '@/lib/utils/accountFlow'
import { moveColumn, useColumnOrder } from '@/lib/hooks/useColumnOrder'
import { computeRunningBalanceEntries, type RunningBalanceEntry } from '@/lib/utils/runningBalance'
import { compareByAmount, splitFuture } from '@/components/transactions/views/shared'
import { baseAmount } from '@/lib/utils/fx'
import { useColumnSort, type ColumnSortHandle, type ColumnSpec } from '@/lib/hooks/useColumnSort'
import { SortButton } from '@/components/ui/BoardBits'
import { EmptyState } from '@/components/ui/EmptyState'
import type { Transaction, PersonRole, Category, Account, Person, ModalType, ModalPayload, InvestmentTransaction } from '@/types'
import { PersonAvatar, recipientIconDomain } from '@/components/people/PersonAvatar'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { TagBadges } from '@/components/transactions/TagBadges'
import { SplitCountBadge } from '@/components/transactions/SplitCountBadge'
import { focusedSplitShare, focusedCategoryId } from '@/lib/utils/categorySplits'
import { Checkbox } from '@/components/ui/Checkbox'
import { BrandLogo } from '@/components/subscriptions/BrandLogo'
import { LogoTile } from '@/components/ui/LogoTile'
import { faviconUrl } from '@/lib/favicon'
import { detectBrand } from '@/lib/subscriptions/brands'
import { getBrandDomain } from '@/lib/people/brands'
import { usePrivacyStore } from '@/store/privacy.store'
import { useCrossWorkspacePeers, type CrossWsPeer } from '@/components/transactions/useCrossWorkspacePeers'
import { CrossWsLink, crossWsLabel } from '@/components/transactions/CrossWsLink'
import { useFocusTxRow, FOCUS_ROW_CLASS } from '@/lib/hooks/useFocusTxRow'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { useInstallmentPurchaseTotals } from '@/lib/hooks/useInstallmentPurchaseTotals'
import { useAccountListStyle } from '@/lib/hooks/useAccountListStyle'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

type OpenModal = (type: NonNullable<ModalType>, payload?: ModalPayload) => void

export const PencilIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
  </svg>
)
const TrashIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
  </svg>
)
export const RefundIcon = ({ size = 13 }: { size?: number }) => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={size} height={size}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
  </svg>
)

// Taksit rozeti. Normal defter satırı tek bir taksittir → "3/12". Raporlarda
// gösterilen indirgenmiş satır (collapseInstallments) ise satın almanın TAMAMINI
// temsil eder ve installIndex taşımaz → "12 taksit".
export function installmentLabel(
  tx: Pick<Transaction, 'installIndex' | 'installTotal' | 'currency'>,
  /** Alımın (grubun tamamının) toplam tutarı — bkz. purchaseTotalsByGroup.
   *  Defterde satırın tutarı yalnız O TAKSİTtir; düzenleme penceresi ise alımı
   *  bütün olarak açtığı için orada toplam yazar. İkisi arasındaki fark
   *  okunabilsin diye toplam rozete de yazılır. */
  purchaseTotal?: number,
): string {
  const base = tx.installIndex == null ? `${tx.installTotal ?? '?'} taksit` : `${tx.installIndex}/${tx.installTotal}`
  return purchaseTotal === undefined ? base : `${base} · ${formatCurrency(purchaseTotal, tx.currency)}`
}

// Silinmek istenen defter işlemi bir yatırım satışının bacağı mı? İki bacak var:
// satış geliri (invest tx'in linkedTransactionId'si) ve kâr/zarar satırı
// (cleanSellLinkedTxs ile aynı sezgisel: hesap + tarih + "X Satış Kârı/Zararı").
export function findLinkedInvestSell(
  tx: Transaction,
  investTxs: InvestmentTransaction[],
): InvestmentTransaction | undefined {
  return investTxs.find(it => {
    if (it.type !== 'sell' || !it.targetAccountId) return false
    if (it.linkedTransactionId === tx.id) return true
    const label = assetLabel(it.asset)
    return it.targetAccountId === tx.accountId &&
      it.date === tx.date &&
      (tx.description === `${label} Satış Kârı` || tx.description === `${label} Satış Zararı`)
  })
}

// Defter işlemi bir yatırım ALIMININ bacağı mı? Alım kaydedilirken hesaptan
// parayı çıkaran gider satırı yaratılır ve id'si invest tx'in
// linkedTransactionId'sine yazılır (investment.store.ts — createLinkedTx).
//
// Neden ayrı bir fonksiyon: findLinkedInvestSell yalnızca SATIŞLARA bakıyor ve
// bulduğunda silme eylemini "tüm yatırım işlemini sil" haline çeviriyor. Alımlar
// için aynı kaskadı uygulamak yıkıcı bir davranış değişikliği olurdu (kullanıcı
// bugüne dek yalnız defter satırını siliyordu). Bu yüzden alım bacağı sadece
// TESPİT edilir: kullanıcı uyarılır ve toplu silmeden dışlanır, silme eylemi
// değişmez.
//
// Korunan hata: alım bacağı uyarısız silinince hesap bakiyesi alım tutarı kadar
// ARTAR ama varlık portföyde kalır — aynı para hem nakitte hem yatırımda sayılır
// ve Net Varlık şişer; yatırım kaydının linkedTransactionId'si de boşa düşer.
export function findLinkedInvestBuy(
  tx: Transaction,
  investTxs: InvestmentTransaction[],
): InvestmentTransaction | undefined {
  return investTxs.find(it => it.type === 'buy' && it.linkedTransactionId === tx.id)
}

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

/* CSS grid template columns for table layout.

   "Alıcı Hesap" ayrı bir sütun DEĞİL: yalnız transferlerde (ve alanlar arası
   transfer bacaklarında) doluydu, geri kalan her satırda "—" olarak yer
   kaplıyordu. Hedef hesap artık Hesap sütununda okun sağında duruyor
   ("Garanti → Ziraat"); kazanılan yer açıklamaya veriliyor, çünkü asıl
   kırpılan alan oydu. */
const TABLE_COLS = 'minmax(240px,2.6fr) minmax(140px,1.4fr) minmax(92px,0.85fr) minmax(92px,0.85fr) minmax(92px,0.85fr) minmax(108px,0.95fr) minmax(112px,1fr) 76px'
const TABLE_MIN_W = 240 + 140 + 92 + 92 + 92 + 108 + 112 + 76 + 24
// Toplu seçim etkinken satırların/başlığın soluna eklenen onay kutusu sütunu.
const SELECT_COL = '32px '
const SELECT_COL_W = 32
const colsFor = (selectable: boolean) => (selectable ? SELECT_COL + TABLE_COLS : TABLE_COLS)

type MetaItem = { text: string; href?: string; crossWs?: CrossWsPeer }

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
function Favicon({ domain, alt, onError }: { domain: string; alt: string; onError: () => void }) {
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

// Günlük işlemleri kararlı bir sırayla dizer (kronolojik + yatırım rank + taksit).
// Artık render başına değil, tek seferlik `rows` memo'sunda çağrılır.
function sortDay(dayTxs: Transaction[]) {
  const investRank = (tx: Transaction) => {
    if (!tx.icon) return 10
    if (tx.description.includes('Alım')) return 0
    if (tx.description.includes('Kâr') || tx.description.includes('Zarar')) return 6
    return 5
  }
  return [...dayTxs].sort((a, b) => {
    const ca = a.createdAt ?? '', cb = b.createdAt ?? ''
    if (ca !== cb) return cb.localeCompare(ca)
    const ra = investRank(a), rb = investRank(b)
    if (ra !== rb) return ra - rb
    return (a.installIndex ?? 0) - (b.installIndex ?? 0)
  })
}

// Kullanıcının seçebildiği sıralama seçenekleri (filtre çubuğundaki "Sıralama" alanı).
export type TxSortOption = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc'

export const TX_SORT_OPTIONS: { value: TxSortOption; label: string }[] = [
  { value: 'date-desc',   label: 'Tarih: Yeni → Eski' },
  { value: 'date-asc',    label: 'Tarih: Eski → Yeni' },
  { value: 'amount-desc', label: 'Tutar: Yüksek → Düşük' },
  { value: 'amount-asc',  label: 'Tutar: Düşük → Yüksek' },
]

const EMPTY_TXS: Transaction[] = []
// Başlıktan sıralamada eşit değerler: yeni tarih önce, sonra eklenme sırası.
function tieByDate(a: Transaction, b: Transaction) {
  return b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
}

// Flattened, virtualization-friendly row list. One entry per rendered row.
type Row =
  | { kind: 'section'; id: 'future' | 'past'; count: number; first: boolean; hidden?: number }
  | { kind: 'header'; date: string; dateIdx: number; future: boolean }
  | {
      kind: 'tx'
      tx: Transaction
      isFirst: boolean
      isLast: boolean
      future: boolean
      /** Kompakt gelecek konteyneri: dar satır + satır içi tarih öneki. */
      compact?: boolean
    }

// ── Date separator (both layouts share the same look, only top spacing differs) ─
function DateSeparator({ date, topClass, future }: { date: string; topClass: string; future?: boolean }) {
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
function DayLabel({ date, future }: { date: string; future?: boolean }) {
  return (
    <div className={`text-xs font-medium whitespace-nowrap select-none ${future ? 'text-sky-500/90' : 'text-muted-foreground/80'}`}>
      {formatDate(date, 'd MMM')} · {formatDate(date, 'EEEE')}
    </div>
  )
}

// ── Section banner: gelecek işlemleri gerçekleşenlerden görsel olarak ayırır ──
function SectionBanner({ id, count, topClass, hidden = 0, expanded = false, onToggle }: {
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

/** Gelecek işlemlerin varsayılan olarak gösterildiği pencere (gün). Daha
 *  ötesi "Tümünü göster" ile açılır; uzun bir plan listesi gerçekleşen
 *  işlemleri ekranın altına itmesin (kullanıcı geri bildirimi, Ara 2026). */
const FUTURE_WINDOW_DAYS = 30

function futureHorizon(todayStr: string): string {
  const [y, m, d] = todayStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + FUTURE_WINDOW_DAYS)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

// ── Satır başlığı (açıklama + fiş/taksit/İade/Planlandı/Onay bekliyor) ──────
// Tablo satırı ve hesap detayının alternatif satırları (AltTxRow) ortak kullanır.
/* Transferin karşı hesabı açıklamanın YANINDA: ok + soluk ad (kullanıcı
   seçimi E, Ara 2026; logo sonradan kaldırıldı: satır ikonuyla aynıydı).
   Önceden ikinci satırdaydı. Ad uzunsa
   açıklamayla birlikte kısalır. */
function XferPeer({ account, incoming }: { account: Account; incoming: boolean }) {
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

function TxTitle({ tx, projected }: { tx: Transaction; projected?: boolean }) {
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
function TxRowActions({ tx, projected, openModal, removeTx }: {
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

// ── Hesap detayının liste stilleri (Aralık 2026) ────────────────────────────
// Kullanıcı HTML alternatiflerinden ikisini canlıda karşılaştırmak istedi:
//  • statement — "Banka ekstresi": gün başlığı yok, tarih kendi sütununda;
//    tutar hesaba göre Çıkan / Giren diye ikiye ayrılır; satırlar sırayla
//    beyaz / açık gri.
//  • twoLine — "İki satırlı liste": tam genişlik; açıklama, Kategori sütunu,
//    tutarın altında güncel bakiye; gün başlığında günün toplamı. Hesabın
//    içinde olunduğu için hesap adı yazılmaz — yalnız transferde açıklamanın
//    altında okla karşı hesap.
// Varsayılan (ledger) TableTxRow'dur; bunlar yalnız hesap detayında
// (primaryAccountId verildiğinde) kullanılır.
export type TxTableStyle = 'ledger' | 'statement' | 'twoLine'

/** Sıkı tablonun başlıktan sıralanabilen sütunları (sortableColumns). */
export type TxSortCol = 'date' | 'desc' | 'acc' | 'cat' | 'amount'
const TX_SORT_COLS: readonly TxSortCol[] = ['date', 'desc', 'acc', 'cat', 'amount']
function isTxSortCol(c: string): c is TxSortCol {
  return (TX_SORT_COLS as readonly string[]).includes(c)
}

// Sütun tanımları — sıra kullanıcıya göre değişir (başlık sürükle-bırak), seçim
// kutusu en başta ve işlem düğmeleri (76 px) en sonda sabittir.
// 'acc' (Hesap) yalnız çok hesaplı listede (İşlemler sayfası), 'bal' (Güncel
// Bakiye) yalnız tek hesabın defterinde (hesap detayı) görünür — bkz. visibleAltCols.
// 'rec' (Alıcı) işlemin alıcısıdır; alıcısız satırda "—".
export type StmtCol = 'date' | 'desc' | 'acc' | 'rec' | 'cat' | 'out' | 'in' | 'bal'
export type TwoCol = 'tx' | 'acc' | 'rec' | 'cat' | 'amount' | 'bal'
export type AltCol = StmtCol | TwoCol
export const STMT_DEFAULT: readonly StmtCol[] = ['date', 'desc', 'acc', 'rec', 'cat', 'out', 'in', 'bal']
export const TWO_DEFAULT: readonly TwoCol[] = ['tx', 'acc', 'rec', 'cat', 'amount', 'bal']
export function visibleAltCols<T extends AltCol>(order: readonly T[], opts: { showAccount: boolean; showBalance: boolean }): T[] {
  return order.filter(c => (c !== 'acc' || opts.showAccount) && (c !== 'bal' || opts.showBalance))
}
type ColDef = { label: string; width: string; minW: number; align: 'left' | 'right'; headPad: string }
export const COL_DEFS: Record<'statement' | 'twoLine', Partial<Record<AltCol, ColDef>>> = {
  statement: {
    date: { label: 'Tarih',         width: '96px',               minW: 96,  align: 'left',  headPad: 'px-3' },
    desc: { label: 'Açıklama',      width: 'minmax(240px,2.4fr)', minW: 240, align: 'left',  headPad: 'px-3' },
    acc:  { label: 'Hesap',         width: 'minmax(150px,1fr)',   minW: 150, align: 'left',  headPad: 'px-2' },
    rec:  { label: 'Alıcı',         width: 'minmax(130px,1fr)',   minW: 130, align: 'left',  headPad: 'px-2' },
    cat:  { label: 'Kategori',      width: 'minmax(130px,1fr)',   minW: 130, align: 'left',  headPad: 'px-2' },
    out:  { label: 'Çıkan',         width: 'minmax(112px,0.9fr)', minW: 112, align: 'right', headPad: 'px-3' },
    in:   { label: 'Giren',         width: 'minmax(112px,0.9fr)', minW: 112, align: 'right', headPad: 'px-3' },
    bal:  { label: 'Güncel Bakiye', width: 'minmax(130px,1fr)',   minW: 130, align: 'right', headPad: 'px-3' },
    // Yalnız sıkı (dense) tabloda: Çıkan/Giren yerine tek Tutar sütunu
    amount: { label: 'Tutar',       width: 'minmax(120px,0.8fr)', minW: 120, align: 'right', headPad: 'px-3' },
  },
  twoLine: {
    // İşlem hücresi: 52 px ikon alanı + metin; başlık metinle hizalı (52 + 4).
    tx:     { label: 'İşlem',         width: 'minmax(292px,1fr)',   minW: 292, align: 'left',  headPad: 'pl-14 pr-3' },
    acc:    { label: 'Hesap',         width: 'minmax(150px,0.4fr)', minW: 150, align: 'left',  headPad: 'px-2' },
    rec:    { label: 'Alıcı',         width: 'minmax(140px,0.4fr)', minW: 140, align: 'left',  headPad: 'px-2' },
    cat:    { label: 'Kategori',      width: 'minmax(150px,0.4fr)', minW: 150, align: 'left',  headPad: 'px-2' },
    amount: { label: 'Tutar',         width: 'minmax(130px,auto)',  minW: 130, align: 'right', headPad: 'px-3' },
    bal:    { label: 'Güncel Bakiye', width: 'minmax(140px,auto)',  minW: 140, align: 'right', headPad: 'px-3' },
  },
}
const ACTIONS_W = 76
export function altGridTemplate(variant: 'statement' | 'twoLine', cols: readonly AltCol[], selectable?: boolean) {
  return (selectable ? SELECT_COL : '') + cols.map(c => COL_DEFS[variant][c]!.width).join(' ') + ` ${ACTIONS_W}px`
}
export function altMinWidth(variant: 'statement' | 'twoLine', cols: readonly AltCol[]) {
  return cols.reduce((s, c) => s + COL_DEFS[variant][c]!.minW, 0) + ACTIONS_W + 24
}

const AltTxRow = memo(function AltTxRow({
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
function AltHeader({ variant, cols, onReorder, onReset, isDefault, selectAll, locked, sort }: {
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

// ── TABLE row ─────────────────────────────────────────────────────────────
const TableTxRow = memo(function TableTxRow({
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

/* ── Mobil satır işlemleri ───────────────────────────────────────────────────
   Masaüstünde satır işlemleri yalnız fare satırın üstündeyken görünür
   (`group-hover`). Dokunmatikte hover diye bir şey yok: telefonda iade, kural
   ve silme listeden HİÇ açılamıyordu. Mobilde onların yerine satırın sağında
   duran bu "⋯" düğmesi alttan bir sayfa açar. Düzenleme ayrıca satıra
   dokununca da açılır. */
const sheetItem = 'flex w-full items-center gap-3 rounded-xl px-3 min-h-12 text-sm font-medium text-foreground hover:bg-accent active:bg-accent transition-colors'

function MobileRowActions({ tx, projected, openModal, removeTx, open, setOpen, summary }: {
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
function TxSummary({ tx, account, toAccount, cat, recipient, family, purchaseTotal }: {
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

// ── CARDS row (compact minimal) ───────────────────────────────────────────
const CardTxRow = memo(function CardTxRow({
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

interface Props {
  transactions: Transaction[]
  layout?: 'cards' | 'table'
  showAccount?: boolean
  emptyTitle?: string
  emptyDescription?: string
  onPersonClick?: (role: PersonRole, id: string) => void
  /** When viewing a single account's detail page, pass the account id so running
   *  balances are always computed for that account (including incoming transfers). */
  primaryAccountId?: string
  /** Ids of projected (henüz gerçekleşmemiş, tekrarlayan şablondan türetilmiş)
   *  transactions — rendered dimmed with a "Planlandı" badge, no edit/delete. */
  projectedIds?: Set<string>
  /** Sıralama seçeneği (filtre çubuğundaki alandan gelir). Varsayılan: yeni → eski. */
  sort?: TxSortOption
  /** Toplu düzenleme: satırlara seçim kutusu ekler (yalnızca table layout). */
  selectable?: boolean
  /** Seçili işlem id'leri (kontrollü). */
  selectedIds?: Set<string>
  /** Tek satır seçimini değiştirir. */
  onToggleSelect?: (id: string) => void
  /** Bir id kümesini toplu seçer/kaldırır ("tümünü seç" için). */
  onSelectMany?: (ids: string[], selected: boolean) => void
  /** Tablo kartının en üstünde, sticky sütun başlığının hemen üstünde render
   *  edilen özet şeridi (yalnızca table layout). Aynı çerçevenin parçası olur. */
  summary?: React.ReactNode
  /** Planlanan işlemlerin kendisi. Verilirse "Güncel Bakiye" sütunu bu satırlar
   *  için de ileriye dönük projeksiyon gösterir (defterde olmadıkları için aksi
   *  halde boş kalırlar). */
  plannedTxs?: Transaction[]
  /** Kaydırma kabının yükseklik sınıfı. Varsayılan viewport'a göre sabittir;
   *  liste görünüm seçicili bir kabuğa gömülüyse çubuğun payı düşülmüş bir
   *  değer geçilir. */
  heightClass?: string
  /** Kategori odaklı liste (rapor drill-down'u, kategori detayı): bölünmüş
   *  satırlarda ana tutar bu kategorilere düşen payların toplamı olur, işlemin
   *  toplamı altında küçük gösterilir. */
  focusCategoryIds?: ReadonlySet<string>
  /** Liste, yanındaki widget'larla aynı kart çerçevesinde durur (hesap detayı).
   *  Kenar boşluğunu çağıran sayfa verir; çerçeve zemini kart yüzeyidir. */
  framed?: boolean
  /** Hesap detayında tablo yerine ekstre ya da iki satırlı liste (bkz. AltTxRow). */
  tableStyle?: TxTableStyle
  /** Sıkı tablo — etiket, kişi, kategori, bütçe, abonelik detayları (kullanıcı
   *  seçimi B1, Ara 2026). Masaüstünde 36 px tek satır; sütunlar sabit: Tarih,
   *  Açıklama, Hesap, Kategori, Tutar. Marka/alıcı ikonu var; etiket rozeti,
   *  alt satır ve gün başlığı yok. Mobilde kart düzeni değişmez. */
  dense?: boolean
  /** Tam sayfa liste (İşlemler, hesap/kişi/kategori/bütçe/etiket/abonelik
   *  detayı). Telefonda liste kendi kutusunda değil, sayfayla birlikte kayar
   *  (kullanıcı geri bildirimi, Ara 2026: kutu içinde kaydırma sıkışık
   *  görünüyordu). Pencere/panel içindeki listeler vermez. */
  pageScroll?: boolean
  /** Sütun başlığına tıklayınca sıralama (rapor kategori penceresi; kullanıcı
   *  talebi, 19 Ara 2026). Yalnız sıkı tabloda (dense) — yürüyen bakiye ve gün
   *  başlığı olmadığı için sıra serbestçe değişebilir. Kolon seçiliyken gün
   *  gruplaması yerine düz liste; telefonda (kart düzeni, başlık yok) listenin
   *  üstünde aynı sütunlar için düğme şeridi. */
  sortableColumns?: boolean
}

export function TransactionList({
  transactions,
  layout = 'table',
  showAccount = true,
  emptyTitle = 'İşlem bulunamadı',
  emptyDescription = 'Filtrelerini değiştir veya yeni işlem ekle.',
  primaryAccountId,
  projectedIds,
  plannedTxs,
  sort = 'date-desc',
  selectable = false,
  selectedIds,
  onToggleSelect,
  onSelectMany,
  summary,
  heightClass = 'h-[calc(100dvh-220px)]',
  focusCategoryIds,
  framed = true,
  tableStyle: tableStyleProp,
  dense = false,
  pageScroll = false,
  sortableColumns = false,
}: Props) {
  // Uygulama genelinde TEK işlem listesi: masaüstünde çerçeveli tablo, stil
  // kullanıcının seçtiği Ekstre / Liste (İşlemler ve hesap detayıyla aynı).
  // Çağıran yalnız istisna için layout / framed / tableStyle verir.
  const [userTableStyle] = useAccountListStyle()
  const tableStyle: TxTableStyle = dense ? 'statement' : (tableStyleProp ?? userTableStyle)
  // Tablo düzeni 9 sütunlu ve en az ~900px geniştir; telefonda tutar sütunu
  // ekranın dışında kalıyordu. Mobilde her zaman kart düzeni gösterilir —
  // çağıran sayfa "table" dese bile (bkz. useIsMobile).
  const isMobile = useIsMobile()
  const view: 'cards' | 'table' = isMobile ? 'cards' : layout
  // Taksitli satırın rozetinde alımın toplamı (defterin tamamından; dönem
  // filtresi toplamı değiştirmemeli)
  const purchaseTotals = useInstallmentPurchaseTotals()
  const categories = useCategoryStore(s => s.categories)
  const accounts   = useAccountStore(s => s.accounts)
  const people     = usePeopleStore(s => s.people)
  const openModal  = useUIStore(s => s.openModal)
  const removeTx   = useTransactionStore(s => s.remove)
  const allTxs     = useTransactionStore(s => s.transactions)
  const crossWsPeers = useCrossWorkspacePeers(transactions)

  // O(1) lookup maps — replace per-row categories/accounts/people .find() scans.
  const catById    = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  // Rozet kategorisi: kategori odaklı listede bölünmüş satır açık kategoriyi
  // gösterir (bkz. focusedCategoryId); aksi halde tx.categoryId (en büyük pay).
  const catFor = (t: Transaction) => {
    const cid = focusedCategoryId(t, focusCategoryIds)
    return cid ? catById.get(cid) : undefined
  }
  const accById    = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const personById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])

  // Başlıktan sıralama: değerler satırda GÖRÜNEN değerlerdir (odaklı kategori,
  // bölünmüş satırda o kategorinin payı). Tutar ₺ karşılığıyla kıyaslanır.
  const sortColumns: Record<TxSortCol, ColumnSpec<Transaction>> = {
    date:   { value: t => t.date.slice(0, 10) },
    desc:   { value: t => t.description, text: true },
    acc:    { value: t => accById.get(t.accountId)?.name ?? null, text: true },
    cat:    { value: t => catFor(t)?.name ?? null, text: true },
    amount: { value: t => {
      const base = Math.abs(baseAmount(t))
      const share = focusCategoryIds ? focusedSplitShare(t, focusCategoryIds) : undefined
      return share === undefined || !t.amount ? base : base * Math.abs(share / t.amount)
    } },
  }
  const { sort: colSort } = useColumnSort<Transaction, TxSortCol>(
    sortableColumns ? transactions : EMPTY_TXS, sortColumns, { tiebreak: tieByDate },
  )
  const colCompare = sortableColumns ? colSort.compare : null

  const [showAllFuture, setShowAllFuture] = useState(false)
  const toggleAllFuture = useCallback(() => setShowAllFuture(v => !v), [])

  // Tek düz satır listesi. Gelecek tarihli işlemler (bugünden sonrası) her zaman
  // ayrı bir "Gelecek İşlemler" bölümünde, gerçekleşenlerle karışmadan gösterilir.
  // Her iki bölüm de seçili sıralamaya uyar (varsayılan: yeni → eski).
  const rows = useMemo<Row[]>(() => {
    // splitFuture: gün sınırı slice(0,10) ile — legacy tam-ISO datetime tarihli
    // bir satır ("2026-08-15T15:00") bugünün işlemiyken geleceğe düşmesin.
    // Gün kartı görünümü de aynı ayrımı paylaşır (views/shared).
    const todayStr = today()
    const { future: allFutureTxs, past: currentTxs } = splitFuture(transactions, todayStr)
    const horizon = futureHorizon(todayStr)
    const futureTxs = showAllFuture ? allFutureTxs : allFutureTxs.filter(t => t.date.slice(0, 10) <= horizon)
    const hiddenFuture = allFutureTxs.length - futureTxs.length
    const out: Row[] = []
    let dateIdx = 0

    const pushDateGrouped = (txs: Transaction[], future: boolean) => {
      const grouped = groupByDate(txs)
      const dates = [...grouped.keys()].sort((a, b) =>
        sort === 'date-asc' ? a.localeCompare(b) : b.localeCompare(a),
      )
      for (const date of dates) {
        if (tableStyle !== 'statement') out.push({ kind: 'header', date, dateIdx: dateIdx++, future })
        const day = sortDay(grouped.get(date)!)
        day.forEach((tx, i) => {
          out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === day.length - 1, future })
        })
      }
    }

    const pushAmountSorted = (txs: Transaction[], future: boolean) => {
      const sorted = [...txs].sort((a, b) => compareByAmount(a, b, sort))
      sorted.forEach((tx, i) => {
        out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === sorted.length - 1, future })
      })
    }

    const pushColumnSorted = (txs: Transaction[], future: boolean, compact?: boolean) => {
      const sorted = [...txs].sort(colCompare!)
      sorted.forEach((tx, i) => {
        out.push({ kind: 'tx', tx, isFirst: i === 0, isLast: i === sorted.length - 1, future, compact })
      })
    }

    const pushSection = (txs: Transaction[], future: boolean) => {
      if (colCompare) pushColumnSorted(txs, future)
      else if (sort === 'amount-desc' || sort === 'amount-asc') pushAmountSorted(txs, future)
      else pushDateGrouped(txs, future)
    }

    // Gelecek işlemler (tablo düzeni): gün gün ayrı adalara BÖLÜNMEZ — hepsi tek
    // bir kompakt konteynerde toplanır. Sıra aynı kuralı izler (tarihe göre gün
    // gün, gün içinde sortDay; ya da tutara göre), yalnızca gün etiketleri ve
    // ada kenarlıkları düşer. Tarih, satır içinde önek olarak görünür.
    const pushFutureCompact = (txs: Transaction[]) => {
      if (colCompare) { pushColumnSorted(txs, true, true); return }
      let flat: Transaction[]
      if (sort === 'amount-desc' || sort === 'amount-asc') {
        flat = [...txs].sort((a, b) => compareByAmount(a, b, sort))
      } else {
        const grouped = groupByDate(txs)
        const dates = [...grouped.keys()].sort((a, b) =>
          sort === 'date-asc' ? a.localeCompare(b) : b.localeCompare(a),
        )
        flat = dates.flatMap(d => sortDay(grouped.get(d)!))
      }
      flat.forEach((tx, i) => {
        out.push({
          kind:    'tx',
          tx,
          isFirst: i === 0,
          isLast:  i === flat.length - 1,
          future:  true,
          compact: true,
        })
      })
    }

    if (allFutureTxs.length > 0) {
      out.push({ kind: 'section', id: 'future', count: futureTxs.length, first: true, hidden: hiddenFuture })
      if (view === 'table') pushFutureCompact(futureTxs)
      else pushSection(futureTxs, true)
      if (currentTxs.length > 0) {
        out.push({ kind: 'section', id: 'past', count: currentTxs.length, first: false })
      }
    }
    pushSection(currentTxs, false)
    return out
  }, [transactions, sort, view, tableStyle, showAllFuture, colCompare])

  // İki satırlı listede gün başlığının sağındaki gün toplamı (hesaba etkisi)
  const dayFlow = useMemo(() => {
    const m = new Map<string, number>()
    if (tableStyle !== 'twoLine') return m
    for (const t of transactions) {
      // Çok hesaplı listede transfer günün harcamasına sayılmaz (para hesaplar
      // arasında yer değiştirir); hesap defterinde o hesabın çıkışı/girişidir.
      if (!primaryAccountId && t.type === 'transfer') continue
      const d = t.date.slice(0, 10)
      m.set(d, (m.get(d) ?? 0) + accountFlowMinor(t, primaryAccountId))
    }
    return m
  }, [tableStyle, transactions, primaryAccountId])

  // Güncel bakiye (yalnızca table layout) — hesaplama computeRunningBalanceEntries'te,
  // gün kartı görünümüyle ORTAK (aynı satır aynı bakiyeyi göstersin diye tek
  // doğruluk kaynağı).
  const runningBalances = useMemo(() => {
    if (view !== 'table') return new Map<string, RunningBalanceEntry>()

    const neededIds = primaryAccountId
      ? [primaryAccountId]
      : [...new Set(transactions.map(t => t.accountId))]

    // Planlanan satırlar defterde yok; verilirse defterin sonuna eklenip ileriye
    // dönük (projeksiyon) bakiye üretirler.
    const ledger = plannedTxs?.length ? [...allTxs, ...plannedTxs] : allTxs
    return computeRunningBalanceEntries(ledger, neededIds, accById)
  }, [view, primaryAccountId, transactions, allTxs, plannedTxs, accById])

  // Toplu seçim için uygun satırlar: planlanan (projected) işlemler düzenlenemez,
  // bu yüzden "tümünü seç" kapsamı dışında tutulur.
  const eligibleIds = useMemo(
    () => (selectable
      ? transactions.filter(t => !projectedIds?.has(t.id)).map(t => t.id)
      : []),
    [selectable, transactions, projectedIds],
  )
  const allSelected = eligibleIds.length > 0 && eligibleIds.every(id => selectedIds?.has(id))
  const someSelected = !allSelected && eligibleIds.some(id => selectedIds?.has(id))

  const parentRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  // Çerçeveli listede dikey kaydırma çubuğu sağda 8 px oluk kaplar. Satırların
  // sağ boşluğu bu kadar kısılır ki sol ve sağ boşluk eşit (8 px) kalsın.
  // Kaydırma yoksa ya da çubuk üstte süzülüyorsa (macOS) oluk 0, boşluk 8 px.
  const [gutter, setGutter] = useState(0)
  useEffect(() => {
    const el = parentRef.current
    if (!framed || !el) return
    const measure = () => {
      const cs = getComputedStyle(el)
      const borders = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)
      setGutter(Math.max(0, el.offsetWidth - el.clientWidth - borders))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [framed, view])
  const padR = framed ? Math.max(0, 8 - gutter) : 8
  // Ekstre / Liste düzeninde sütun sırası (başlık sürükle-bırak, tarayıcıda kalır)
  const [stmtCols, setStmtCols] = useColumnOrder<StmtCol>('statement', STMT_DEFAULT)
  const [twoCols, setTwoCols] = useColumnOrder<TwoCol>('twoLine', TWO_DEFAULT)
  const altVariant = tableStyle === 'twoLine' ? 'twoLine' : 'statement'
  const altOrder: readonly AltCol[] = altVariant === 'twoLine' ? twoCols : stmtCols
  const altCols: readonly AltCol[] = useMemo(
    () => dense
      ? (['date', 'desc', ...(showAccount ? ['acc'] as const : []), 'cat', 'amount'] as AltCol[])
      : visibleAltCols(altOrder, { showAccount, showBalance: !!primaryAccountId }),
    [dense, altOrder, showAccount, primaryAccountId],
  )
  const altIsDefault = altOrder.join() === (altVariant === 'twoLine' ? TWO_DEFAULT : STMT_DEFAULT).join()
  const reorderAlt = useCallback((from: AltCol, to: AltCol, after: boolean) => {
    if (altVariant === 'twoLine') setTwoCols(moveColumn(twoCols, from as TwoCol, to as TwoCol, after))
    else setStmtCols(moveColumn(stmtCols, from as StmtCol, to as StmtCol, after))
  }, [altVariant, twoCols, stmtCols, setTwoCols, setStmtCols])
  const resetAlt = useCallback(() => (altVariant === 'twoLine' ? setTwoCols(null) : setStmtCols(null)), [altVariant, setTwoCols, setStmtCols])
  // Telefonda tam sayfa liste pencereyle kayar: sanal satırlar pencere
  // kaydırmasına göre hesaplanır, listenin sayfadaki yeri (scrollMargin)
  // ölçülür. Masaüstü ve panel içi listeler kendi kutusunda kalır.
  const winMode = pageScroll && view === 'cards'
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  useEffect(() => {
    const el = listRef.current
    if (!winMode || !el) return
    // ResizeObserver ilk gözlemde de çağrılır; liste üstündeki içerik (özet,
    // filtreler) boy değiştirince yer yeniden ölçülür.
    const measure = () => setScrollMargin(Math.round(el.getBoundingClientRect().top + window.scrollY))
    const ro = new ResizeObserver(measure)
    ro.observe(document.body)
    ro.observe(el)
    return () => ro.disconnect()
  }, [winMode])
  const estimateSize = (i: number) => {
      const r = rows[i]
      if (r.kind === 'section') return 44
      if (r.kind === 'header')  return 52
      if (r.compact)            return 34
      if (dense && view === 'table') return 37
      return view === 'table' ? 64 : isMobile ? 64 : 60
  }
  const getItemKey = (i: number) => {
      const r = rows[i]
      if (r.kind === 'section') return `s:${r.id}`
      return r.kind === 'header' ? `h:${r.future ? 'f' : 'p'}:${r.date}` : `t:${r.tx.id}`
  }
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual; derleyici bu bileşeni atlar, bilinen ve zararsız
  const boxVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize,
    overscan: 12,
    getItemKey,
    enabled: !winMode,
    // Ekran genişliği değişince (masaüstü ↔ telefon) ölçüm render sırasında
    // gelip flushSync uyarısı düşürebiliyordu; pencere türündeki gibi kapalı.
    useFlushSync: false,
  })
  const windowVirtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize,
    overscan: 12,
    getItemKey,
    scrollMargin,
    enabled: winMode,
    // Pencere kaydırmasında flushSync, React render'ı sürerken çağrılıp konsola
    // uyarı düşüyordu; olağan zamanlama yeterli.
    useFlushSync: false,
  })
  // Kullanılan yöntemler (getVirtualItems, getTotalSize, measureElement,
  // scrollToIndex) iki türde aynı imzayı taşır.
  const virtualizer = (winMode ? windowVirtualizer : boxVirtualizer) as unknown as typeof boxVirtualizer
  // Pencere modunda satır başlangıcı sayfanın tepesinden ölçülür; liste
  // içindeki konuma çevirmek için listenin yeri çıkarılır.
  const startOffset = winMode ? scrollMargin : 0

  const scrollToRow = useCallback((i: number) => {
    // Liste sayfada aşağıda kalmış olabilir (hesap özeti üstte): önce listeyi
    // görünür yap, sonra satıra kaydır.
    parentRef.current?.scrollIntoView({ block: 'end' })
    virtualizer.scrollToIndex(i, { align: 'center' })
  }, [virtualizer])
  const focusedTxId = useFocusTxRow(primaryAccountId, rows, scrollToRow)

  if (transactions.length === 0) {
    return <EmptyState icon="↕" title={emptyTitle} description={emptyDescription} />
  }

  const virtualItems = virtualizer.getVirtualItems()

  // ── TABLE layout ─────────────────────────────────────────────────────────
  if (view === 'table') {
    // Tarih/bölüm ayraçlarını açıklama kolonunun içeriğiyle hizala: seçim kutusu
    // kolonu (varsa) + açıklama hücresinin sol padding'i (px-3 = 12px).
    const contentInsetLeft = (selectable ? SELECT_COL_W : 0) + 12
    // Tarih bazlı sıralamada satırlar "gün bloğu" adalarına gruplanır. Miktar
    // sıralamasında blok yoktur (başlık da basılmaz), satırlar sürekli akar.
    const dateGrouped = !colCompare && (sort === 'date-desc' || sort === 'date-asc')
    // Gün etiketini bloğun içindeki açıklama metniyle hizala:
    // mx-2 (8px) + sol kenarlık (1px) + açıklama hücresi px-3 (12px).
    const dayLabelInset = (selectable ? SELECT_COL_W : 0) + 8 + 1 + 12
    const tableMinW = (tableStyle !== 'ledger' ? altMinWidth(altVariant, altCols) : TABLE_MIN_W) + (selectable ? SELECT_COL_W : 0)
    return (
      // Katmanlı nötr: çerçeve zemini bloklardan bir kademe koyu, gün blokları
      // kart yüzeyinde ada gibi durur. Dark'ta mockup B değeri (#101010) —
      // #0a0a0a'dan bir tık açık, blok kontrastı daha yumuşak.
      // Sütun başlığı kaydırma alanının DIŞINDA durur: dikey kaydırma çubuğu
      // yalnız satırların yanında görünür, hiçbir tarayıcıda başlığa taşmaz
      // (kaydırma izi kısaltma hilesi Safari/Firefox'ta işlemiyordu). Yatay
      // kaydırmada başlık, satır alanının scrollLeft'iyle eşlenir; sağdaki
      // çubuk oluğu kadar iç boşluk sütunları satırlarla hizalı tutar.
      <div className={`${heightClass} flex flex-col overflow-hidden ${framed
        ? 'rounded-3xl border border-border bg-card'
        : 'mx-6 my-3 rounded-xl border border-border/70 bg-background dark:bg-[#101010]'}`}>
          {/* Özet şeridi — sütun başlığının hemen üstünde, aynı çerçevenin parçası. */}
          {summary && (
            <div className="flex-shrink-0 bg-card border-b border-border">{summary}</div>
          )}

          <div ref={headRef} className={`flex-shrink-0 overflow-hidden ${framed ? 'bg-card' : 'border-b border-border bg-background dark:bg-[#101010]'}`} style={{ paddingRight: gutter }}>
           <div style={{ minWidth: tableMinW }}>
            <div className={`grid items-center ${framed ? 'h-[49px] ml-2 border-b border-border' : 'h-12 px-2'}`} style={{ marginRight: framed ? padR : undefined, gridTemplateColumns: tableStyle !== 'ledger' ? altGridTemplate(altVariant, altCols, selectable) : colsFor(selectable) }}>
              {(() => {
                const selectAll = selectable ? (
                  <div className="flex items-center justify-center">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={() => onSelectMany?.(eligibleIds, !allSelected)}
                      disabled={eligibleIds.length === 0}
                      aria-label="Tümünü seç"
                    />
                  </div>
                ) : null
                if (tableStyle !== 'ledger') {
                  return <AltHeader variant={altVariant} cols={altCols} onReorder={reorderAlt} onReset={resetAlt} isDefault={altIsDefault} selectAll={selectAll} locked={dense} sort={sortableColumns && dense ? colSort : undefined} />
                }
                return (
                  <>
                    {selectAll}
                    {['Açıklama', 'Hesap', 'Alıcı', 'Aile Üyesi', 'Kategori', 'Miktar', 'Güncel Bakiye', ''].map((h, i) => (
                      <div
                        key={i}
                        className={[
                          'text-xs font-medium text-muted-foreground/70 select-none',
                          h === 'Açıklama' ? 'px-3' : ['Miktar', 'Güncel Bakiye'].includes(h) ? 'px-3 text-right' : 'px-2',
                        ].join(' ')}
                      >
                        {h}
                      </div>
                    ))}
                  </>
                )
              })()}
            </div>
          </div>

          </div>

          <div
            ref={parentRef}
            onScroll={e => { if (headRef.current) headRef.current.scrollLeft = e.currentTarget.scrollLeft }}
            className={`flex-1 min-h-0 overflow-auto ${framed ? 'frame-scroll frame-scroll-body' : ''}`}
          >
           <div style={{ minWidth: tableMinW }}>
          {/* Virtualized rows — kart içinde tam genişlik, hücre padding'i inset verir */}
          <div>
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
              {virtualItems.map(vi => {
                const row = rows[vi.index]
                return (
                  <div
                    key={vi.key}
                    data-index={vi.index}
                    ref={virtualizer.measureElement}
                    style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start}px)` }}
                  >
                    {row.kind === 'section' ? (
                      <div style={{ paddingLeft: contentInsetLeft, paddingRight: padR + 4 }}><SectionBanner id={row.id} count={row.count} topClass={row.first ? 'pt-1' : 'pt-4'} hidden={row.hidden} expanded={showAllFuture} onToggle={toggleAllFuture} /></div>
                    ) : row.kind === 'header' && tableStyle === 'twoLine' ? (
                      <div className={`pl-2 ${row.dateIdx > 0 ? 'pt-5 pb-1.5' : 'pt-2 pb-1.5'}`} style={{ paddingRight: padR }}>
                        {/* Satırlarla aynı ızgara: günün toplamı, Tutar sütunu nereye
                            taşınırsa onun altında durur. */}
                        <div className="grid items-baseline" style={{ gridTemplateColumns: altGridTemplate('twoLine', altCols, selectable) }}>
                          {(() => {
                            const off = selectable ? 1 : 0
                            const ai = altCols.indexOf('amount')
                            const flowDay = dayFlow.get(row.date.slice(0, 10))
                            return (
                              <>
                                <div className="pl-1" style={{ gridRow: 1, gridColumn: `${off + (ai === 0 ? 2 : 1)} / -1` }}>
                                  <DayLabel date={row.date} future={row.future} />
                                </div>
                                {flowDay !== undefined && (
                                  <span className="px-3 text-right text-xs font-medium tabular-nums text-muted-foreground" style={{ gridRow: 1, gridColumn: off + ai + 1 }}>
                                    {flowDay > 0 ? '+' : '−'}{formatCurrency(Math.abs(flowDay) / 100, accById.get(primaryAccountId ?? '')?.currency)}
                                  </span>
                                )}
                              </>
                            )
                          })()}
                        </div>
                      </div>
                    ) : row.kind === 'header' ? (
                      <div className={row.dateIdx > 0 ? 'pt-5 pb-2' : 'pt-2 pb-2'} style={{ paddingLeft: dayLabelInset, paddingRight: 12 }}><DayLabel date={row.date} future={row.future} /></div>
                    ) : tableStyle !== 'ledger' ? (
                      <div className={dense ? 'pl-2 border-b border-border/50' : 'pl-2 py-0.5'} style={{ paddingRight: padR }}>
                        <AltTxRow
                          dense={dense}
                          variant={tableStyle}
                          cols={altCols}
                          tx={row.tx}
                          primaryAccountId={primaryAccountId}
                          purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                          future={row.future}
                          cat={catFor(row.tx)}
                          account={accById.get(row.tx.accountId)}
                          toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                          focused={focusedTxId === row.tx.id}
                          recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                          balanceAfter={runningBalances.get(row.tx.id)?.balance}
                          balanceCurrency={accById.get(runningBalances.get(row.tx.id)?.accountId ?? '')?.currency}
                          projected={projectedIds?.has(row.tx.id)}
                          openModal={openModal}
                          removeTx={removeTx}
                          selectable={selectable}
                          selected={selectedIds?.has(row.tx.id)}
                          onToggleSelect={onToggleSelect}
                        />
                      </div>
                    ) : (
                      <TableTxRow
                        tx={row.tx}
                        purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                        future={row.future}
                        compact={row.compact}
                        focusCategoryIds={focusCategoryIds}
                        grouped={row.compact ? true : dateGrouped}
                        isFirst={row.isFirst}
                        isLast={row.isLast}
                        cat={catFor(row.tx)}
                        account={accById.get(row.tx.accountId)}
                        toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                        crossWs={crossWsPeers.get(row.tx.id)}
                        focused={focusedTxId === row.tx.id}
                        recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                        family={row.tx.familyMemberId ? personById.get(row.tx.familyMemberId) : undefined}
                        balanceAfter={runningBalances.get(row.tx.id)?.balance}
                        balanceCurrency={accById.get(runningBalances.get(row.tx.id)?.accountId ?? '')?.currency}
                        projected={projectedIds?.has(row.tx.id)}
                        openModal={openModal}
                        removeTx={removeTx}
                        selectable={selectable}
                        selected={selectedIds?.has(row.tx.id)}
                        onToggleSelect={onToggleSelect}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
           </div>
          </div>
      </div>
    )
  }

  // ── CARDS layout (compact minimal) ────────────────────────────────────────
  return (
    <div ref={parentRef} className={`${winMode ? '' : `${heightClass} overflow-y-auto`} ${framed ? 'frame-scroll rounded-3xl border border-border bg-card' : ''}`}>
      {/* Özet şeridi (gelir/gider/transfer) tablo düzeninde sütun başlığının
          üstünde duruyor; kart düzeninde listenin başında kalır — mobilde de
          dönemin toplamları görünsün diye. */}
      {summary && <div className="mx-4 mt-2 rounded-xl border border-border bg-card">{summary}</div>}
      {/* Telefonda sütun başlığı yok: aynı sıralama sütunları düğme şeridinde. */}
      {sortableColumns && (
        <div role="group" aria-label="Sırala" className="group/head flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 text-xs font-medium text-muted-foreground/70">
          <span>Sırala:</span>
          {TX_SORT_COLS.filter(c => c !== 'acc' || showAccount).map(c => (
            <span key={c} className={colSort.active?.id === c ? 'text-foreground' : ''}>
              <SortButton id={c} sort={colSort}>{COL_DEFS.statement[c]!.label}</SortButton>
            </span>
          ))}
        </div>
      )}
      {/* Mobilde alt menü (56px + güvenli alan) ve hızlı ekleme düğmesi listenin
          üstünde durur; son satırlar onların altında kalmasın. */}
      <div className={framed ? 'px-2 py-2' : 'px-4 py-2 pb-28 lg:pb-2'}>
        <div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {virtualItems.map(vi => {
            const row = rows[vi.index]
            return (
              <div
                key={vi.key}
                data-index={vi.index}
                ref={virtualizer.measureElement}
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start - startOffset}px)` }}
              >
                {row.kind === 'section' ? (
                  <SectionBanner id={row.id} count={row.count} topClass={row.first ? 'pt-1' : 'pt-5'} hidden={row.hidden} expanded={showAllFuture} onToggle={toggleAllFuture} />
                ) : row.kind === 'header' ? (
                  <DateSeparator date={row.date} topClass={row.dateIdx > 0 ? 'pt-5 pb-2.5' : 'pt-2 pb-2.5'} future={row.future} />
                ) : (
                  <CardTxRow
                    tx={row.tx}
                    purchaseTotal={row.tx.installGroupId ? purchaseTotals.get(row.tx.installGroupId) : undefined}
                    future={row.future}
                    cat={catFor(row.tx)}
                    account={accById.get(row.tx.accountId)}
                    toAccount={row.tx.toAccountId ? accById.get(row.tx.toAccountId) : undefined}
                    crossWs={crossWsPeers.get(row.tx.id)}
                    focused={focusedTxId === row.tx.id}
                    recipient={row.tx.recipientId ? personById.get(row.tx.recipientId) : undefined}
                    family={row.tx.familyMemberId ? personById.get(row.tx.familyMemberId) : undefined}
                    showAccount={showAccount}
                    projected={projectedIds?.has(row.tx.id)}
                    openModal={openModal}
                    removeTx={removeTx}
                    focusCategoryIds={focusCategoryIds}
                    mobile={isMobile}
                    hideTags={dense}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
