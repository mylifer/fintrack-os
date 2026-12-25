/* İşlem deposunun ortak yardımcıları: damgalama, onay kapısı, silme, sıralama. */
import { db } from '@/lib/db'
import type { CategorySplit, Debt, Transaction, TxHistorySource } from '@/types'
import { today } from '@/lib/utils/date'
import { useDebtStore, debtPaymentPatches } from './debts.store'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, localBatch, type BatchOp } from '@/lib/sync/engine'
import { baseAmount, baseSnapshot } from '@/lib/utils/fx'
import { toMinor } from '@/lib/utils/money'
import { splitsAreValid, primarySplitCategoryId } from '@/lib/utils/categorySplits'

// Snapshot the base-currency (TRY) value at write time (S2/S3). Every creation
// path funnels through the store, so stamping here covers the form, refunds,
// reconciliation ghosts, investment-linked txs and recurring generation.
// If the FX rate isn't available yet (foreign tx created before prices load),
// leave amountTry UNSET rather than stamping a wrong raw value — baseAmount()
// then converts it live once rates arrive (L3). TRY always has a rate (1).
export function withBase(tx: Transaction): Transaction {
  const snap = baseSnapshot(tx.amount, tx.currency)
  return snap === null ? tx : { ...tx, amountTry: snap }
}

// Var olan bir satırın yeni TL damgası — update() ile AYNI kural: yalnız tutar
// ya da para birimi GERÇEKTEN değiştiyse yeniden damgalanır; kur yoksa damga
// temizlenir (null: eski damga yeni tutara ait değil). Değişmediyse
// `undefined` döner → damgaya dokunulmaz (Ocak'taki $100'ın açıklamasını
// düzeltmek onu bugünkü kurla yeniden damgalamasın). Taksitli grubu topluca
// düzenleyen yollar eskiden withBase kullanıyordu: tutar değişmese de döviz
// grubu bugünkü kurla damgalanıyor, kur yokken değişen tutarda eski damga
// kalıyordu.
export function restampedAmountTry(cur: Transaction, next: Pick<Transaction, 'amount' | 'currency'>): number | null | undefined {
  const changed = toMinor(next.amount) !== toMinor(cur.amount) || next.currency !== cur.currency
  return changed ? baseSnapshot(next.amount, next.currency) : undefined
}

// Çoklu kategori değişmezini tek noktadan uygular: paylar geçerliyse (2+ pay,
// hepsinin kategorisi dolu, toplam tutara tam eşit) `categoryId` EN BÜYÜK payla
// damgalanır; geçersiz/tek paysa alan tamamen düşer ve işlem sıradan tek
// kategorili satır olarak yaşar. Böylece "bölünmüş ama toplamı tutmayan" satır
// hiçbir yazma yolundan içeri sızamaz (form dışından gelen import/refund dahil).
export function splitsEqual(a: readonly CategorySplit[] | undefined, b: readonly CategorySplit[] | undefined): boolean {
  if (!a || !b) return a === b
  return a.length === b.length && a.every((s, i) => s.categoryId === b[i].categoryId && toMinor(s.amount) === toMinor(b[i].amount))
}

export function withSplits(tx: Transaction): Transaction {
  const splits = tx.categorySplits
  if (!splitsAreValid(splits, tx.amount)) {
    if (splits === undefined) return tx
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { categorySplits: _drop, ...rest } = tx
    return rest as Transaction
  }
  return { ...tx, categoryId: primarySplitCategoryId(splits) ?? tx.categoryId }
}

// Onay kapısı (bildirim merkezi): gelecek tarihli YENİ işlemler 'pending' doğar —
// tarihi gelince otomatik post olmaz, bildirim merkezinde onay bekler. Çağıran
// approvalStatus'u açıkça verdiyse (örn. tekrarlayan üretimi 'approved' yazar)
// dokunulmaz. Mevcut satırlar bu yoldan geçmez; null/undefined = legacy davranış.
export function withApproval(tx: Transaction): Transaction {
  if (tx.approvalStatus !== undefined) return tx
  if (tx.date.slice(0, 10) > today()) return { ...tx, approvalStatus: 'pending' }
  return tx
}

export function investRank(tx: Transaction): number {
  if (!tx.icon) return 10
  if (tx.description.includes('Alım')) return 0
  if (tx.description.includes('Kâr') || tx.description.includes('Zarar')) return 6
  return 5
}

// Silinen satır(lar) çalışma alanları arası bir transferin bacağıysa, karşı
// bacak(lar)ı ham Dexie'den bulur. Sıradan transferde tek karşı bacak vardır ve
// başka alana aittir (bu store'da YÜKLÜ DEĞİL). Borç ödemeli transferde üç
// bacak vardır (kaynak gider + hedef giriş + hedef borç ödemesi): hedef alanın
// iki bacağı aktif alandaysa bellekte de bulunur — çağıran onları da düşürür.
export async function findTransferPeers(group: Transaction[]): Promise<Transaction[]> {
  const seen = new Set(group.map(t => t.id))
  const linkIds = new Set(group.flatMap(t => (t.workspaceTransferId ? [t.workspaceTransferId] : [])))
  const peers: Transaction[] = []
  for (const linkId of linkIds) {
    const rows = await db.transactions.where('workspaceTransferId').equals(linkId).toArray()
    for (const p of rows) {
      if (seen.has(p.id) || !isLive(p)) continue
      seen.add(p.id)
      peers.push(p)
    }
  }
  return peers
}

/** Satırları (ve karşı bacaklarını) tombstone'lar ya da geri getirir; bağlı
 *  borç ödemelerini geri alır ya da yeniden uygular — HEPSİ tek IndexedDB
 *  işleminde (denetim #22). Eskiden her satır ve her borç ayrı yazılıyordu:
 *  araya giren bir sekme kapanışı taksit grubunun bir kısmını silinmiş, borcu
 *  yarı geri alınmış bırakabiliyordu. Borç tutarı TRY tabanlıdır (baseAmount). */
export async function setDeletedWithDebts(
  group: Transaction[], peers: Transaction[], deleted: boolean, source: TxHistorySource = 'form',
): Promise<void> {
  // Karşı bacaklar da borç ödemesi taşıyabilir (alanlar arası borç ödemesi):
  // borç başka alandaysa bellekte yoktur → debtPaymentPatches Dexie'den okur.
  const patches = await debtPaymentPatches(
    [...group, ...peers].filter(t => t.debtId).map(t => ({ debtId: t.debtId!, amount: baseAmount(t) })),
    deleted ? -1 : 1,
  )
  await localBatch([
    {
      kind: 'patchMany', table: 'transactions',
      ids: [...group.map(t => t.id), ...peers.map(t => t.id)],
      patch: { deleted_at: deleted ? new Date().toISOString() : null },
    },
    ...[...patches].map(([id, patch]): BatchOp => ({ kind: 'patch', table: 'debts', id, patch })),
  ], { source })
  useDebtStore.getState().applyLocal(patches)
}

/** İşlem yazması + (varsa) borç yamaları tek IndexedDB işleminde (veri
 *  denetimi #5). Yama yoksa eski tek satırlık yazma (localUpsert/localPatch). */
export async function writeWithDebts(
  op: Extract<BatchOp, { kind: 'upsert' | 'patch' }>, source: TxHistorySource,
  debtPatches?: Map<string, Partial<Debt>>,
): Promise<void> {
  if (!debtPatches?.size) {
    if (op.kind === 'upsert') await localUpsert('transactions', op.entity, { source })
    else await localPatch('transactions', op.id, op.patch, { source })
    return
  }
  await localBatch([
    op,
    ...[...debtPatches].map(([id, patch]): BatchOp => ({ kind: 'patch', table: 'debts', id, patch })),
  ], { source })
  useDebtStore.getState().applyLocal(debtPatches)
}

/** Silinen grup + karşı bacakları bellekteki listeden düşürür. `removed`,
 *  bellekte bulunan karşı bacaklardır (undo onları geri ekler). */
export function dropRemoved(all: Transaction[], group: Transaction[], peers: Transaction[]) {
  const groupIds = new Set(group.map(t => t.id))
  const peerIds = new Set(peers.map(t => t.id))
  const removed = all.filter(t => peerIds.has(t.id))
  const remaining = all.filter(t => !groupIds.has(t.id) && !peerIds.has(t.id))
  return { removed, remaining }
}

export function txSortComparator(a: Transaction, b: Transaction): number {
  const d = b.date.localeCompare(a.date)
  if (d !== 0) return d
  const ca = b.createdAt.localeCompare(a.createdAt)
  if (ca !== 0) return ca
  return investRank(a) - investRank(b)
}
