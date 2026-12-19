import type { Account, Category, CategorySplit, Person, Transaction, TransactionRule } from '@/types'
import type { ParsedStatement } from './statement'

/* Ekstre içe aktarma planının türleri (classify.ts'ten ayrıldı). */

export type RowStatus = 'review' | 'new' | 'exists' | 'info'

export type RowKind =
  | 'purchase' | 'installment-new' | 'installment' | 'installment-missing' | 'installment-lump-dup'
  | 'opening' | 'lump' | 'payment' | 'fee' | 'refund' | 'bonus'
  | 'net-zero' | 'cancel' | 'amount-diff' | 'possible-dup' | 'unknown' | 'orphan'
  // vadesiz hesap dökümü
  | 'income' | 'transfer-in' | 'transfer-out' | 'interest' | 'tax' | 'internal' | 'investment' | 'untracked'

/** Yazılacak bir işlemin taslağı. Kimlik `idSeed`ten türetilir. */
export interface DraftTx {
  type: 'expense' | 'income' | 'transfer'
  /** expense: + harcama, − iade · income: + · transfer: + */
  amount: number
  date: string
  description: string
  merchant?: string
  recipientId?: string | null
  /** Onayda oluşturulacak yeni alıcının adı (recipientId yerine) */
  newRecipient?: string
  categoryId?: string
  /** Çoklu kategori payları (büyüklük; toplamı kaydın tutarı). Yalnız satır
   *  düzenlemesinden gelir; kayıtta her işlemin tutarına ve işaretine göre yazılır. */
  categorySplits?: CategorySplit[]
  familyMemberId?: string | null
  tags?: string[]
  notes?: string
  refundOfId?: string
  /** Hesaba GELEN transferin kaynak hesabı (karta ödeme, vadesize giriş) */
  fromAccountId?: string
  /** Hesaba GELEN transferin kaynağı başka çalışma alanındaki bir hesap
   *  (fromAccountId yerine): kayıtta o alanda çıkış, bu hesapta giriş yazılır */
  fromWs?: CrossWsSource
  /** Hesaptan GİDEN transferin hedef hesabı (vadesizden kart ödemesi vb.) */
  toAccountId?: string
  /** Taksitli grup: her taksitin tutarı ve tarihi */
  installments?: { amounts: number[]; dates: string[] }
  /** Var olan bir taksit grubunun eksik tek taksiti */
  installmentOf?: { groupId: string; index: number; count: number }
  idSeed: string
  /** Onay ekranında açıklama/alıcı/kategori değiştirilebilir mi */
  editable: boolean
  /** "Var olan alıcıyla gir": alıcı seçilmeden kayıt yapılmaz */
  needsRecipient?: boolean
  /** "İade, alıma bağla": bağlanacak alım seçilmeden kayıt yapılmaz */
  needsRefundOf?: boolean
  /** Sınıflandırıcının değil kullanıcının kurduğu kayıt ("elle gir" seçenekleri,
   *  bkz. manual-options.ts): transferin hedefi onay ekranında seçilir */
  manual?: true
  /** Giden elle transferin hedef türü: hesap (toAccountId), bu alandaki bir
   *  borç (debtId) ya da başka çalışma alanı (crossWs) */
  transferMode?: TransferMode
  /** Giden transfer bu alandaki bir borcu öder (toAccountId yok; borçlar
   *  sayfasındaki "Ödeme Yap" biçimi) */
  debtId?: string
  /** Giden transfer başka çalışma alanındaki bir hesaba gider; debtId verilirse
   *  para o hesaptan aynı alandaki borca ödenir (addCrossWorkspaceTransfer biçimi) */
  crossWs?: CrossWsTarget
}

export type TransferMode = 'account' | 'debt' | 'workspace'

export interface CrossWsSource {
  workspaceId: string
  /** Paranın çıktığı o alandaki TL hesap */
  accountId?: string
}

export interface CrossWsTarget {
  workspaceId: string
  /** Paranın gireceği (borç ödemesinde: ödemenin geçeceği) hedef alan hesabı */
  accountId?: string
  /** true: para hedef hesaptan o alandaki bir borca ödenir */
  payDebt?: boolean
  debtId?: string
}

/** İadenin bağlanabileceği bir alım (sistemdeki gider kaydı) */
export interface RefundCandidate {
  txId: string
  title: string
  date: string
  amount: number
  /** Alıcının adı (varsa) */
  who?: string
  /** Tutar iadeyle birebir aynı */
  exact: boolean
  /** Alım bu ekstrede (henüz sistemde değil; bu onayla girilecek) */
  fromStatement?: boolean
  /** Seçilince satıra uygulanan düzenleme (açıklama, alıcı, kategori alımdan gelir) */
  patch: { refundOfId: string; description: string; recipientId: string | null; categoryId?: string; familyMemberId: string | null; tags: string[]; linkFill: true }
}

export type Action =
  | { type: 'create'; draft: DraftTx }
  | { type: 'delete'; txIds: string[] }
  /** `refundLinkFromEdit`: bağlanacak alım onay ekranında seçilir (RowEdit.refundOfId);
   *  seçilen alımın bağlantısı ve açıklama/alıcı/kategorisi kayda yazılır */
  | { type: 'patch'; txId: string; patch: Partial<Transaction>; refundLinkFromEdit?: true }

export interface RowOption {
  key: string
  label: string
  actions: Action[]
}

/** Seçeneklerin ekrandaki sırası (indeksler): "Girme" hep en sonda */
export function optionDisplayOrder(options: readonly RowOption[]): number[] {
  const idx = options.map((_, i) => i)
  return [...idx.filter(i => options[i].key !== 'skip'), ...idx.filter(i => options[i].key === 'skip')]
}

export interface PlanRow {
  key: string
  /** Ekstre satır indeksleri (ters kontrol satırında boş) */
  lines: number[]
  status: RowStatus
  kind: RowKind
  date: string
  /** Kart borcuna etkisi (+ borç, − alacak); bonus satırında null */
  amount: number | null
  bonus: number | null
  title: string
  raw: string
  recipientId?: string
  recipientName?: string
  newRecipient?: boolean
  categoryId?: string
  categoryGuess?: boolean
  installment?: { index: number; count: number; total: number }
  foreign?: { amount: number; currency: string } | null
  /** Sistemdeki karşılık(lar) */
  match?: { txIds: string[]; text: string }
  /** Neden bu karar — kullanıcıya gösterilir */
  reason: string
  /** Karar gereken satırın kısa sorunu */
  issue?: string
  note?: string
  options: RowOption[]
  /** İade satırı: bağlanabilecek alımlar. `candidates` aynı işyeri/alıcı, `more` bu
   *  karttaki diğer alımlar (son 12 ay, iadeden küçük olmayan) */
  refundLink?: { candidates: RefundCandidate[]; more: RefundCandidate[] }
  /** Önerilen seçenek (review'da da gösterilir) */
  recommended: number | null
  /** review dışındaki satırlarda seçili seçenek; review'da kullanıcı seçer */
  defaultOption: number | null
  /** Her durumda uygulanan yan etkiler: onaylama, merchant öğrenimi */
  sideEffects: Action[]
  /** Yüklemeler arası sabit anahtar ("girme" kararlarını hatırlamak için) */
  stableKey: string
}

export interface ImportPlan {
  rows: PlanRow[]
  blockers: string[]
  periodStart: string
  openingDate: string | null
  matchedLines: number
  totalLines: number
}

export interface PlanInput {
  statement: ParsedStatement
  account: Pick<Account, 'id' | 'name' | 'currency' | 'createdAt' | 'type'>
  accounts: readonly Pick<Account, 'id' | 'name' | 'type' | 'isArchived'>[]
  /** Aktif çalışma alanının canlı işlemleri (tüm hesaplar) */
  transactions: readonly Transaction[]
  people: readonly Person[]
  categories: readonly Category[]
  todayStr: string
  /** Daha önce "girme" kararı verilmiş satırların stableKey'leri (bu cihazda) */
  skipped?: ReadonlySet<string>
  /** Kullanıcının işlem kuralları (0025): öğrenilmiş öneriden ÖNCE uygulanır — bkz. user-rules.ts */
  rules?: readonly TransactionRule[]
  /** BU hesabın daha önce yüklenmiş ekstrelerinden girilmiş kayıtlar (taslakların
   *  createdTxIds'i). Bankanın tarihini taşırlar: yalnız aynı günde eşleşirler,
   *  tarihi farklıysa ayrı işlemdir. Başka hesabın ekstresinden gelen kayıt
   *  (karttan girilmiş transfer gibi) burada değildir: o hesabın tarihini taşır. */
  importedTxIds?: ReadonlySet<string>
}
