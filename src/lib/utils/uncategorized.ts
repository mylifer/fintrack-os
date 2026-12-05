import type { Person, Transaction } from '@/types'
import { foldText } from '@/lib/auto-category'
import { isPrincipalMoveTx } from './calculations'
import { isReconciliation } from './reconciliation'
import { baseAmount } from './fx'
import { toMajor, toMinor } from './money'

/* ── Kategorisiz kayıtlar ────────────────────────────────────────────────
   Kategorisi boş gelir/gider kayıtları raporlarda "Kategorisiz" diye
   birikiyor. Toplu düzenleme için alıcıya (yoksa açıklamaya) göre gruplanır:
   aynı alıcının ya da aynı açıklamanın bütün kayıtları tek seçimle
   kategorilenir.

   Bilerek kategorisiz kalanlar listelenmez:
   • transfer (kategorisi yok),
   • mutabakat satırları,
   • yatırım/borç anaparası, alanlar arası transfer (isPrincipalMoveTx),
   • yatırıma bağlı defter satırları (`icon` işaretli; kategori yerine simge),
   • çoklu kategori paylı kayıt (kategorisi paylarda). */

export interface UncategorizedGroup {
  key: string
  type: 'expense' | 'income'
  title: string
  recipientId?: string
  ids: string[]
  /** ₺ toplamı (pozitif büyüklük; iade gideri eksi kalır) */
  total: number
  lastDate: string
  /** En yeni birkaç kaydın tarihi ve açıklaması (önizleme) */
  sample: Pick<Transaction, 'id' | 'date' | 'description' | 'amount' | 'currency'>[]
}

export function isUncategorized(t: Transaction): boolean {
  if (t.deleted_at) return false
  if (t.type !== 'expense' && t.type !== 'income') return false
  if (t.categoryId || t.categorySplits?.length || t.icon) return false
  if (isReconciliation(t) || isPrincipalMoveTx(t)) return false
  return true
}

/** Taksit eki ve fazla boşluk atılmış açıklama: "Teknosa (2/6)" → "teknosa". */
function descKey(d: string): string {
  return foldText(d.replace(/\(\s*\d+\s*\/\s*\d+\s*\)/g, '').replace(/\s+/g, ' ').trim())
}

export function uncategorizedGroups(
  transactions: readonly Transaction[],
  people: readonly Pick<Person, 'id' | 'name'>[],
): UncategorizedGroup[] {
  const nameOf = new Map(people.map(p => [p.id, p.name]))
  type Acc = UncategorizedGroup & { minor: number; txs: Transaction[] }
  const groups = new Map<string, Acc>()
  for (const t of transactions) {
    if (!isUncategorized(t)) continue
    const type = t.type as 'expense' | 'income'
    const person = t.recipientId ? nameOf.get(t.recipientId) : undefined
    const key = person ? `${type}:r:${t.recipientId}` : `${type}:d:${descKey(t.description || '')}`
    const g: Acc = groups.get(key) ?? {
      key, type, title: person ?? (t.description?.trim() || 'Açıklamasız'),
      recipientId: person ? (t.recipientId ?? undefined) : undefined,
      ids: [], total: 0, lastDate: '', sample: [], minor: 0, txs: [],
    }
    groups.set(key, g)
    g.ids.push(t.id)
    g.txs.push(t)
    g.minor += toMinor(baseAmount(t))
    if (t.date > g.lastDate) g.lastDate = t.date
  }
  return [...groups.values()]
    .map(({ minor, txs, ...g }) => ({
      ...g,
      total: toMajor(minor),
      sample: [...txs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3)
        .map(t => ({ id: t.id, date: t.date, description: t.description, amount: t.amount, currency: t.currency })),
    }))
    .sort((a, b) => (b.ids.length - a.ids.length) || (Math.abs(b.total) - Math.abs(a.total)))
}
