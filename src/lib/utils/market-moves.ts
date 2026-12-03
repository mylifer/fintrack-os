import type { InvestmentAsset } from '@/types'
import { isTefasAsset } from '@/lib/tefas'
import { isMarketAsset, marketKind } from '@/lib/market'

/* ── Günün fiyat/kur hareketi: hangi varlıktan geldi? ────────────────────────
   Net varlık grafiğinde günün değişimi kalemlere ayrılır (gelir, gider,
   portföye giriş/çıkış). Geriye kalan — elde TUTULAN pozisyonların o günkü
   fiyat ve kur oynaması — tek bir "Piyasa/kur hareketi" satırıyla
   gösteriliyordu: "neyin oynadığı" görünmüyordu.

   Bu modül varlık başına hesaplanmış hareketleri okunur satırlara indirir.
   Gruplama türe göre: altın kendi içinde, her döviz ayrı (dolar ile euro aynı
   satıra girmemeli), fon / hisse / kripto kendi içlerinde. Grupta tek varlık
   varsa adı parantezde yazılır ("Fon fiyatı (AFA)").

   SAF modül: etiket çözümü dışarıdan (labelOf) gelir, böylece store'a bağlı
   değildir ve testten geçer. */

export interface AssetMove {
  asset: InvestmentAsset
  /** TRY cinsinden gün içi değer değişimi (pozitif: değer kazandı) */
  amount: number
}

export interface MoveItem {
  label: string
  amount: number
}

type Group =
  | { kind: 'gold' }
  | { kind: 'currency'; asset: string }
  | { kind: 'fund' }
  | { kind: 'equity' }
  | { kind: 'crypto' }

/** Döviz varlıklarının Türkçe adı — "USD kuru" yerine "Dolar kuru". */
const CURRENCY_LABELS: Record<string, string> = {
  USD: 'Dolar',
  EUR: 'Euro',
  GBP: 'Sterlin',
}

function groupOf(asset: InvestmentAsset): Group {
  if (asset.startsWith('GOLD')) return { kind: 'gold' }
  if (isTefasAsset(asset)) return { kind: 'fund' }
  if (isMarketAsset(asset)) return marketKind(asset) === 'BIST' ? { kind: 'equity' } : { kind: 'crypto' }
  return { kind: 'currency', asset }
}

const groupKey = (g: Group) => (g.kind === 'currency' ? `currency:${g.asset}` : g.kind)

/** Grup başlığı. Fon/hisse/kriptoda tek varlık varsa kodu parantezde yazılır —
 *  "hangi fon" bilgisi değerli. Altında yazılmaz: kullanıcı için gram, çeyrek
 *  ve ons hepsi "altın"dır. */
function labelFor(g: Group, names: string[]): string {
  if (g.kind === 'currency') return `${CURRENCY_LABELS[g.asset] ?? g.asset} kuru`
  if (g.kind === 'gold') return 'Altın fiyatı'
  const base = g.kind === 'fund' ? 'Fon fiyatı' : g.kind === 'equity' ? 'Hisse fiyatı' : 'Kripto fiyatı'
  return names.length === 1 ? `${base} (${names[0]})` : base
}

/**
 * Varlık başına fiyat hareketlerini tooltip satırlarına indirir.
 *
 * - Kuruşun altındaki hareketler elenir (gün-sonu yuvarlama gürültüsü).
 * - Satırlar mutlak büyüklüğe göre sıralanır; `maxLines`'ı aşanlar
 *   "Diğer piyasa hareketleri" satırında toplanır.
 */
export function summarizeMarketMoves(
  moves: readonly AssetMove[],
  labelOf: (asset: InvestmentAsset) => string,
  maxLines = 3,
): MoveItem[] {
  const groups = new Map<string, { group: Group; names: string[]; amount: number }>()
  for (const m of moves) {
    if (Math.abs(m.amount) < 0.005) continue
    const group = groupOf(m.asset)
    const key = groupKey(group)
    const cur = groups.get(key)
    if (cur) {
      cur.amount += m.amount
      if (!cur.names.includes(labelOf(m.asset))) cur.names.push(labelOf(m.asset))
    } else {
      groups.set(key, { group, names: [labelOf(m.asset)], amount: m.amount })
    }
  }

  const items: MoveItem[] = [...groups.values()]
    .map(g => ({ label: labelFor(g.group, g.names), amount: Math.round(g.amount * 100) / 100 }))
    .filter(it => Math.abs(it.amount) >= 0.01)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))

  if (items.length <= maxLines) return items
  const rest = items.splice(maxLines)
  const restSum = Math.round(rest.reduce((s, it) => s + it.amount, 0) * 100) / 100
  if (Math.abs(restSum) >= 0.01) items.push({ label: 'Diğer piyasa hareketleri', amount: restSum })
  return items
}
