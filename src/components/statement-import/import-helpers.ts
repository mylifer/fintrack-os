/* Ekstre yükleme ekranının ekran durumuna bağlı olmayan yardımcıları. */
import { isOrderMail, pageLines, parseOrderMail, parseOrderTable, type FoodOrder } from '@/lib/orders/order-mail'
import { decodeCsvBytes, parseCsvRecords } from '@/lib/utils/csv'
import { isLegacyXls, isZip, readXlsxRows } from '@/lib/utils/xlsx'
import { useAccountStore, useTransactionStore, useWorkspaceStore } from '@/store'
import { statementKind, useStatementDraftsStore, type StatementDraft } from '@/store/statement-drafts.store'
import { pushStamp } from '@/lib/utils/account-reconcile'
import { localBatch } from '@/lib/sync/engine'
import { foldText } from '@/lib/auto-category'
import { formatDate, localDay } from '@/lib/utils/date'
import { readPdfPages } from '@/lib/statement-import/pdf-text'
import { readImagesText } from '@/lib/statement-import/ocr'
import { parseScreenshots, parseStatement, type ParsedStatement } from '@/lib/statement-import/statement'
import { type ImportPlan } from '@/lib/statement-import/classify'
import { bankDiff, statementStamp } from '@/lib/statement-import/bank-diff'
import { type CommittedBaseline } from '@/lib/statement-import/history'
import type { BatchOp } from '@/lib/sync/engine'

/** Sıraya alınmış belge; PDF'i baştan okunabildiyse ayrıştırılmış hali saklanır */
export interface QueueItem { file: File; parsed?: ParsedStatement }

/** Sıralama: vadesiz hesap dökümü → kart ekstresi → okunamayanlar (sütun eşleme) */
export const queueRank = (it: QueueItem) => (!it.parsed ? 2 : it.parsed.type === 'credit_card' ? 1 : 0)

/** Ekstrenin aslının belge arşivine yüklenme durumu */
export interface ArchiveState { state: 'saving' | 'saved' | 'duplicate' | 'failed' | 'none'; text?: string }

export interface DoneState {
  calendar: number
  created: number
  people: number
  deleted: number
  patched: number
  undo: BatchOp[]
  skippedKeys: string[]
  /** Yüklenmiş ekstrede "girme"den "gir"e çevrilen satırlar (geri almada hafızaya döner) */
  unskippedKeys: string[]
  accountId: string
  undone: boolean
  /** Banka rakamı tuttuğu için kendiliğinden atılan mutabakat damgasının tarihi */
  stamped: string | null
  /** Onaylanan ekstrenin kimliği ve onaydan önceki hali (geri almada geri konur) */
  draftId: string | null
  draftBefore?: StatementDraft
}

/** Bütün kayıtlar ve uzak değişiklikler yüklendikten sonra planın imzası:
 *  onay anında yeniden hesaplanan plan farklıysa yazma yapılmaz. */
export const planSignature = (p: ImportPlan) => p.rows.map(r => `${r.stableKey}:${r.status}:${r.match?.txIds.join(',') ?? ''}`).join('|')

// Kart ekstresi kartlara, vadesiz döküm kart dışı hesaplara yüklenir
export const accountFits = (a: { type: string; isArchived?: boolean }, st: ParsedStatement | null) =>
  !a.isArchived && (!st || st.type === 'credit_card' ? a.type === 'credit_card' : a.type !== 'credit_card')

/** Buluttaki taslakları çek (başka cihazda başlanan ekstre); ağ yavaşsa beklemeden devam */
export function syncDrafts(): Promise<unknown> {
  return Promise.race([useStatementDraftsStore.getState().sync(), new Promise(r => setTimeout(r, 4000))])
}

/** Çalışma alanının adı (bildirimlerde) */
export function wsName(id: string | null | undefined): string {
  const ws = useWorkspaceStore.getState().workspaces
  return (id ? ws.find(w => w.id === id) : ws.find(w => w.isDefault))?.name ?? 'başka bir'
}

/** Onaylanmış ekstrenin kararları: liste onay anındaki haliyle kurulur (history.ts) */
export function baselineOf(d: Pick<StatementDraft, 'committedAt' | 'createdTxIds' | 'choices' | 'edits'>): CommittedBaseline | null {
  return d.committedAt ? { ownTxIds: new Set(d.createdTxIds ?? []), committedAt: d.committedAt, choices: d.choices, edits: d.edits } : null
}

/** Yüklenmiş ekstre açılınca gösterilen bilgi */
export function committedNotice(d: Pick<StatementDraft, 'committedAt'>, st: ParsedStatement): string {
  const at = d.committedAt ? formatDate(localDay(d.committedAt), 'd MMM yyyy') : ''
  return `${statementKind(st) === 'period' ? 'Bu dönem içi liste' : 'Bu ekstre'} ${at} tarihinde onaylandı. Liste ilk yüklediğin haliyle, verdiğin kararlarla gösteriliyor (“Girme” dediklerin dahil). Bir kararı değiştirip kaydedersen yalnız o satır güncellenir.`
}

/** Hesap önerisi: kayıtlarıyla en çok eşleşen hesap (kart ekstresinde kart,
 *  vadesiz dökümde kart dışı hesap); eşitlikte adı bankayı içeren */
export function bestAccount(st: ParsedStatement, plan: (st: ParsedStatement, accId: string) => ImportPlan | null) {
  const scored = useAccountStore.getState().accounts
    .filter(a => !a.isArchived && accountFits(a, st))
    .map(a => ({ id: a.id, name: a.name, matched: plan(st, a.id)?.matchedLines ?? 0, byName: foldText(a.name).includes(st.bank) }))
  scored.sort((x, y) => (y.matched - x.matched) || (Number(y.byName) - Number(x.byName)))
  return scored[0] ?? null
}

export const isImageFile = (f: File) => /^image\/(png|jpeg|webp)$/.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name)

/** Sıraya alırken belgeyi önceden okumayı dener; okunamazsa sıranın sonuna kalır */
export async function tryParse(file: File): Promise<ParsedStatement | undefined> {
  try {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return parseStatement(await readPdfPages(await file.arrayBuffer()))
    if (isImageFile(file)) return parseScreenshots(await readImagesText([file]))
  } catch { /* tanınmadı: sütun eşleme adımında açılır */ }
  return undefined
}

/* Otomatik mutabakat: onaydan sonra sistem bakiyesi bankanın rakamıyla
   kuruşu kuruşuna tutuyorsa hesaba "şu tarihte tuttu" damgası atılır
   (kullanıcı bunu Bakiye Eşitle ile elle yapıyordu). Tutmuyorsa hiçbir şey
   yazılmaz; fark ekranda nedenleriyle açıklanır. Geri al damgayı da kaldırır.
   Kayıtlar zaten yazılmış olduğundan buradaki bir hata onayı bozmaz. */
export async function autoStamp(st: ParsedStatement, accId: string): Promise<{ through: string; op: BatchOp } | null> {
  try {
    const acc = useAccountStore.getState().accounts.find(a => a.id === accId)
    const stamp = statementStamp(acc ? bankDiff(st, acc, useTransactionStore.getState().transactions, 0) : null, new Date().toISOString())
    if (!acc || !stamp) return null
    const before = acc.reconciliations
    const after = pushStamp(before, stamp)
    await localBatch([{ kind: 'patch', table: 'accounts', id: acc.id, patch: { reconciliations: after } }], { source: 'import' })
    useAccountStore.setState(s => ({ accounts: s.accounts.map(a => a.id === acc.id ? { ...a, reconciliations: after } : a) }))
    return { through: stamp.through, op: { kind: 'patch', table: 'accounts', id: acc.id, patch: { reconciliations: before ?? null } } }
  } catch (err) {
    console.error('[statement-import:auto-stamp]', err)
    return null
  }
}

/** Yemek siparişi mailleri/listesi seçilen dosyalardan ayrılır; kalanlar ekstre olarak okunur */
export async function splitOrderFiles(files: File[]): Promise<{ orders: FoodOrder[]; unread: number; rest: File[]; found: boolean }> {
  const out = { orders: [] as FoodOrder[], unread: 0, rest: [] as File[], found: false }
  for (const f of files) {
    let r: { orders: FoodOrder[]; unread: number } | null = null
    try {
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        const lines = pageLines(await readPdfPages(await f.arrayBuffer()))
        if (isOrderMail(lines)) r = parseOrderMail(lines)
      } else if (/\.(csv|txt|xlsx)$/i.test(f.name)) {
        const bytes = await f.arrayBuffer()
        if (!isLegacyXls(bytes)) r = parseOrderTable(isZip(bytes) ? readXlsxRows(bytes) : parseCsvRecords(decodeCsvBytes(bytes)))
      }
    } catch { /* okunamadı: hatayı ekstre yolu söyler */ }
    if (!r) { out.rest.push(f); continue }
    out.found = true
    out.orders.push(...r.orders)
    out.unread += r.unread
  }
  return out
}
