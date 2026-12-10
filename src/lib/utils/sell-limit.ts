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
