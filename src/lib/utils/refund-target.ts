import type { CategorySplit, Transaction } from '@/types'
import { toMinor, toMajor } from '@/lib/utils/money'
import { groupCategorySplits } from '@/lib/utils/installments'

/* ── "İade İşle": iadenin bağlanacağı kayıt ve sınırı ──────────────────────
   Taksitli alımda banka tutarın TAMAMINI tek seferde iade eder (taksitli iade
   bölünmez, tek kayıt olarak girilir). Bu yüzden bir taksit satırından açılan
   İade İşle grubun toplamı üzerinden çalışır:
   • iade 1. taksite bağlanır (ekstreden gelen iade de oraya bağlanır),
   • "Tam iade" grubun toplamından önceki iadeleri düşer,
   • sınır grup düzeyindedir: grubun HERHANGİ bir taksitine bağlı iadeler
     sayılır. Eskiden satır başına ayrı hesaplandığı için 6.000 TL'lik alımın
     3. taksitinde "Tam iade" yalnız 1.000 TL iade ediyor, her satırdan ayrı
     iade girilerek alım tutarından fazlası iade edilebiliyordu,
   • toplamlar kuruş üzerinden (toMinor) yapılır.
   Tekil alımda aynı kurallar o satır için geçerlidir. */

export interface RefundTarget {
  /** İadenin refundOfId'si (taksitli alımda 1. taksit) */
  anchor: Transaction
  /** Alımın toplamı (büyüklük) */
  total: number
  /** Daha önce iade edilen (büyüklük) */
  refunded: number
  /** Kalan iade edilebilir (büyüklük, en az 0) */
  remaining: number
  /** Taksit sayısı; tekil alımda 0 */
  installments: number
  /** Toplam üzerinden kategori payları (bölünmüş alımda), yoksa undefined */
  splits?: CategorySplit[]
}

export function refundTarget(original: Transaction, transactions: readonly Transaction[]): RefundTarget {
  const live = transactions.filter(t => !t.deleted_at)
  const group = original.isInstallment && original.installGroupId
    ? live
        .filter(t => t.installGroupId === original.installGroupId)
        .sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0))
    : []
  const rows = group.length ? group : [original]
  const anchor = rows[0]
  const ids = new Set(rows.map(t => t.id))
  const totalMinor = rows.reduce((s, t) => s + Math.abs(toMinor(t.amount)), 0)
  const refundedMinor = live
    .filter(t => t.refundOfId && ids.has(t.refundOfId))
    .reduce((s, t) => s + Math.abs(toMinor(t.amount)), 0)
  const splits = rows.length > 1 ? groupCategorySplits(anchor, rows) : anchor.categorySplits
  return {
    anchor,
    total:        toMajor(totalMinor),
    refunded:     toMajor(refundedMinor),
    remaining:    toMajor(Math.max(0, totalMinor - refundedMinor)),
    installments: group.length,
    splits:       splits && splits.length > 1 ? splits : undefined,
  }
}
