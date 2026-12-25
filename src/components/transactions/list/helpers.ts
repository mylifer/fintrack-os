import { assetLabel } from '@/store/investment.store'
import { formatCurrency } from '@/lib/utils/currency'
import type { Transaction, ModalType, ModalPayload, InvestmentTransaction } from '@/types'

export type OpenModal = (type: NonNullable<ModalType>, payload?: ModalPayload) => void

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

// Günlük işlemleri kararlı bir sırayla dizer (kronolojik + yatırım rank + taksit).
// Artık render başına değil, tek seferlik `rows` memo'sunda çağrılır.
export function sortDay(dayTxs: Transaction[]) {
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

/** Gelecek işlemlerin varsayılan olarak gösterildiği pencere (gün). Daha
 *  ötesi "Tümünü göster" ile açılır; uzun bir plan listesi gerçekleşen
 *  işlemleri ekranın altına itmesin (kullanıcı geri bildirimi, Ara 2026). */
export const FUTURE_WINDOW_DAYS = 30

export function futureHorizon(todayStr: string): string {
  const [y, m, d] = todayStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + FUTURE_WINDOW_DAYS)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}
