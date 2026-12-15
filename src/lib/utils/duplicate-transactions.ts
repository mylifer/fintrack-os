import type { Account, CurrencyCode, Transaction } from '@/types'
import { toMinor } from '@/lib/utils/money'
import { merchantKey } from '@/lib/statement-import/merchant'

/* ── Mükerrer harcama taraması ───────────────────────────────────────────────
   Ekstre iki kez yüklendiğinde ya da taksitli bir alım hem toplam tutarıyla hem
   de taksit satırlarıyla girildiğinde aynı harcama veriye iki kez düşer. Kart
   borcu ve kullanılabilir limit bu yüzden şişik görünür; kodu düzeltmek geçmiş
   veriyi düzeltmez (AGENTS.md), onun için tara → önizleme → onar.

   İKİ KURAL — ikisi de tek cümleyle anlatılabilir olsun diye dar tutuldu:

   1. AYNI SATIR İKİ KEZ ('same'): aynı hesap, aynı gün, aynı işyeri, aynı
      tutar. Biri kalır, fazlalıklar aday olur.
   2. TAKSİT GRUBUNUN TOPLAMI ('group-total'): aynı hesap ve işyerinde, bir
      taksit grubunun TOPLAMI kadar tek çekim satırı, grubun tarih aralığında
      duruyorsa. Ekstre yüklemesi hem özet satırını hem taksitleri yazmış
      demektir; taksitler kalır, özet satırı aday olur.

   HİÇBİR ŞEY KENDİLİĞİNDEN SİLİNMEZ. Arayüz adayları işaretli gösterir ama
   kullanıcı onaylamadan yazmaz; aynı gün/hesap/işyerindeki diğer satırlar da
   bağlam olarak listelenir ve elle işaretlenebilir (iki kural her mükerrer
   deseni yakalamaz — ör. tutarı hiçbir gruba denk düşmeyen fazladan satır).

   ADAY OLAMAYACAKLAR:
   - Taksit grubuna bağlı satır (`installGroupId`): tek taksidi silmek grubu
     bozar. Grup toplu silinmeli.
   - Borca bağlı (`debtId`/`debtPrincipalId`), bir iadeye bağlı (`refundOfId`)
     ve çoklu kategori payı olan kayıtlara otomatik dokunulmaz (AGENTS.md);
     "elle kontrol et" diye ayrı listelenir.
   - İade (− tutar), sıfır tutar ve sistem kaydı (mutabakat hayaleti). */

/** Grup toplamı satırının grubun ilk taksidinden bu kadar gün ÖNCESİNE kadar
 *  durmasına izin verilir (banka özet satırını kesim gününe yazabiliyor). */
const LEAD_SLACK_DAYS = 7
const DAY = 86_400_000
const dayNum = (iso: string) => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY)

export type DupReason = 'same' | 'group-total'

export interface DupRow {
  tx: Transaction
  reason: DupReason
  /** Arayüzde satırın altına yazılan gerekçe */
  note: string
}

export interface DupBucket {
  /** Kararlı kimlik (seçim bunun üzerinden gider) */
  key: string
  accountId: string
  accountName: string
  date: string
  description: string
  currency: CurrencyCode
  /** Silinmesi önerilenler (arayüzde işaretli gelir) */
  dups: DupRow[]
  /** Aynı gün + hesap + işyerindeki kalan satırlar: bağlam */
  keep: Transaction[]
}

export interface DupManual {
  id: string
  accountName: string
  description: string
  date: string
  amount: number
  currency: CurrencyCode
  why: string
}

export interface DupScan {
  buckets: DupBucket[]
  manual: DupManual[]
  /** Aday çıkmadığında kapsam görünür olsun diye */
  scope: { accounts: number; rows: number }
}

/** Kaydın otomatik dokunulmaması gereken bir bağı var mı? */
function manualReason(t: Transaction): string | null {
  if (t.debtId || t.debtPrincipalId) return 'borca bağlı'
  if (t.refundOfId) return 'bir iadeye bağlı'
  if (t.categorySplits?.length) return 'çoklu kategori payı var'
  return null
}

const bucketKey = (t: Transaction) =>
  `${t.accountId}|${t.date.slice(0, 10)}|${merchantKey(t.merchant ?? t.description)}`

/** Aynı harcamanın veriye iki kez düşmüş olduğu satırları bulur. */
export function findDuplicateTransactions(
  transactions: readonly Transaction[],
  accounts: readonly Pick<Account, 'id' | 'name'>[],
): DupScan {
  const accName = new Map(accounts.map(a => [a.id, a.name]))

  // 1. Tarama kapsamı + "elle kontrol et" listesi
  const rows: Transaction[] = []
  const installRows: Transaction[] = []
  const manual: DupManual[] = []
  // Taksit grupları: toplam, işyeri, tarih aralığı
  const groups = new Map<string, { accountId: string; merch: string; minor: number; first: string; last: string }>()

  for (const t of transactions) {
    if (t.deleted_at || t.systemKind || t.type !== 'expense') continue
    // StatementInstallment.total gibi burada da yön `amount`ta: iadeler (−) ve
    // sıfır tutar aday değil.
    const minor = toMinor(t.amount)
    if (minor <= 0) continue
    if (!accName.has(t.accountId)) continue

    if (t.installGroupId) {
      const g = groups.get(t.installGroupId)
      const date = t.date.slice(0, 10)
      if (g) {
        g.minor += minor
        if (date < g.first) g.first = date
        if (date > g.last) g.last = date
      } else {
        groups.set(t.installGroupId, {
          accountId: t.accountId,
          merch: merchantKey(t.merchant ?? t.description),
          minor,
          first: date,
          last: date,
        })
      }
      installRows.push(t)
      continue // taksit satırı hiçbir zaman silme adayı olmaz
    }

    const why = manualReason(t)
    if (why) {
      manual.push({
        id: t.id, accountName: accName.get(t.accountId)!, description: t.description,
        date: t.date.slice(0, 10), amount: t.amount, currency: t.currency, why,
      })
      continue
    }
    rows.push(t)
  }

  // 2. Kural 2 — taksit grubunun toplamı kadar tek çekim satırı
  const dupById = new Map<string, DupRow>()
  for (const t of rows) {
    const minor = toMinor(t.amount)
    const merch = merchantKey(t.merchant ?? t.description)
    const d = dayNum(t.date)
    for (const g of groups.values()) {
      if (g.accountId !== t.accountId || g.merch !== merch || g.minor !== minor) continue
      if (d < dayNum(g.first) - LEAD_SLACK_DAYS || d > dayNum(g.last)) continue
      dupById.set(t.id, {
        tx: t, reason: 'group-total',
        note: `aynı işyerindeki taksitli alımın toplamıyla aynı (taksit satırları ayrıca duruyor)`,
      })
      break
    }
  }

  // 3. Kural 1 — aynı gün + hesap + işyeri + tutar birden fazla satır.
  //    Kalacak satır: varsa taksit grubuna bağlı olan, yoksa en önce eklenen.
  //    Dokunulmaz kayıtlar (borca bağlı, çoklu kategori) bu sayıma GİRMEZ:
  //    silinemeyecek bir satır başka bir satırı mükerrer yapmamalı; onlar zaten
  //    "elle kontrol et" listesinde.
  const rowIds = new Set(rows.map(t => t.id))
  const sameDay = new Map<string, Transaction[]>()
  for (const t of [...rows, ...installRows]) {
    const k = `${bucketKey(t)}|${toMinor(t.amount)}`
    const list = sameDay.get(k)
    if (list) list.push(t)
    else sameDay.set(k, [t])
  }
  for (const list of sameDay.values()) {
    if (list.length < 2) continue
    const order = [...list].sort((a, b) =>
      Number(Boolean(b.installGroupId)) - Number(Boolean(a.installGroupId)) ||
      (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
      a.id.localeCompare(b.id),
    )
    for (const t of order.slice(1)) {
      // Taksit satırı ve dokunulmazlar aday değil (rows dışındalar)
      if (!rowIds.has(t.id) || dupById.has(t.id)) continue
      dupById.set(t.id, {
        tx: t, reason: 'same',
        note: `aynı gün, aynı hesap ve işyerinde aynı tutar ${list.length} kez girilmiş`,
      })
    }
  }

  // 4. Adayları gün + hesap + işyeri kovalarına topla; bağlam satırlarını ekle
  const byBucket = new Map<string, DupBucket>()
  for (const dup of dupById.values()) {
    const k = bucketKey(dup.tx)
    let b = byBucket.get(k)
    if (!b) {
      b = {
        key: k, accountId: dup.tx.accountId, accountName: accName.get(dup.tx.accountId)!,
        date: dup.tx.date.slice(0, 10), description: dup.tx.merchant ?? dup.tx.description,
        currency: dup.tx.currency, dups: [], keep: [],
      }
      byBucket.set(k, b)
    }
    b.dups.push(dup)
  }
  for (const t of [...rows, ...installRows]) {
    if (dupById.has(t.id)) continue
    byBucket.get(bucketKey(t))?.keep.push(t)
  }

  const cmp = (a: Transaction, b: Transaction) => toMinor(b.amount) - toMinor(a.amount) || a.id.localeCompare(b.id)
  const buckets = [...byBucket.values()]
    .map(b => ({
      ...b,
      dups: [...b.dups].sort((x, y) => cmp(x.tx, y.tx)),
      keep: [...b.keep].sort(cmp),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.accountName.localeCompare(b.accountName, 'tr-TR'))

  return { buckets, manual, scope: { accounts: accName.size, rows: rows.length } }
}

/** Seçili satırların para birimine göre toplamı (borç ne kadar azalacak). */
export function dupDeltaByCurrency(
  txs: readonly Transaction[],
): { currency: CurrencyCode; amount: number }[] {
  const byCur = new Map<CurrencyCode, number>()
  for (const t of txs) byCur.set(t.currency, (byCur.get(t.currency) ?? 0) + toMinor(t.amount))
  return [...byCur].map(([currency, minor]) => ({ currency, amount: minor / 100 }))
}
