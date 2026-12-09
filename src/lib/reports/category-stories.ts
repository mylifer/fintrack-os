import type { Transaction } from '@/types'
import { expandByCategory } from '@/lib/utils/categorySplits'
import { baseAmount } from '@/lib/utils/fx'
import { isReconciliation } from '@/lib/utils/reconciliation'
import { isDebtCollectionTx } from '@/lib/utils/calculations'
import { toMajor, toMinor } from '@/lib/utils/money'

/* ── "Harcaman neden değişti?" — kategori hikâyeleri ───────────────────
   Raporlar'da en çok değişen kategoriler için kart (kullanıcı seçimi F,
   Ara 2026). Her kategoride iki soru: kaç kez harcadın, bir seferde ortalama
   ne kadar? Fark bunlardan hangisinden geliyorsa kartın başlığı onu söyler.

   Kapsam kategori dağılımıyla aynı (sumExpenseByKey): gider, yatırım-ikonlu
   satır yok, mutabakat ve borç tahsilatı yok, bölünmüş satırlar paylarına
   açılır. Çağıran dönem/hesap filtresini uygulamış olarak verir; taksitler
   collapseInstallments ile tek alışveriş sayılmış olur.

   "Kez" yalnız pozitif satırları sayar: iade bir alışveriş değildir, yalnız
   toplamı azaltır. Ortalama da iadesiz (brüt) alışverişlerin ortalamasıdır —
   iadeler ortalamayı anlamsız biçimde küçültmesin. */

export type StoryReason =
  | 'more-often'      // daha sık harcadın
  | 'less-often'      // daha az harcadın
  | 'bigger-basket'   // bir seferde daha çok
  | 'smaller-basket'  // bir seferde daha az
  | 'new'             // önceki dönemde hiç yoktu
  | 'gone'            // bu dönemde hiç yok

export interface CategoryStory {
  categoryId: string | null
  name: string
  color: string
  prevTotal: number
  curTotal: number
  /** curTotal − prevTotal (iadeler dahil net). */
  delta: number
  prevCount: number
  curCount: number
  /** Bir alışverişin ortalaması (iadesiz); hiç alışveriş yoksa null. */
  prevAvg: number | null
  curAvg: number | null
  reason: StoryReason
}

interface Acc { netMinor: number; grossMinor: number; count: number }

function collect(txs: readonly Transaction[]): Map<string, Acc> {
  const out = new Map<string, Acc>()
  for (const t of expandByCategory(txs)) {
    if (t.type !== 'expense' || t.icon) continue
    if (isReconciliation(t) || isDebtCollectionTx(t)) continue
    const key = t.categoryId ?? '__none__'
    const m = toMinor(baseAmount(t))
    const a = out.get(key) ?? { netMinor: 0, grossMinor: 0, count: 0 }
    a.netMinor += m
    if (m > 0) { a.grossMinor += m; a.count += 1 }
    out.set(key, a)
  }
  return out
}

function pickReason(n0: number, n1: number, g0: number, g1: number, deltaMinor: number): StoryReason {
  if (n0 === 0) return 'new'
  if (n1 === 0) return 'gone'
  const avg0 = g0 / n0
  const avg1 = g1 / n1
  // Fark = sıklık etkisi + sepet etkisi:
  //   n1·avg1 − n0·avg0 = (n1 − n0)·avg0 + n1·(avg1 − avg0)
  const freq   = (n1 - n0) * avg0
  const basket = n1 * (avg1 - avg0)
  // Farkla aynı yöndeki daha büyük etki anlatılır; iadeler yüzünden ikisi de
  // ters yöndeyse büyük olan.
  const sameDir = (v: number) => (deltaMinor >= 0 ? v > 0 : v < 0)
  let useFreq: boolean
  if (sameDir(freq) && sameDir(basket)) useFreq = Math.abs(freq) >= Math.abs(basket)
  else if (sameDir(freq)) useFreq = true
  else if (sameDir(basket)) useFreq = false
  else useFreq = Math.abs(freq) >= Math.abs(basket)
  if (useFreq) return n1 > n0 ? 'more-often' : 'less-often'
  return avg1 >= avg0 ? 'bigger-basket' : 'smaller-basket'
}

export function buildCategoryStories(
  curTxs: readonly Transaction[],
  prevTxs: readonly Transaction[],
  categories: ReadonlyArray<{ id: string; name: string; color: string }>,
  limit = 3,
): CategoryStory[] {
  const cur = collect(curTxs)
  const prev = collect(prevTxs)
  const keys = new Set([...cur.keys(), ...prev.keys()])
  const empty: Acc = { netMinor: 0, grossMinor: 0, count: 0 }
  const stories: CategoryStory[] = []
  for (const key of keys) {
    const c = cur.get(key) ?? empty
    const p = prev.get(key) ?? empty
    if (c.count === 0 && p.count === 0) continue   // yalnız iade: anlatacak alışveriş yok
    const deltaMinor = c.netMinor - p.netMinor
    if (Math.abs(deltaMinor) < 100) continue       // 1 ₺'den küçük fark hikâye değil
    const cat = categories.find(x => x.id === key)
    stories.push({
      categoryId: key === '__none__' ? null : key,
      name:  cat?.name  ?? 'Kategorisiz',
      color: cat?.color ?? '#8C8C8C',
      prevTotal: toMajor(p.netMinor),
      curTotal:  toMajor(c.netMinor),
      delta:     toMajor(deltaMinor),
      prevCount: p.count,
      curCount:  c.count,
      prevAvg: p.count ? toMajor(Math.round(p.grossMinor / p.count)) : null,
      curAvg:  c.count ? toMajor(Math.round(c.grossMinor / c.count)) : null,
      reason: pickReason(p.count, c.count, p.grossMinor, c.grossMinor, deltaMinor),
    })
  }
  return stories
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name, 'tr'))
    .slice(0, limit)
}

/* ── Etiketler ─────────────────────────────────────────────────────────
   Tek takvim ayı önceki ayla kıyaslanıyorsa ay adları ("Kasım" → "Aralık",
   başlık "Aralık'ta"); geçen yılın aynı ayıyla kıyaslanıyorsa kısa ay + yıl
   ("Ara 2025" → "Ara 2026"); diğer aralıklarda "Önceki" → "Bu dönem". */

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
// Bulunma eki (ünlü uyumu + sert ünsüz benzeşmesi), ay adları için sabit.
const MONTH_LOC = ["Ocak'ta", "Şubat'ta", "Mart'ta", "Nisan'da", "Mayıs'ta", "Haziran'da", "Temmuz'da", "Ağustos'ta", "Eylül'de", "Ekim'de", "Kasım'da", "Aralık'ta"]

function wholeMonth(r: { from: string; to: string }): { y: number; m: number } | null {
  const [y, m, d] = r.from.split('-').map(Number)
  const [ty, tm, td] = r.to.split('-').map(Number)
  if (d !== 1 || y !== ty || m !== tm) return null
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return td === last ? { y, m } : null
}

export function storyLabels(
  range: { from: string; to: string },
  prevRange: { from: string; to: string },
): { prevLabel: string; curLabel: string; when: string } {
  const c = wholeMonth(range)
  const p = wholeMonth(prevRange)
  if (c && p) {
    if (c.y === p.y + 1 && c.m === p.m) {
      const short = (x: { y: number; m: number }) => `${MONTHS[x.m - 1].slice(0, 3)} ${x.y}`
      return { prevLabel: short(p), curLabel: short(c), when: 'Bu dönemde' }
    }
    return { prevLabel: MONTHS[p.m - 1], curLabel: MONTHS[c.m - 1], when: MONTH_LOC[c.m - 1] }
  }
  return { prevLabel: 'Önceki', curLabel: 'Bu dönem', when: 'Bu dönemde' }
}
