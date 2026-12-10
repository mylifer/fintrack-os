import type { BatchOp } from '@/lib/sync/engine'
import type { Transaction } from '@/types'
import { isSplitTx } from '@/lib/utils/categorySplits'
import { baseAmount } from '@/lib/utils/fx'
import { subMoney } from '@/lib/utils/money'
import type { PlanRow } from './classify'
import { buildCommit, selectedOption, type CommitInput, type CommitResult, type RowChoices, type RowEdit } from './commit'

/* ── Yüklenmiş ekstreyi "ilk yüklendiği haliyle" açmak ───────────────────────
   Onaylanmış ekstre bugünkü kayıtlarla karşılaştırılırsa, onun girdiği işlemler
   "Zaten sistemde", girilmeyenler "Girme (önceki kararın)" görünür: hangi satıra
   hangi kararın verildiği kaybolur. Burada liste onay anındaki kayıtlarla kurulur:

   - bu ekstrenin onayında girilen işlemler (createdTxIds) ve onaydan SONRA
     sisteme giren işlemler eşleşmeden çıkarılır,
   - bu ekstrede verilen "girme" kararları hafızadan düşülür (satır yeniden
     karar satırı olur, kayıtlı karar "Girme" olarak görünür).

   Üstüne taslağın kararları ve düzenlemeleri konunca liste ilk yüklemedeki gibi,
   verilen kararlarla görünür. Kullanıcı bir kararı değiştirip kaydederse yalnız
   DEĞİŞEN satırlar yazılır (buildHistoryCommit): değişmeyen satırlar ve onların
   sonradan düzenlenmiş/silinmiş işlemleri olduğu gibi kalır.

   Değişen satırın kaydı da baştan yazılmaz: eski kararın yazdığı kayıtla yenisi
   karşılaştırılır, yalnız FARKLI alanlar yamalanır. Kayıtta sonradan yapılan
   düzenlemeler (kategori payları, borç bağı, fiş, elle değişen tutar/tarih)
   korunur (denetim, 10 Ara 2026). Borç ödemeleri de baştan değil, kayıtların
   önce/sonra halinden yön işaretli fark olarak hesaplanır: not değişince borç
   aynı kalır, "Girme"de eski ödeme geri alınır. */

export interface CommittedBaseline {
  /** Bu ekstrenin onaylarında girilen işlemler */
  ownTxIds: ReadonlySet<string>
  /** Son onay anı: bundan sonra sisteme giren işlemler o gün yoktu */
  committedAt: string
  /** Onaylanmış kararlar ve düzenlemeler (açılış anındaki hali) */
  choices: Readonly<RowChoices>
  edits: Readonly<Record<string, RowEdit>>
}

/** Onay anındaki kayıtlar: bu ekstrenin girdikleri ve sonradan girilenler hariç */
export function transactionsAsOf(txs: readonly Transaction[], base: Pick<CommittedBaseline, 'ownTxIds' | 'committedAt'>): Transaction[] {
  return txs.filter(t => !base.ownTxIds.has(t.id) && !(t.createdAt && t.createdAt > base.committedAt))
}

/** "Girme" hafızasından bu ekstrede karar verilmiş satırların anahtarları düşülür */
export function skippedAsOf(skipped: ReadonlySet<string>, rows: readonly Pick<PlanRow, 'key' | 'stableKey'>[], choices: Readonly<RowChoices>): Set<string> {
  const own = new Set(rows.filter(r => choices[r.key] !== undefined).map(r => r.stableKey))
  return new Set([...skipped].filter(k => !own.has(k)))
}

const optionKeyOf = (row: PlanRow, choices: Readonly<RowChoices>) => {
  const i = selectedOption(row, choices)
  return i === null ? null : row.options[i]?.key ?? null
}

const sameEdit = (a: RowEdit | undefined, b: RowEdit | undefined) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})

/** Kararı ya da düzenlemesi onaylanmış halinden farklı olan satırlar */
export function changedRows(rows: readonly PlanRow[], choices: Readonly<RowChoices>, edits: Readonly<Record<string, RowEdit>>, base: Pick<CommittedBaseline, 'choices' | 'edits'>): PlanRow[] {
  return rows.filter(r => optionKeyOf(r, choices) !== optionKeyOf(r, base.choices) || !sameEdit(edits[r.key], base.edits[r.key]))
}

/** Zaman damgaları alan farkına girmez (eski ve yeni yazım aynı anda kurulur) */
const STAMPS = new Set(['createdAt', 'updatedAt'])
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Eski kararın yazdığı kayıt ile yeni kararın yazacağı arasındaki fark: yalnız
 *  değişen alanlar (kalkan alan null). Kayıtta sonradan değişen diğer alanlar
 *  bu yamada olmadığı için korunur. */
function fieldPatch(was: Transaction, now: Transaction): Record<string, unknown> {
  const a = was as unknown as Record<string, unknown>
  const b = now as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (STAMPS.has(k) || sameValue(a[k], b[k])) continue
    out[k] = b[k] ?? null
  }
  return out
}

/** Kaydın bir borca ödemesi (silinince geri alınan ödemeyle aynı tanım:
 *  debtId'li canlı satır, TL tutarı — bkz. transactions.store setDeletedWithDebts) */
function paymentOf(t: Transaction | undefined): { debtId: string; amount: number } | undefined {
  if (!t || t.deleted_at || !t.debtId) return undefined
  return { debtId: t.debtId, amount: Math.abs(baseAmount(t)) }
}

/** İşlemlerin kayıtlara uygulanmış hali (yalnız dokunulan kayıtlar) */
function applyTxOps(existing: ReadonlyMap<string, Transaction>, ops: readonly BatchOp[]): Map<string, Transaction | undefined> {
  const out = new Map<string, Transaction | undefined>()
  const cur = (id: string) => (out.has(id) ? out.get(id) : existing.get(id))
  const merge = (t: Transaction | undefined, patch: Record<string, unknown>) => {
    if (!t) return t
    const next = { ...t } as unknown as Record<string, unknown>
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete next[k]; else next[k] = v }
    return next as unknown as Transaction
  }
  for (const op of ops) {
    if (op.table !== 'transactions') continue
    if (op.kind === 'upsert') out.set(op.entity.id, op.entity as Transaction)
    else if (op.kind === 'patch') out.set(op.id, merge(cur(op.id), op.patch))
    else for (const id of op.ids) out.set(id, merge(cur(id), op.patch))
  }
  return out
}

/** Borç ödemelerinin yön işaretli farkı: kaydın önceki ödemesi geri alınır (−),
 *  sonraki ödemesi uygulanır (+). Aynı borca aynı tutarsa hiçbir şey yazılmaz. */
function debtDelta(existing: ReadonlyMap<string, Transaction>, ops: readonly BatchOp[]): { debtId: string; amount: number }[] {
  const out: { debtId: string; amount: number }[] = []
  for (const [id, after] of applyTxOps(existing, ops)) {
    const was = paymentOf(existing.get(id))
    const now = paymentOf(after)
    if (was && now && was.debtId === now.debtId && subMoney(was.amount, now.amount) === 0) continue
    if (was) out.push({ debtId: was.debtId, amount: -was.amount })
    if (now) out.push(now)
  }
  return out
}

export interface HistoryCommitResult extends CommitResult {
  /** Değişen satır sayısı */
  changed: number
  /** Önceden "girme" denip artık girilen satırlar (hafızadan silinir) */
  unskippedKeys: string[]
  /** Yeniden yazılan (kararı/düzenlemesi değişen) eski kayıtlar */
  rewrittenTxIds: string[]
}

export interface HistoryCommitInput extends CommitInput {
  base: CommittedBaseline
  /** Bugünkü kayıtlarla kurulan plandaki eşleşmeler (stableKey → işlem kimlikleri):
   *  sonradan başka yoldan girilmiş satır yeniden girilmesin */
  liveMatches: ReadonlyMap<string, readonly string[]>
}

/** Yalnız değişen satırları yazar. Değişen satırın bu ekstreyle girilmiş eski
 *  kaydı yeni kararla yeniden yazılır (aynı kimlik; yalnız değişen alanlar),
 *  yeni karar onu girmiyorsa silinir. `debtPayments` burada YÖN İŞARETLİ
 *  farktır (− eski ödeme geri alınır); çağıran onu `debtPaymentPatches(…, 1)`
 *  ile uygular. */
export function buildHistoryCommit(input: HistoryCommitInput): HistoryCommitResult {
  const { base } = input
  const rows = changedRows(input.rows, input.choices, input.edits, base)

  // Değişen satırların eski kararla girdiği (ve hâlâ duran) kayıtlar
  const before = buildCommit({ ...input, rows, choices: base.choices, edits: base.edits, existing: new Map(), newId: () => 'prev' })
  const prevIds = before.createdTxIds.filter(id => base.ownTxIds.has(id) && input.existing.has(id))
  const existing = new Map(input.existing)
  for (const id of prevIds) existing.delete(id)
  /** Eski kararın yazdığı haliyle kayıtlar ve hangi satırdan geldikleri */
  const wrote = new Map<string, Transaction>()
  for (const op of before.ops) if (op.kind === 'upsert' && op.table === 'transactions') wrote.set(op.entity.id, op.entity as Transaction)
  const rowOf = new Map<string, string>()
  for (const r of rows) {
    const one = buildCommit({ ...input, rows: [r], choices: base.choices, edits: base.edits, existing: new Map(), newId: () => 'prev' })
    for (const id of one.createdTxIds) if (!rowOf.has(id)) rowOf.set(id, r.key)
  }

  const res = buildCommit({ ...input, rows, existing })

  // Sonradan başka bir kayıtla girilmiş satır: yeniden girilirse mükerrer olur
  for (const r of rows) {
    const live = input.liveMatches.get(r.stableKey)?.filter(id => !base.ownTxIds.has(id)) ?? []
    const sel = selectedOption(r, input.choices)
    const creates = sel !== null && r.options[sel]?.actions.some(a => a.type === 'create')
    if (creates && live.length) res.problems.push({ rowKey: r.key, message: 'Bu satır sonradan başka bir kayıtla sisteme girilmiş; mükerrer olmasın diye önce o kaydı silin' })
  }

  const again = new Set(res.createdTxIds.filter(id => prevIds.includes(id)))
  const fresh = res.createdTxIds.filter(id => !again.has(id))
  const drop = prevIds.filter(id => !again.has(id))

  // Yeniden yazılan kayıt: yalnız eski yazımla yeni yazım arasındaki farklı
  // alanlar yamalanır (ilk giriş zamanı ve sonradan yapılan düzenlemeler kalır)
  const rewritten = new Set<string>()
  const undo: BatchOp[] = res.undo.filter(op => !(op.kind === 'patchMany' && op.table === 'transactions' && op.patch.deleted_at && op.ids.some(id => res.createdTxIds.includes(id))))
  const ops: BatchOp[] = []
  for (const op of res.ops) {
    if (op.kind !== 'upsert' || op.table !== 'transactions' || !again.has(op.entity.id)) { ops.push(op); continue }
    const id = op.entity.id
    const prev = input.existing.get(id)!
    const patch = fieldPatch(wrote.get(id) ?? prev, op.entity as Transaction)
    if (!Object.keys(patch).length) continue
    // Kategori payları tutara ve türe bağlı: sonradan bölünmüş kaydın türü,
    // tutarı ya da kategorisi buradan değişirse paylar bozulur
    if (isSplitTx(prev) && !('categorySplits' in patch) && ['type', 'amount', 'categoryId'].some(k => k in patch)) {
      res.problems.push({ rowKey: rowOf.get(id) ?? '', message: 'Bu satırın kaydı sonradan kategorilere bölünmüş; türünü, tutarını ya da kategorisini İşlemler sayfasından değiştir' })
      continue
    }
    rewritten.add(id)
    ops.push({ kind: 'patch', table: 'transactions', id, patch })
    const back: Record<string, unknown> = {}
    for (const k of Object.keys(patch)) back[k] = (prev as unknown as Record<string, unknown>)[k] ?? null
    undo.push({ kind: 'patch', table: 'transactions', id, patch: back })
  }
  // Geri alma: yeni girilenler silinir, yeniden yazılanlar eski haline döner
  if (fresh.length) undo.push({ kind: 'patchMany', table: 'transactions', ids: fresh, patch: { deleted_at: input.nowIso } })
  if (drop.length) {
    ops.push({ kind: 'patchMany', table: 'transactions', ids: drop, patch: { deleted_at: input.nowIso } })
    undo.push({ kind: 'patchMany', table: 'transactions', ids: drop, patch: { deleted_at: null } })
  }

  const wasSkipped = new Set(rows.filter(r => {
    const i = selectedOption(r, base.choices)
    return i !== null && r.options[i]?.actions.length === 0
  }).map(r => r.stableKey))
  const unskippedKeys = [...wasSkipped].filter(k => !res.skippedKeys.includes(k))

  return {
    ...res,
    ops, undo,
    createdTxIds: fresh,
    deletedTxIds: [...res.deletedTxIds, ...drop],
    patchedTxIds: [...res.patchedTxIds, ...rewritten],
    // Eski kararın ödemesi zaten borçta: yalnız fark yazılır
    debtPayments: debtDelta(input.existing, ops),
    changed: rows.length,
    unskippedKeys,
    rewrittenTxIds: [...rewritten],
  }
}

/** Var olan kayıtları silen ya da değiştiren karar anahtarları: "Taksitli alımı
 *  iptal et", "Sistemden sil", "Tek iade olarak gir" (sistemdeki taksitli iadeyi
 *  silebilir), "Ekstredeki tutarla düzelt", "Aynı kayıt (tarihi … olsun)" */
const TOUCHING_KEYS = new Set(['cancel-group', 'delete', 'refund-whole', 'fix', 'same'])

/** Yüklenen ekstrenin "Geri al"ı yalnız ekstrenin GİRDİĞİ kayıtları siler; bu
 *  kararlarla silinen/değiştirilen kayıtlar geri gelmez. Onay metni bunu söylesin
 *  diye taslağın kayıtlı kararlarından sayılır (taslak biçimine alan eklenmez). */
export function touchingChoiceCount(choices: Readonly<RowChoices>): number {
  return Object.values(choices).filter(k => TOUCHING_KEYS.has(k)).length
}
