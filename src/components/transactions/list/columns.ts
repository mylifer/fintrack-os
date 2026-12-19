import { type CrossWsPeer } from '@/components/transactions/useCrossWorkspacePeers'

/* CSS grid template columns for table layout.

   "Alıcı Hesap" ayrı bir sütun DEĞİL: yalnız transferlerde (ve alanlar arası
   transfer bacaklarında) doluydu, geri kalan her satırda "—" olarak yer
   kaplıyordu. Hedef hesap artık Hesap sütununda okun sağında duruyor
   ("Garanti → Ziraat"); kazanılan yer açıklamaya veriliyor, çünkü asıl
   kırpılan alan oydu. */
export const TABLE_COLS = 'minmax(240px,2.6fr) minmax(140px,1.4fr) minmax(92px,0.85fr) minmax(92px,0.85fr) minmax(92px,0.85fr) minmax(108px,0.95fr) minmax(112px,1fr) 76px'
export const TABLE_MIN_W = 240 + 140 + 92 + 92 + 92 + 108 + 112 + 76 + 24
// Toplu seçim etkinken satırların/başlığın soluna eklenen onay kutusu sütunu.
export const SELECT_COL = '32px '
export const SELECT_COL_W = 32
export const colsFor = (selectable: boolean) => (selectable ? SELECT_COL + TABLE_COLS : TABLE_COLS)

export type MetaItem = { text: string; href?: string; crossWs?: CrossWsPeer }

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
export const TX_SORT_COLS: readonly TxSortCol[] = ['date', 'desc', 'acc', 'cat', 'amount']
export function isTxSortCol(c: string): c is TxSortCol {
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
export type ColDef = { label: string; width: string; minW: number; align: 'left' | 'right'; headPad: string }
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
export const ACTIONS_W = 76
export function altGridTemplate(variant: 'statement' | 'twoLine', cols: readonly AltCol[], selectable?: boolean) {
  return (selectable ? SELECT_COL : '') + cols.map(c => COL_DEFS[variant][c]!.width).join(' ') + ` ${ACTIONS_W}px`
}
export function altMinWidth(variant: 'statement' | 'twoLine', cols: readonly AltCol[]) {
  return cols.reduce((s, c) => s + COL_DEFS[variant][c]!.minW, 0) + ACTIONS_W + 24
}
