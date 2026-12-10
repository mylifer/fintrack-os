import type { InvestmentAsset, InvestmentTransaction } from '@/types'

/* ── Satılabilir miktar ──────────────────────────────────────────────────────
   Adetler ondalık toplamayla birikir: 0,7 + 0,1 alım elde 0,7999999999999999
   bırakır. "Tümünü sat" 0,8 yazar ve düz `>` karşılaştırması kaydı kapatırdı.
   Karşılaştırmalar bu yüzden adedin büyüklüğüne göre küçük bir payla yapılır. */

/** Adet karşılaştırma payı: 1'e kadar mutlak, üstünde göreli (büyük pay
 *  sayılarında ondalık hata da büyür). */
export function qtyTolerance(max: number): number {
  return 1e-9 * Math.max(1, Math.abs(max))
}

/** `qty` satılabilir `max`'ı GERÇEKTEN aşıyor mu (ondalık gürültü sayılmaz). */
export function exceedsQty(qty: number, max: number): boolean {
  return qty > max + qtyTolerance(max)
}

/* ── Zaman çizelgesi: geriye tarihli satış ──────────────────────────────────
   Satış sınırı BUGÜNKÜ eldeki miktar değil, satış ANINDAKİ miktardır; ayrıca
   yeni satış sonraki satışları eksiye düşürmemelidir (denetim #3: Ocak 10 gr +
   Mart 10 gr alımda 1 Şubat'a 15 gr satış kabul ediliyor, kalan 10 gr
   görünüyordu). Miktar modeli computeHoldings ile aynı: sıralama (tarih,
   createdAt), satış eldekinden fazlaysa 0'a kırpılır. */

export type TimelineTx = Pick<InvestmentTransaction, 'id' | 'type' | 'asset' | 'quantity' | 'date' | 'createdAt'>

const byTime = (a: TimelineTx, b: TimelineTx) =>
  a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)

/** `at` anına eklenecek satış için: o anda elde olan (`held`) ve sonraki hiçbir
 *  satışı aşıma düşürmeden satılabilecek en çok miktar (`max`). */
export function sellLimitAt(
  transactions: readonly TimelineTx[],
  asset: InvestmentAsset,
  at: { date: string; createdAt: string },
  excludeId?: string,
): { held: number; max: number } {
  let q = 0
  let held: number | null = null
  let min = Infinity
  for (const tx of transactions.filter(t => t.asset === asset && t.id !== excludeId).sort(byTime)) {
    if (held === null && (tx.date > at.date || (tx.date === at.date && tx.createdAt >= at.createdAt))) {
      held = q
      min = q
    }
    if (tx.type === 'buy') q += tx.quantity
    else q = Math.max(0, q - tx.quantity)
    if (held !== null && tx.type === 'sell') min = Math.min(min, q)
  }
  if (held === null) { held = q; min = q }
  return { held, max: Math.max(0, Math.min(held, min)) }
}

/** Satış başına aşım (satılan − o anda elde olan); aşımsız satış listede yok. */
export function oversoldSales(transactions: readonly TimelineTx[], asset: InvestmentAsset): Map<string, number> {
  const out = new Map<string, number>()
  let q = 0
  for (const tx of transactions.filter(t => t.asset === asset).sort(byTime)) {
    if (tx.type === 'buy') { q += tx.quantity; continue }
    if (exceedsQty(tx.quantity, q)) out.set(tx.id, tx.quantity - q)
    q = Math.max(0, q - tx.quantity)
  }
  return out
}

export interface OversellProblem {
  /** Aşıma düşen (ya da aşımı büyüyen) ilk satış */
  sale: TimelineTx
  /** O satış anında elde olan miktar */
  held: number
}

/** Değişiklik (before → after) bir satışı aşıma düşürüyor ya da aşımını
 *  büyütüyorsa ilk böyle satışı döndürür. Eski veride zaten var olan aşım
 *  tek başına engel değildir — kullanıcı onu düzeltebilsin. */
export function findNewOversell(
  before: readonly TimelineTx[],
  after: readonly TimelineTx[],
  assets: Iterable<InvestmentAsset>,
): OversellProblem | null {
  let first: OversellProblem | null = null
  for (const asset of new Set(assets)) {
    const was = oversoldSales(before, asset)
    const now = oversoldSales(after, asset)
    for (const [id, deficit] of now) {
      if (deficit <= (was.get(id) ?? 0) + qtyTolerance(deficit)) continue
      const sale = after.find(t => t.id === id)!
      if (!first || byTime(sale, first.sale) < 0) {
        first = { sale, held: Math.max(0, sale.quantity - deficit) }
      }
    }
  }
  return first
}
