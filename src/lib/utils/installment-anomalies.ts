import type { CurrencyCode, Transaction } from '@/types'
import { toMinor, toMajor } from './money'
import { formatCurrency } from './currency'

/* ────────────────────────────────────────────────────────────────────────
   Tutarı tutarsız taksit grupları ("elle kontrol et" listesi)

   Diğer onarımlar işareti karışık (iade) ve kuruşu eski kuralla bölünmüş
   grupları yakalar. Burada işareti TUTARLI ama yapısı ya da tutarı bozuk
   gruplar bulunur:

   • eksik taksit   — 1…N sırasından numara yok (ör. 6 taksitlik grupta 5 satır)
   • çift taksit    — aynı taksit numarası iki kez var
   • sayı tutmuyor  — satırlar farklı taksit sayısı yazıyor (3/6 ile 4/9)
   • sapan taksit   — banka kuralında taksitler eşittir; kuruş kalanı tek
                      taksitte durur ve taksit sayısından küçüktür. Bundan
                      büyük sapma tutarı yanlış girilmiş taksit demektir.

   Hangi tutarın doğru olduğu bilinemez (alımın toplamı hiçbir satırda
   saklanmaz), bu yüzden otomatik onarım YOK: liste yalnız gösterilir.
   Elle değiştirilmiş taksit planları da burada çıkar; kullanıcı onları
   Veri sağlığı'ndan "başlıkta gösterme" diye gizler.

   İşareti karışık gruplar atlanır (RefundSignRepair'in işi). İadeler
   (negatif tutarlı gruplar) aynı kurallarla, büyüklükleri üzerinden denetlenir.
──────────────────────────────────────────────────────────────────────── */

export type InstallmentAnomalyKind = 'missing' | 'duplicate' | 'count' | 'amount'

export interface InstallmentAnomaly {
  groupId: string
  accountId: string
  description: string
  currency: CurrencyCode
  kind: InstallmentAnomalyKind
  /** Kullanıcıya gösterilen kısa açıklama */
  detail: string
  /** Grubun satırları, taksit sırasıyla */
  rows: Transaction[]
}


/** Grubun en sık tutarı (eşitlikte küçük olan): beklenen taksit tutarı. */
function modeOf(values: number[]): number {
  const counts = new Map<number, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best = values[0]
  let bestN = 0
  for (const [v, n] of counts) {
    if (n > bestN || (n === bestN && v < best)) { best = v; bestN = n }
  }
  return best
}

export function findInstallmentAnomalies(transactions: readonly Transaction[]): InstallmentAnomaly[] {
  const groups = new Map<string, Transaction[]>()
  for (const t of transactions) {
    if (!t.isInstallment || !t.installGroupId || t.deleted_at) continue
    const g = groups.get(t.installGroupId)
    if (g) g.push(t)
    else groups.set(t.installGroupId, [t])
  }

  const out: InstallmentAnomaly[] = []
  for (const [groupId, raw] of groups) {
    const rows = [...raw].sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0) || a.date.localeCompare(b.date))
    const minors = rows.map(t => toMinor(t.amount))
    // İşareti karışık grup: iade işareti onarımının konusu
    if (minors.some(m => m > 0) && minors.some(m => m < 0)) continue

    const head = rows.find(t => t.installIndex === 1) ?? rows[0]
    const base = {
      groupId,
      accountId: head.accountId,
      description: head.description || 'Taksitli işlem',
      currency: head.currency,
      rows,
    }
    const push = (kind: InstallmentAnomalyKind, detail: string) => out.push({ ...base, kind, detail })

    const totals = new Set(rows.map(t => t.installTotal ?? 0))
    if (totals.size > 1) {
      push('count', `Taksit sayısı tutmuyor: satırlar ${[...totals].sort((a, b) => a - b).join(' ve ')} taksit yazıyor`)
      continue
    }
    const n = rows[0].installTotal ?? 0
    if (n < 2) continue

    const seen = new Map<number, number>()
    for (const t of rows) seen.set(t.installIndex ?? 0, (seen.get(t.installIndex ?? 0) ?? 0) + 1)
    const doubled = [...seen].filter(([, c]) => c > 1).map(([i]) => i).sort((a, b) => a - b)
    if (doubled.length) {
      push('duplicate', `${doubled.join(', ')}. taksit iki kez girilmiş (${n} taksit)`)
      continue
    }
    const missing: number[] = []
    for (let i = 1; i <= n; i++) if (!seen.has(i)) missing.push(i)
    if (missing.length) {
      push('missing', `${missing.length === 1 ? `${missing[0]}. taksit` : `${missing.length} taksit`} eksik (${rows.length}/${n} satır var)`)
      continue
    }
    if (rows.some(t => t.currency !== rows[0].currency)) continue

    // Banka kuralı: taksitler eşit, kuruş kalanı (< n kuruş) tek taksitte.
    const abs = minors.map(Math.abs)
    const mode = modeOf(abs)
    const off = rows
      .map((t, i) => ({ t, diff: abs[i] - mode }))
      .filter(x => Math.abs(x.diff) >= n)
    if (off.length) {
      const worst = off.reduce((a, b) => (Math.abs(b.diff) > Math.abs(a.diff) ? b : a))
      const more = off.length > 1 ? ` (${off.length} taksit sapıyor)` : ''
      const cur = rows[0].currency
      push('amount', `${worst.t.installIndex}. taksit ${formatCurrency(toMajor(abs[rows.indexOf(worst.t)]), cur)}, diğerleri ${formatCurrency(toMajor(mode), cur)}${more}`)
    }
  }
  return out
}
