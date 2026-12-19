import { supabase } from '@/lib/supabase'
import { isAllWorkspaces } from '@/lib/workspace-context'
import { ALL_WORKSPACES_READ_ONLY_MESSAGE } from '@/lib/workspace-permissions'
import type { ParsedStatement } from '@/lib/statement-import/statement'

/* ── Hesap belge arşivi (Supabase, migration 0032) ──────────────────────────
   Yüklenen ekstre / hesap dökümü / dekont dosyasının ASLI, bağlı olduğu
   hesabın arşivinde saklanır: ileride bankayla tutar uyuşmazlığı çıkınca
   resmi belgeye dönülsün diye.

   • Dosya ÖZEL "statements" kovasına <user_id>/<belge_id>.<uzantı> yoluyla
     yüklenir, küçültülmez ve üzerine yazılamaz (kovada UPDATE politikası yok).
     Açmak için 2 dakikalık imzalı bağlantı üretilir.
   • Satırda SHA-256 özeti durur: aynı dosya ikinci kez arşivlenmez; belge
     sonradan indirilip özeti yeniden hesaplanarak bozulmadığı gösterilebilir
     (verifyDocument).
   • Ekstreden gelen belgede bankanın beyan ettiği rakamlar da saklanır
     (statementDocMeta → summary): uyuşmazlık incelemesi bunlarla başlar.
   • Kişiseldir; çevrimdışı çalışmaz (bağlantı ve oturum ister). */

export const DOCUMENT_BUCKET    = 'statements'
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024
export const DOCUMENT_ACCEPT    = 'application/pdf,.pdf,image/png,image/jpeg,image/webp,.csv,.txt,.xlsx,.xls,text/csv'
const SIGNED_URL_TTL_S = 120

export type DocumentKind = 'statement' | 'period' | 'account' | 'receipt' | 'other'

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  statement: 'Kart ekstresi',
  period:    'Dönem içi döküm',
  account:   'Hesap dökümü',
  receipt:   'Dekont',
  other:     'Diğer belge',
}

/** Bankanın beyan ettiği rakamlar (ekstreden okunan). Tutarlar TL, kart
 *  ekstresinde + borç yönündedir (StatementLine.amount ile aynı sözleşme). */
export interface DocumentSummary {
  bankLabel?: string
  cards?: string[]
  iban?: string
  dueDate?: string | null
  /** Kart: önceki dönem devri, harcama, ücret/faiz, ödemeler, dönem borcu, asgari */
  previous?: number
  spending?: number
  fees?: number
  payments?: number
  debt?: number
  minPayment?: number | null
  /** Vadesiz: dönem başı / sonu bakiyesi */
  openingBalance?: number
  closingBalance?: number
  /** Ekstrenin kendi içinde tutarlılığı: devir + satırlar = dönem borcu */
  checkOk?: boolean
  checkDiff?: number
  /** Satır sayısı ve tutarlı satırların toplamı (borç +, alacak −) */
  lineCount?: number
  lineTotal?: number
}

export interface AccountDocument {
  id: string
  workspaceId: string | null
  accountId: string | null
  kind: DocumentKind
  draftId: string | null
  path: string
  name: string
  type: string | null
  size: number | null
  sha256: string
  bank: string | null
  statementDate: string | null
  periodStart: string | null
  periodEnd: string | null
  note: string | null
  summary: DocumentSummary | null
  uploadedAt: string
  updatedAt: string
}

const EXT_TYPE: Record<string, string> = {
  pdf:  'application/pdf',
  png:  'image/png',
  jpg:  'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  csv:  'text/csv',
  txt:  'text/plain',
  xls:  'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const TYPE_EXT: Record<string, string> = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'text/csv': 'csv', 'text/plain': 'txt', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
}

/** Dosyanın arşivde saklanacağı MIME türü: önce uzantı (Windows CSV'yi
 *  "application/vnd.ms-excel" diye bildirebiliyor), yoksa tarayıcının türü. */
export function documentTypeOf(file: { name: string; type: string }): string | null {
  const ext = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  if (ext && EXT_TYPE[ext]) return EXT_TYPE[ext]
  return TYPE_EXT[file.type] ? file.type : null
}

/** Yükleme öncesi doğrulama; sorun yoksa null. */
export function documentFileError(file: { name: string; type: string; size: number }): string | null {
  if (!documentTypeOf(file)) return 'Yalnız PDF, görsel (PNG/JPG/WebP), CSV ya da Excel dosyası arşivlenebilir.'
  if (file.size > DOCUMENT_MAX_BYTES) return 'Dosya en çok 20 MB olabilir.'
  if (file.size === 0) return 'Dosya boş.'
  return null
}

export function documentPath(userId: string, docId: string, type: string): string {
  return `${userId}/${docId}.${TYPE_EXT[type] ?? 'bin'}`
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/** Toplamlar kuruşta toplanır (ondalık birikim hatası olmasın). */
const toKurus = (n: number) => Math.round(n * 100)

/** Ekstreden arşiv satırının alanları: tür, dönem ve bankanın beyan ettiği rakamlar. */
export function statementDocMeta(st: ParsedStatement): Pick<AccountDocument, 'kind' | 'bank' | 'statementDate' | 'periodStart' | 'periodEnd' | 'summary'> {
  const amounts = st.lines.map(l => l.amount).filter((a): a is number => typeof a === 'number')
  const summary: DocumentSummary = {
    bankLabel: st.bankLabel,
    lineCount: st.lines.length,
    lineTotal: amounts.reduce((s, a) => s + toKurus(a), 0) / 100,
  }
  if (st.cards.length) summary.cards = st.cards
  if (st.dueDate) summary.dueDate = st.dueDate
  if (st.summary) {
    Object.assign(summary, {
      previous: st.summary.previous, spending: st.summary.spending, fees: st.summary.fees,
      payments: st.summary.payments, debt: st.summary.debt, minPayment: st.summary.minPayment,
    })
  }
  if (st.account) {
    summary.iban = st.account.iban
    summary.openingBalance = st.account.openingBalance
    summary.closingBalance = st.account.closingBalance
  }
  // Dönem içi listede ve elle eşlenen dökümde toplam kontrolü yapılamaz: yazılmaz
  if (!st.provisional && !st.mapped) {
    summary.checkOk = st.check.ok
    summary.checkDiff = st.check.diff
  }
  const kind: DocumentKind = st.provisional ? 'period' : st.type === 'checking' ? 'account' : 'statement'
  const dated = st.lines.map(l => l.date).filter((d): d is string => !!d).sort()
  const periodStart = st.account?.periodStart || st.prevStatementDate || dated[0] || null
  const periodEnd = st.account?.periodEnd || st.statementDate || dated[dated.length - 1] || null
  return { kind, bank: st.bank, statementDate: st.statementDate || periodEnd, periodStart, periodEnd, summary }
}

// ── Supabase ────────────────────────────────────────────────────────────────

/** Sunucu tarafı (0032) uygulanmamış: tablo ya da kova yok. */
export class ArchiveUnavailableError extends Error {
  constructor() {
    super('Belge arşivi için sunucu tarafı hazır değil (0032 migration uygulanmamış).')
    this.name = 'ArchiveUnavailableError'
  }
}

function friendly(err: unknown): Error {
  if (err instanceof ArchiveUnavailableError) return err
  const e = err as { message?: string; code?: string } | null
  const msg = err instanceof Error ? err.message : String(e?.message ?? err)
  if (e?.code === 'PGRST205' || e?.code === '42P01' || /bucket not found|could not find the table|does not exist/i.test(msg)) return new ArchiveUnavailableError()
  if (/row-level security|unauthori[sz]ed|jwt|not authenticated|oturum/i.test(msg)) return new Error('Oturum doğrulanamadı. Tekrar giriş yapıp dene.')
  if (/exceeded|too large|payload/i.test(msg)) return new Error('Dosya çok büyük (en çok 20 MB).')
  if (/failed to fetch|network|bağlantı/i.test(msg)) return new Error('Bağlantı yok. Belge arşivi için internet gerekli.')
  return new Error('Belge arşivine ulaşılamadı. Tekrar dene.')
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const id = data.session?.user.id
  if (!id) throw new Error('Belge arşivi için giriş yapman gerekiyor.')
  return id
}

const TABLE = 'account_documents'
const COLUMNS = 'id,workspaceId,accountId,kind,draftId,path,name,type,size,sha256,bank,statementDate,periodStart,periodEnd,note,summary,uploadedAt,updatedAt'

export interface ArchiveInput {
  file: File
  accountId: string | null
  workspaceId: string | null
  kind?: DocumentKind
  draftId?: string | null
  note?: string | null
  /** Ekstreden gelen alanlar (statementDocMeta) ya da elle girilen dönem */
  meta?: Partial<Pick<AccountDocument, 'kind' | 'bank' | 'statementDate' | 'periodStart' | 'periodEnd' | 'summary'>>
}

export interface ArchiveResult {
  doc: AccountDocument
  /** Aynı dosya zaten arşivdeydi: yeniden yüklenmedi, eksik bağlar tamamlandı */
  duplicate: boolean
}

/** Dosyayı arşive yükler ve satırını yazar. Aynı dosya (SHA-256) zaten varsa
 *  yüklemez; hesabı / ekstresi boşsa onları tamamlar. */
export async function archiveDocument(input: ArchiveInput): Promise<ArchiveResult> {
  const { file } = input
  const invalid = documentFileError(file)
  if (invalid) throw new Error(invalid)
  // "Tüm alanlar" birleşik görünümü salt okunur: belge hangi alana ait olurdu?
  if (isAllWorkspaces(input.workspaceId)) throw new Error(ALL_WORKSPACES_READ_ONLY_MESSAGE)
  if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('Bağlantı yok. Belge arşivi için internet gerekli.')
  const userId = await currentUserId()
  const type = documentTypeOf(file)!
  const sha256 = await sha256Hex(await file.arrayBuffer())
  const now = new Date().toISOString()
  const meta = input.meta ?? {}

  try {
    const { data: existing, error: findErr } = await supabase.from(TABLE).select(COLUMNS)
      .eq('sha256', sha256).is('deleted_at', null).limit(1)
    if (findErr) throw findErr
    const prev = existing?.[0] as AccountDocument | undefined
    if (prev) {
      const patch: Partial<AccountDocument> = {}
      // Hesap boşsa tamamlanır; aynı ekstre başka hesaba yeniden onaylandıysa
      // (yanlış hesaba yüklenip geri alınan ekstre) belge de o hesaba taşınır
      if (input.accountId && prev.accountId !== input.accountId && (!prev.accountId || (!!input.draftId && prev.draftId === input.draftId))) {
        patch.accountId = input.accountId
      }
      if (!prev.draftId && input.draftId) patch.draftId = input.draftId
      if (!prev.summary && meta.summary) Object.assign(patch, meta)
      if (!Object.keys(patch).length) return { doc: prev, duplicate: true }
      patch.updatedAt = now
      const { data, error } = await supabase.from(TABLE).update(patch).eq('id', prev.id).select(COLUMNS).single()
      if (error) throw error
      return { doc: data as AccountDocument, duplicate: true }
    }

    const id = crypto.randomUUID()
    const path = documentPath(userId, id, type)
    const { error: upErr } = await supabase.storage.from(DOCUMENT_BUCKET).upload(path, file, { contentType: type, upsert: false })
    if (upErr) throw upErr
    const row = {
      id, workspaceId: input.workspaceId, accountId: input.accountId,
      kind: meta.kind ?? input.kind ?? 'other', draftId: input.draftId ?? null,
      path, name: file.name.slice(0, 200), type, size: file.size, sha256,
      bank: meta.bank ?? null, statementDate: meta.statementDate ?? null,
      periodStart: meta.periodStart ?? null, periodEnd: meta.periodEnd ?? null,
      note: input.note?.trim() || null, summary: meta.summary ?? null,
      uploadedAt: now, updatedAt: now,
    }
    const { data, error } = await supabase.from(TABLE).insert(row).select(COLUMNS).single()
    if (error) {
      // Satır yazılamadıysa sahipsiz dosya kalmasın
      await supabase.storage.from(DOCUMENT_BUCKET).remove([path]).catch(() => {})
      throw error
    }
    return { doc: data as AccountDocument, duplicate: false }
  } catch (err) {
    throw friendly(err)
  }
}

/** Hesabın arşivi (ya da bir ekstreye bağlı belgeler), yeniden eskiye. */
export async function listDocuments(filter: { accountId?: string; draftId?: string }): Promise<AccountDocument[]> {
  await currentUserId()
  let q = supabase.from(TABLE).select(COLUMNS).is('deleted_at', null)
  if (filter.accountId) q = q.eq('accountId', filter.accountId)
  if (filter.draftId) q = q.eq('draftId', filter.draftId)
  const { data, error } = await q.order('statementDate', { ascending: false, nullsFirst: false }).order('uploadedAt', { ascending: false })
  if (error) throw friendly(error)
  return (data ?? []) as AccountDocument[]
}

export async function updateDocument(id: string, patch: Partial<Pick<AccountDocument, 'note' | 'accountId' | 'kind' | 'periodStart' | 'periodEnd' | 'statementDate'>>): Promise<AccountDocument> {
  const { data, error } = await supabase.from(TABLE).update({ ...patch, updatedAt: new Date().toISOString() }).eq('id', id).select(COLUMNS).single()
  if (error) throw friendly(error)
  return data as AccountDocument
}

/** Kısa ömürlü imzalı bağlantı; download verilirse dosya o adla iner. */
export async function documentUrl(doc: Pick<AccountDocument, 'path' | 'name'>, download = false): Promise<string> {
  const { data, error } = await supabase.storage.from(DOCUMENT_BUCKET)
    .createSignedUrl(doc.path, SIGNED_URL_TTL_S, download ? { download: doc.name } : undefined)
  if (error || !data?.signedUrl) throw friendly(error ?? new Error('url'))
  return data.signedUrl
}

/** Belgeyi indirip özetini yeniden hesaplar: arşivlendiği günden beri değişmediyse true. */
export async function verifyDocument(doc: Pick<AccountDocument, 'path' | 'sha256'>): Promise<boolean> {
  const { data, error } = await supabase.storage.from(DOCUMENT_BUCKET).download(doc.path)
  if (error || !data) throw friendly(error ?? new Error('download'))
  return (await sha256Hex(await data.arrayBuffer())) === doc.sha256
}

/** Satır silindi damgası alır, dosya kovadan silinir. */
export async function deleteDocument(doc: Pick<AccountDocument, 'id' | 'path'>): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await supabase.from(TABLE).update({ deleted_at: now, updatedAt: now }).eq('id', doc.id)
  if (error) throw friendly(error)
  const { error: rmErr } = await supabase.storage.from(DOCUMENT_BUCKET).remove([doc.path])
  if (rmErr) console.error('[documents:remove]', rmErr)
}

/** Hesap silinirken: kullanıcının tüm arşiv dosyaları. Kova yoksa sessizce geçer. */
export async function removeAllDocuments(): Promise<void> {
  const userId = await currentUserId()
  const bucket = supabase.storage.from(DOCUMENT_BUCKET)
  for (;;) {
    const { data, error } = await bucket.list(userId, { limit: 100 })
    if (error) {
      if (/bucket not found/i.test(error.message)) return
      throw friendly(error)
    }
    if (!data?.length) return
    const { error: rmErr } = await bucket.remove(data.map(o => `${userId}/${o.name}`))
    if (rmErr) throw friendly(rmErr)
    if (data.length < 100) return
  }
}
