import type { Category, Transaction } from '@/types'
import { classifyCrossWsLegs } from '@/lib/cross-workspace'

/* ── "Tüm alanlar" birleşik görünümü ─────────────────────────────────────
   SAF modül (store/DB bilmez, birim testli). Alan menüsünde "Tüm alanlar"
   seçilince store'lar bütün alanların satırlarını yükler; bu modül onları
   tek bir alanmış gibi okunur hâle getirir. Sonuç YALNIZ bellekte yaşar:
   birleşik görünüm salt okunurdur (sync/engine assertWritable), bu satırlar
   hiçbir zaman yazılmaz.

   İki dönüşüm:
   1. Alanlar arası transfer: kaynak alanda 'expense', hedef alanda 'income'
      olarak iki ayrı satırdır. Birleşik görünümde ikisi de görünür olduğundan
      olduğu gibi toplansa gelir de gider de şişerdi. Çift, aynı alan içindeki
      sıradan bir transfere (tek satır, accountId → toAccountId) çevrilir:
      bakiyeler aynı kalır, nakit akışı ve kategori raporları onu saymaz.
   2. Kategoriler her alanda ayrıdır. Aynı türde, aynı üst kategori altında
      aynı adı taşıyanlar tek kategoride birleşir (kullanıcı seçimi: adına
      göre). Kalan kategori sıradaki ilk alanınkidir (varsayılan alan önce);
      ötekilerin kimlikleri `alias` ile ona yönlendirilir. */

/** Alanlar arası transfer çiftlerini tek transfer satırına çevirir. Tanınmayan
 *  (eksik/bozuk) kümeler ve hedef alandaki borç ödemesi bacağı olduğu gibi
 *  kalır. Kur farklıysa gelen tutar, aynı alan transferindeki gibi kur
 *  çevrimiyle bulunur (bkz. calculations computeTransactionEffect). */
export function mergeCrossWorkspaceTransfers(txs: readonly Transaction[]): Transaction[] {
  const groups = new Map<string, Transaction[]>()
  for (const t of txs) {
    if (!t.workspaceTransferId) continue
    const g = groups.get(t.workspaceTransferId)
    if (g) g.push(t)
    else groups.set(t.workspaceTransferId, [t])
  }
  if (groups.size === 0) return [...txs]

  const replaced = new Map<string, Transaction>()
  const dropped = new Set<string>()
  for (const group of groups.values()) {
    const { outgoing, incoming } = classifyCrossWsLegs(group)
    if (!outgoing || !incoming) continue
    replaced.set(outgoing.id, {
      ...outgoing,
      type: 'transfer',
      toAccountId: incoming.accountId,
      categoryId: undefined,
      categorySplits: undefined,
      workspaceTransferId: undefined,
      peerWorkspaceId: undefined,
    })
    dropped.add(incoming.id)
  }

  const out: Transaction[] = []
  for (const t of txs) {
    if (dropped.has(t.id)) continue
    out.push(replaced.get(t.id) ?? t)
  }
  return out
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase('tr')

/** Aynı türde, aynı üst kategori altında, aynı adlı kategorileri birleştirir.
 *  `workspaceOrder`: alanların sırası (öndeki alanın kategorisi kalır).
 *  `defaultWorkspaceId`: workspaceId'siz (eski) satırların alanı. */
export function mergeCategoriesByName(
  categories: readonly Category[],
  workspaceOrder: readonly string[],
  defaultWorkspaceId: string | null,
): { categories: Category[]; alias: Map<string, string> } {
  const byId = new Map(categories.map(c => [c.id, c]))
  const keys = new Map<string, string>()
  const keyOf = (c: Category, seen: Set<string> = new Set()): string => {
    const known = keys.get(c.id)
    if (known !== undefined) return known
    const parent = c.parentId ? byId.get(c.parentId) : undefined
    // Bozuk (döngülü) ağaçta sonsuz özyinelemeye girme
    const parentKey = parent && !seen.has(parent.id) ? keyOf(parent, new Set(seen).add(c.id)) : ''
    const key = `${c.scope}|${parentKey}|${nameKey(c.name)}`
    keys.set(c.id, key)
    return key
  }
  const rank = (c: Category) => {
    const i = workspaceOrder.indexOf(c.workspaceId ?? defaultWorkspaceId ?? '')
    return i === -1 ? workspaceOrder.length : i
  }

  const canonical = new Map<string, Category>()
  for (const c of categories) {
    const k = keyOf(c)
    const cur = canonical.get(k)
    if (!cur || rank(c) < rank(cur)) canonical.set(k, c)
  }

  const alias = new Map<string, string>()
  for (const c of categories) {
    const keep = canonical.get(keyOf(c))!
    if (keep.id !== c.id) alias.set(c.id, keep.id)
  }

  const kept = new Set([...canonical.values()].map(c => c.id))
  const merged = categories
    .filter(c => kept.has(c.id))
    .map(c => (c.parentId && alias.has(c.parentId) ? { ...c, parentId: alias.get(c.parentId) } : c))
  return { categories: merged, alias }
}

/** Satırların kategori bağlarını (tekli ve çoklu pay) birleşmiş kategorilere
 *  yönlendirir. Değişmeyen satır aynı nesne olarak döner. */
export function remapCategoryIds<T extends Pick<Transaction, 'categoryId' | 'categorySplits'>>(
  rows: readonly T[],
  alias: ReadonlyMap<string, string>,
): T[] {
  if (alias.size === 0) return [...rows]
  return rows.map(r => {
    const cat = r.categoryId && alias.get(r.categoryId)
    const splits = r.categorySplits?.some(s => alias.has(s.categoryId))
      ? r.categorySplits.map(s => (alias.has(s.categoryId) ? { ...s, categoryId: alias.get(s.categoryId)! } : s))
      : undefined
    if (!cat && !splits) return r
    return { ...r, ...(cat ? { categoryId: cat } : {}), ...(splits ? { categorySplits: splits } : {}) }
  })
}
