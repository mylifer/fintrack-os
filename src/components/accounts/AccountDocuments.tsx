'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconFileText, IconFileSpreadsheet, IconPhoto, IconShieldCheck } from '@tabler/icons-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import { SelectField } from '@/components/ui/Select'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { useWorkspaceStore } from '@/store'
import {
  archiveDocument, deleteDocument, documentUrl, listDocuments, verifyDocument,
  ArchiveUnavailableError, DOCUMENT_ACCEPT, DOCUMENT_KIND_LABEL,
  type AccountDocument, type ArchiveInput, type DocumentKind,
} from '@/lib/account-documents'
import type { Account } from '@/types'

/* ── Hesabın belge arşivi ────────────────────────────────────────────────────
   Ekstre Yükle'den onaylanan ekstrelerin asıl dosyaları ve elle eklenen
   dökümler / dekontlar (lib/account-documents). Liste her açılışta buluttan
   okunur; bağlantı ve giriş ister. Bankanın beyan ettiği rakamlar (dönem
   borcu, asgari, kapanış bakiyesi) ve ekstrenin kendi içindeki tutarlılığı
   satırda görünür: uyuşmazlık incelemesi buradan başlar. */

const KIND_OPTIONS: { value: DocumentKind; label: string }[] = (['statement', 'account', 'period', 'receipt', 'other'] as DocumentKind[])
  .map(k => ({ value: k, label: DOCUMENT_KIND_LABEL[k] }))

function size(n: number | null): string {
  if (!n) return ''
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

function period(d: AccountDocument): string | null {
  if (d.periodStart && d.periodEnd && d.periodStart !== d.periodEnd) return `${formatDate(d.periodStart, 'd MMM yyyy')} – ${formatDate(d.periodEnd, 'd MMM yyyy')}`
  const one = d.statementDate ?? d.periodEnd ?? d.periodStart
  return one ? formatDate(one, 'd MMM yyyy') : null
}

function FileIcon({ type }: { type: string | null }) {
  const cls = 'size-5 text-muted-foreground shrink-0'
  if (type?.startsWith('image/')) return <IconPhoto className={cls} stroke={1.5} />
  if (type && /csv|excel|spreadsheet|text\/plain/.test(type)) return <IconFileSpreadsheet className={cls} stroke={1.5} />
  return <IconFileText className={cls} stroke={1.5} />
}

/** Bankanın belgeye yazdığı rakamlar, kısa satır olarak. */
function bankFigures(d: AccountDocument): string[] {
  const s = d.summary
  if (!s) return []
  const out: string[] = []
  if (typeof s.debt === 'number') out.push(`Dönem borcu ${formatCurrency(s.debt)}`)
  if (typeof s.minPayment === 'number') out.push(`Asgari ${formatCurrency(s.minPayment)}`)
  if (s.dueDate) out.push(`Son ödeme ${formatDate(s.dueDate, 'd MMM yyyy')}`)
  if (typeof s.openingBalance === 'number') out.push(`Dönem başı ${formatCurrency(s.openingBalance)}`)
  if (typeof s.closingBalance === 'number') out.push(`Dönem sonu ${formatCurrency(s.closingBalance)}`)
  if (typeof s.lineCount === 'number') out.push(`${s.lineCount} satır`)
  return out
}

/** Bir ekstreye ya da hesaba bağlı belgeler: yükle, aç, indir, doğrula, sil. */
export function useAccountDocuments(filter: { accountId?: string; draftId?: string }, enabled = true) {
  const [docs, setDocs] = useState<AccountDocument[] | null>(null)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const { accountId, draftId } = filter
  const reload = useCallback(async () => {
    try {
      const list = await listDocuments({ accountId, draftId })
      setDocs(list); setError(''); setUnavailable(false)
    } catch (err) {
      setDocs([])
      setUnavailable(err instanceof ArchiveUnavailableError)
      setError(err instanceof Error ? err.message : 'Belge arşivine ulaşılamadı.')
    }
  }, [accountId, draftId])
  useEffect(() => {
    if (!enabled) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- bilinçli: buluttaki listeyi açılışta okur (dış durumla eşitleme); state yanıt gelince yazılır
    void reload()
  }, [enabled, reload])
  return { docs, error, unavailable, reload, setDocs }
}

export function DocumentRow({ doc, onDeleted, showStatementLink = true }: {
  doc: AccountDocument
  onDeleted: (id: string) => void
  showStatementLink?: boolean
}) {
  const [busy, setBusy] = useState<'open' | 'download' | 'verify' | 'delete' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const figures = bankFigures(doc)
  const s = doc.summary

  async function open(download: boolean) {
    if (busy) return
    setBusy(download ? 'download' : 'open'); setMsg(null)
    // Açılır pencere engelleyicisi: sekme tıklama ANINDA açılır, adres sonra verilir
    const win = download ? null : window.open('', '_blank')
    try {
      const url = await documentUrl(doc, download)
      if (win) { win.opener = null; win.location.href = url }
      else window.location.href = url
    } catch (err) {
      win?.close()
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Belge açılamadı.' })
    } finally {
      setBusy(null)
    }
  }

  async function verify() {
    if (busy) return
    setBusy('verify'); setMsg(null)
    try {
      const ok = await verifyDocument(doc)
      setMsg(ok
        ? { ok: true, text: `Belge arşivlendiği günden beri değişmedi (SHA-256 ${doc.sha256.slice(0, 12)}…).` }
        : { ok: false, text: 'Uyarı: dosyanın özeti arşivlendiği andakiyle tutmuyor.' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Doğrulanamadı.' })
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (busy) return
    setBusy('delete'); setMsg(null)
    try {
      await deleteDocument(doc)
      onDeleted(doc.id)
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Belge silinemedi.' })
      setBusy(null)
      setConfirm(false)
    }
  }

  return (
    <li className="py-3 flex flex-col gap-1.5" data-testid="account-document">
      <div className="flex items-start gap-3 min-w-0">
        <FileIcon type={doc.type} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground truncate" title={doc.name}>{doc.name}</div>
          <div className="text-xs text-muted-foreground">
            {DOCUMENT_KIND_LABEL[doc.kind] ?? DOCUMENT_KIND_LABEL.other}
            {period(doc) && <> · {period(doc)}</>}
            {s?.bankLabel && <> · {s.bankLabel}</>}
          </div>
        </div>
      </div>
      {figures.length > 0 && (
        <div className="text-xs text-foreground/80 tabular-nums pl-8">{figures.join(' · ')}</div>
      )}
      {s && typeof s.checkOk === 'boolean' && (
        <div className={`text-xs pl-8 ${s.checkOk ? 'text-green-600' : 'text-orange-500'}`}>
          {s.checkOk ? 'Ekstre kendi içinde tutarlı' : `Ekstre kendi içinde ${formatCurrency(Math.abs(s.checkDiff ?? 0))} fark var`}
        </div>
      )}
      {doc.note && <div className="text-xs text-muted-foreground pl-8 whitespace-pre-wrap">{doc.note}</div>}
      <div className="flex flex-wrap items-center gap-1.5 pl-8">
        <span className="text-xs text-muted-foreground mr-1">
          Arşivlendi {formatDate(doc.uploadedAt.slice(0, 10), 'd MMM yyyy')}{doc.size ? ` · ${size(doc.size)}` : ''}
        </span>
        {confirm ? (
          <>
            <span className="text-xs font-medium text-destructive">Belge kalıcı olarak silinsin mi?</span>
            <Button size="xs" variant="danger" disabled={!!busy} onClick={remove}>{busy === 'delete' ? 'Siliniyor…' : 'Sil'}</Button>
            <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => setConfirm(false)}>Vazgeç</Button>
          </>
        ) : (
          <>
            <Button size="xs" variant="secondary" disabled={!!busy} onClick={() => open(false)}>{busy === 'open' ? 'Açılıyor…' : 'Aç'}</Button>
            <Button size="xs" variant="secondary" disabled={!!busy} onClick={() => open(true)}>{busy === 'download' ? 'İndiriliyor…' : 'İndir'}</Button>
            <Button size="xs" variant="ghost" disabled={!!busy} onClick={verify} title="Dosyanın arşivlendiği günden beri değişmediğini denetler">
              <IconShieldCheck className="size-3.5" stroke={1.75} />{busy === 'verify' ? 'Denetleniyor…' : 'Doğrula'}
            </Button>
            {showStatementLink && doc.draftId && (
              <Link href={`/ekstre-yukle/yuklenenler?ekstre=${encodeURIComponent(doc.draftId)}`} className="text-xs font-medium text-primary hover:underline px-1">
                Ekstreyi aç
              </Link>
            )}
            <Button size="xs" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={!!busy} onClick={() => setConfirm(true)}>Sil</Button>
          </>
        )}
      </div>
      {msg && <p className={`text-xs pl-8 ${msg.ok ? 'text-green-600' : 'text-destructive'}`}>{msg.text}</p>}
    </li>
  )
}

/** Dosya seç → tür / dönem / not → arşive ekle. */
export function AddDocumentForm({ accountId, draftId, defaultKind = 'statement', meta, onAdded, onCancel }: {
  accountId: string | null
  draftId?: string | null
  defaultKind?: DocumentKind
  /** Ekstreden gelen tür / dönem / rakamlar: verilirse tür ve dönem sorulmaz */
  meta?: ArchiveInput['meta']
  onAdded: (doc: AccountDocument, duplicate: boolean) => void
  onCancel?: () => void
}) {
  const workspaceId = useWorkspaceStore(s => s.activeId)
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [kind, setKind] = useState<DocumentKind>(defaultKind)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (!file || busy) return
    setBusy(true); setError('')
    try {
      const res = await archiveDocument({
        file, accountId, workspaceId: workspaceId ?? null, kind, draftId: draftId ?? null, note,
        meta: meta ?? { kind, periodStart: from || null, periodEnd: to || from || null, statementDate: to || from || null },
      })
      onAdded(res.doc, res.duplicate)
      setFile(null); setFrom(''); setTo(''); setNote('')
      if (inputRef.current) inputRef.current.value = ''
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Belge arşivlenemedi.')
    } finally {
      setBusy(false)
    }
  }

  const field = 'h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary/50'
  return (
    <div className="rounded-xl border border-border p-4 flex flex-col gap-3" data-testid="add-document-form">
      <input
        ref={inputRef} type="file" accept={DOCUMENT_ACCEPT} className="hidden" aria-label="Arşive eklenecek dosya"
        onChange={e => { setFile(e.target.files?.[0] ?? null); setError('') }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()}>{file ? 'Dosyayı değiştir' : 'Dosya seç'}</Button>
        <span className="text-sm text-muted-foreground truncate min-w-0 flex-1">{file ? file.name : 'PDF, görsel, CSV ya da Excel · en çok 20 MB'}</span>
      </div>
      {!meta && <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Belge türü</span>
          <SelectField value={kind} onChange={e => setKind(e.target.value as DocumentKind)} options={KIND_OPTIONS} className="bg-card" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Dönem başı</span>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Dönem sonu</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className={field} />
        </label>
      </div>}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Not (isteğe bağlı)</span>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={500}
          placeholder="Örn. bankadan alınan resmi hesap dökümü, itiraz dilekçesine ek"
          className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50 resize-none" />
      </label>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Vazgeç</Button>}
        <Button size="sm" onClick={submit} disabled={!file || busy}>{busy ? 'Arşivleniyor…' : 'Arşive ekle'}</Button>
      </div>
    </div>
  )
}

export function AccountDocumentsButton({ account }: { account: Account }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Belgeler</Button>
      {open && <AccountDocumentsModal account={account} onClose={() => setOpen(false)} />}
    </>
  )
}

function AccountDocumentsModal({ account, onClose }: { account: Account; onClose: () => void }) {
  const { docs, error, unavailable, setDocs } = useAccountDocuments({ accountId: account.id })
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState('')

  return (
    <Modal open onClose={onClose} title={`Belge arşivi · ${account.name}`} size="lg">
      <div className="flex flex-col gap-4" data-testid="account-documents">
        <p className="text-sm text-muted-foreground">
          Bu hesaba yüklediğin ekstrelerin ve dökümlerin asılları burada saklanır. Bankayla tutar
          uyuşmazlığı çıkarsa resmi belgeyi buradan açıp karşılaştırabilirsin. Dosyalar değiştirilemez;
          &quot;Doğrula&quot; belgenin arşivlendiği günden beri aynı kaldığını denetler.
        </p>

        {error ? (
          <div className={`rounded-xl border px-4 py-3 text-sm ${unavailable ? 'border-orange-500/30 bg-orange-500/5 text-orange-600' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}>
            {error}
          </div>
        ) : (
          <>
            {notice && <p className="text-sm text-green-600">{notice}</p>}
            {adding ? (
              <AddDocumentForm
                accountId={account.id}
                defaultKind={account.type === 'credit_card' ? 'statement' : 'account'}
                onCancel={() => setAdding(false)}
                onAdded={(doc, duplicate) => {
                  setAdding(false)
                  setNotice(duplicate ? 'Bu dosya zaten arşivdeydi; yeniden yüklenmedi.' : `${doc.name} arşive eklendi.`)
                  setDocs(prev => [doc, ...(prev ?? []).filter(d => d.id !== doc.id)])
                }}
              />
            ) : (
              <div>
                <Button size="sm" variant="secondary" onClick={() => { setAdding(true); setNotice('') }}>Belge ekle</Button>
              </div>
            )}

            {docs === null ? (
              <p className="text-sm text-muted-foreground">Arşiv yükleniyor…</p>
            ) : docs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Bu hesabın arşivinde henüz belge yok. Ekstre Yükle&apos;den onayladığın ekstreler buraya kendiliğinden eklenir.
              </p>
            ) : (
              <ul className="divide-y divide-border/60">
                {docs.map(d => (
                  <DocumentRow key={d.id} doc={d} onDeleted={id => setDocs(prev => (prev ?? []).filter(x => x.id !== id))} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

/** Yüklenen ekstrenin asıl belgesi: listele, yoksa ekle (ekstre başka cihazda
 *  yüklendiyse ya da arşiv sonradan açıldıysa). */
export function StatementDocumentsButton({ draftId, accountId, meta }: {
  draftId: string
  accountId: string | null
  meta: ArchiveInput['meta']
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" className="rounded-lg" onClick={() => setOpen(true)}>Asıl belge</Button>
      {open && <StatementDocumentsModal draftId={draftId} accountId={accountId} meta={meta} onClose={() => setOpen(false)} />}
    </>
  )
}

function StatementDocumentsModal({ draftId, accountId, meta, onClose }: {
  draftId: string
  accountId: string | null
  meta: ArchiveInput['meta']
  onClose: () => void
}) {
  const { docs, error, unavailable, setDocs } = useAccountDocuments({ draftId })
  const [notice, setNotice] = useState('')
  return (
    <Modal open onClose={onClose} title="Ekstrenin asıl belgesi">
      <div className="flex flex-col gap-4" data-testid="statement-documents">
        {error ? (
          <div className={`rounded-xl border px-4 py-3 text-sm ${unavailable ? 'border-orange-500/30 bg-orange-500/5 text-orange-600' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}>
            {error}
          </div>
        ) : docs === null ? (
          <p className="text-sm text-muted-foreground">Arşiv yükleniyor…</p>
        ) : (
          <>
            {docs.length > 0 && (
              <ul className="divide-y divide-border/60">
                {docs.map(d => (
                  <DocumentRow key={d.id} doc={d} showStatementLink={false} onDeleted={id => setDocs(prev => (prev ?? []).filter(x => x.id !== id))} />
                ))}
              </ul>
            )}
            {notice && <p className="text-sm text-green-600">{notice}</p>}
            {docs.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Bu ekstrenin asıl dosyası arşivde yok. Bankadan aldığın PDF&apos;i ya da dökümü ekle; hesabın belge arşivinde de görünür.
              </p>
            )}
            <AddDocumentForm
              accountId={accountId}
              draftId={draftId}
              meta={meta}
              onAdded={(doc, duplicate) => {
                setNotice(duplicate ? 'Bu dosya zaten arşivdeydi; ekstreye bağlandı.' : `${doc.name} arşive eklendi.`)
                setDocs(prev => [doc, ...(prev ?? []).filter(d => d.id !== doc.id)])
              }}
            />
          </>
        )}
      </div>
    </Modal>
  )
}
