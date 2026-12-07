import { cashFlowsOf, periodPnl, type CashFlow } from '@/lib/utils/period-pnl'
import type { InvestmentAsset, InvestmentTransaction } from '@/types'

/* ── Yatırımlarda dönem getirisi ─────────────────────────────────────────────
 * Sayfanın dönem filtresi (Günlük/Haftalık/Aylık/Yıllık + ay gezintisi, özel
 * aralık) seçilince varlık başına ve toplamda:
 *
 *   dönem K/Z  = dönem sonu değer − dönem başı değer − dönem içi alımlar
 *                + dönem içi satışlar
 *   dönem K/Z% = Modified Dietz (lib/utils/period-pnl — grafiklerle aynı):
 *                dönem ortasında yatırılan para yarım dönem sermaye sayılır
 *
 * Yani dönem içinde para yatırmak/çekmek "kazanç" sayılmaz; yalnız fiyat
 * hareketi ve satışların gerçekleşen kârı sayılır. Dönem başı değer, dönem
 * BAŞLAMADAN önceki son kapanışla; dönem sonu, dönem bugüne uzanıyorsa canlı
 * fiyatla, geçmişte bittiyse `to` gününe kadarki son kapanışla ölçülür.
 * Maliyet ortalama maliyet yöntemiyle (computeHoldings ile aynı) yürür.
 * "Tüm Zamanlar"da bu hesap kullanılmaz: sayfa eski tanımını (değer − maliyet)
 * gösterir.
 * ------------------------------------------------------------------------- */

export interface AssetPeriodStats {
  asset: InvestmentAsset
  qtyStart: number
  qtyEnd: number
  valueStart: number
  valueEnd: number
  /** Dönem sonundaki birim fiyat (yoksa 0). */
  priceEnd: number
  /** Dönem sonundaki maliyet bazı (ortalama maliyet). */
  costEnd: number
  buys: number
  sells: number
  /** Dönem içi alım (+) / satış (−) akışları — toplam yüzdesi için. */
  flows: CashFlow[]
  pnl: number
  /** null: bölünecek taban yok. */
  pnlPct: number | null
}

export interface PeriodPriceSource {
  /** Dönem başı birim fiyatı: `from`'dan önceki son kapanış. undefined = bilinmiyor. */
  start: number | undefined
  /** Dönem sonu birim fiyatı. undefined = bilinmiyor. */
  end: number | undefined
}

/** Tek varlığın dönem istatistiği. Fiyat gerekip de bilinmiyorsa null. */
export function assetPeriodStats(
  asset: InvestmentAsset,
  transactions: readonly InvestmentTransaction[],
  from: string,
  to: string,
  price: PeriodPriceSource,
  /** Dönemin ölçüldüğü son gün: geçmiş dönemde `to`, süren dönemde bugün. */
  endDate: string = to,
): AssetPeriodStats | null {
  const txs = transactions
    .filter(t => t.asset === asset && t.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  if (!txs.length) return null

  let qty = 0, cost = 0, qtyStart = 0, buys = 0, sells = 0
  for (const tx of txs) {
    if (tx.type === 'buy') {
      cost += tx.quantity * tx.pricePerUnit
      qty  += tx.quantity
    } else {
      const avg = qty > 0 ? cost / qty : 0
      qty  = Math.max(0, qty - tx.quantity)
      cost = qty * avg
    }
    if (tx.date < from) qtyStart = qty
    else if (tx.type === 'buy') buys  += tx.quantity * tx.pricePerUnit
    else                        sells += tx.quantity * tx.pricePerUnit
  }

  const held = (q: number) => q > 1e-9
  // Dönemde hiç pozisyon ve hareket yoksa dönemle ilgisi yok
  if (!held(qtyStart) && !held(qty) && buys === 0 && sells === 0) return null
  if (held(qtyStart) && price.start === undefined) return null
  if (held(qty) && price.end === undefined) return null

  const valueStart = held(qtyStart) ? qtyStart * price.start! : 0
  const valueEnd   = held(qty) ? qty * price.end! : 0
  const flows = cashFlowsOf(txs.filter(t => t.date >= from))
  const { pnl, pct } = periodPnl({ startDate: dayBefore(from), startValue: valueStart, endDate, endValue: valueEnd, flows })
  return {
    asset,
    qtyStart,
    qtyEnd: held(qty) ? qty : 0,
    valueStart,
    valueEnd,
    priceEnd: price.end ?? 0,
    costEnd: held(qty) ? cost : 0,
    buys,
    sells,
    flows,
    pnl,
    pnlPct: pct,
  }
}

/** Artan sıralı seride `date` gününe kadarki (dahil) son fiyat. */
export function lastPriceOnOrBefore(points: readonly { date: string; price: number }[], date: string): number | undefined {
  let out: number | undefined
  for (const p of points) {
    if (p.date > date) break
    out = p.price
  }
  return out
}

/** Gün öncesi ISO tarih (yerel takvim; saat dilimi kaymasız). */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d - 1))
  return t.toISOString().slice(0, 10)
}
