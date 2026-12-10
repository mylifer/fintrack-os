'use client'

import { useState, useRef, useEffect } from 'react'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import { getUserId } from '@/lib/auth'
import { stampForRestore, externalIconHosts, stripExternalIcons, type BackupData } from '@/lib/backup-sync'
import { restoreFromBackup } from '@/lib/backup-restore'
import {
  createCloudBackup, listCloudBackups, fetchCloudBackupPayload,
  readSnapshot, totalRecords, BACKUP_KIND_LABELS, type CloudBackupMeta,
} from '@/lib/auto-backup'
import { reloadAllStores } from '@/lib/reload-stores'
import { sharedOwnedWorkspaceIds } from '@/lib/sharing'
import { useWorkspaceStore } from '@/store/workspace.store'

/* ── Types ───────────────────────────────────────────────────── */

interface BackupFile {
  version: number
  exportedAt: string
  data: {
    accounts:               unknown[]
    transactions:           unknown[]
    categories:             unknown[]
    budgets:                unknown[]
    debts:                  unknown[]
    investmentTransactions: unknown[]
    people:                 unknown[]
    recurringTransactions:  unknown[]
    // Ödeme Takibi — yoksa (eski yedek) mevcut kayıtlara dokunulmaz
    paymentPlans?:          unknown[]
    paymentOccurrences?:    unknown[]
    // Birikim Hedefleri — aynı kural
    savingsGoals?:          unknown[]
    // İşlem Kuralları — aynı kural
    transactionRules?:      unknown[]
    // Çalışma alanları — yoksa (eski yedek) mevcut alanlara dokunulmaz
    workspaces?:            unknown[]
  }
}

const TABLE_LABELS: Record<keyof BackupFile['data'], string> = {
  accounts:               'Hesap',
  transactions:           'İşlem',
  categories:             'Kategori',
  budgets:                'Bütçe',
  debts:                  'Borç',
  investmentTransactions: 'Yatırım İşlemi',
  people:                 'Kişi',
  recurringTransactions:  'Tekrarlayan İşlem',
  paymentPlans:           'Ödeme Planı',
  paymentOccurrences:     'Ödeme Kaydı',
  savingsGoals:           'Birikim Hedefi',
  transactionRules:       'İşlem Kuralı',
  workspaces:             'Çalışma Alanı',
}

/* ── Per-record validation (type-confusion hardening) ─────────────
 *
 * A backup file is fully user-controllable (it can be hand-crafted or corrupted)
 * and on import it is bulk-written to Dexie AND pushed to Supabase via an
 * authoritative cloud-replace. Without per-record checks, a malformed file could
 * inject rows with wrong primitive types (e.g. `amount` as a string, missing
 * `id`) straight into local + cloud storage — a type-confusion / integrity risk
 * that would corrupt every downstream aggregation (balances, budgets, PnL).
 *
 * This is deliberately proportionate: a single-user app importing its own file
 * behind a destructive-action confirmation needs corruption/type-confusion
 * detection, not a full schema validator. We check, per table, that `id` is a
 * non-empty string, that money/amount/quantity fields are finite numbers, and
 * that key date/string fields are strings. Enums, optional fields and referential
 * integrity are intentionally NOT enforced here.
 *
 * Policy: REJECT-ALL. If ANY record fails we throw and abort the whole import
 * (surfacing the existing error UI). This matches the app's UX — the restore is
 * an all-or-nothing atomic replace of both Dexie and the cloud, and silently
 * skipping records would produce a partial restore (missing transactions →
 * wrong balances), which is worse than refusing a bad file for a finance app.
 */

const isStr        = (v: unknown): v is string  => typeof v === 'string'
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isFiniteNum  = (v: unknown): v is number  => typeof v === 'number' && Number.isFinite(v)
// Optional numeric: absent/null is fine, but if present it must be a finite number.
const isOptFiniteNum = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v))

type RecordGuard = (r: Record<string, unknown>) => boolean

const RECORD_GUARDS: Record<keyof BackupFile['data'], RecordGuard> = {
  accounts: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.type) && isStr(r.currency) &&
    isFiniteNum(r.initialBalance) && isStr(r.color) &&
    isOptFiniteNum(r.creditLimit),
  transactions: r =>
    isNonEmptyStr(r.id) && isStr(r.type) && isFiniteNum(r.amount) &&
    isOptFiniteNum(r.amountTry) && isStr(r.currency) && isNonEmptyStr(r.date) &&
    isNonEmptyStr(r.accountId) && isStr(r.description),
  categories: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.icon) && isStr(r.color) &&
    isStr(r.scope) && isFiniteNum(r.sortOrder),
  budgets: r =>
    isNonEmptyStr(r.id) && isNonEmptyStr(r.categoryId) && isFiniteNum(r.amount) &&
    isStr(r.period) && isFiniteNum(r.alertThreshold),
  debts: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.type) && isStr(r.direction) &&
    isFiniteNum(r.totalAmount) && isFiniteNum(r.paidAmount) && isStr(r.startDate),
  investmentTransactions: r =>
    isNonEmptyStr(r.id) && isStr(r.type) && isStr(r.asset) &&
    isFiniteNum(r.quantity) && isFiniteNum(r.pricePerUnit) && isNonEmptyStr(r.date),
  people: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.role),
  recurringTransactions: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.type) && isFiniteNum(r.amount) &&
    isStr(r.currency) && isNonEmptyStr(r.accountId) && isStr(r.frequency) &&
    isNonEmptyStr(r.startDate) && isNonEmptyStr(r.nextDueDate),
  paymentPlans: r =>
    isNonEmptyStr(r.id) && isStr(r.targetKind) && isNonEmptyStr(r.targetId) &&
    isOptFiniteNum(r.amount) && isOptFiniteNum(r.dayOfMonth) &&
    typeof r.isActive === 'boolean' && isStr(r.createdAt),
  paymentOccurrences: r =>
    isNonEmptyStr(r.id) && isStr(r.targetKind) && isNonEmptyStr(r.targetId) &&
    isNonEmptyStr(r.month) && isOptFiniteNum(r.amount) && isOptFiniteNum(r.paidAmount) &&
    isStr(r.createdAt),
  savingsGoals: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isFiniteNum(r.targetAmount) &&
    isOptFiniteNum(r.savedAmount) && isStr(r.color) && isStr(r.createdAt),
  transactionRules: r =>
    isNonEmptyStr(r.id) && isNonEmptyStr(r.pattern) && isStr(r.matchKind) &&
    isOptFiniteNum(r.minAmount) && isOptFiniteNum(r.maxAmount) && isFiniteNum(r.sortOrder) &&
    typeof r.isActive === 'boolean' && isStr(r.createdAt) &&
    (r.tags === undefined || r.tags === null || (Array.isArray(r.tags) && r.tags.every(isStr))),
  workspaces: r =>
    isNonEmptyStr(r.id) && isStr(r.name) && isStr(r.createdAt) &&
    (r.isDefault === undefined || r.isDefault === null || typeof r.isDefault === 'boolean'),
}

/* ── Helpers ─────────────────────────────────────────────────── */

function validateBackup(raw: unknown): BackupFile {
  const b = raw as BackupFile
  if (!b?.version || !b?.exportedAt || !b?.data) throw new Error('Geçersiz yedek formatı.')
  for (const key of ['accounts', 'transactions', 'categories', 'budgets', 'debts'] as const) {
    if (!Array.isArray(b.data[key])) throw new Error(`"${key}" alanı eksik veya bozuk.`)
  }
  // Tables added in later versions — treat missing as empty arrays (backward compat)
  b.data.investmentTransactions ??= []
  b.data.people                 ??= []
  b.data.recurringTransactions  ??= []

  // Every remaining table must be an array too (later-version tables may have
  // been present-but-wrong-typed rather than absent).
  for (const key of ['investmentTransactions', 'people', 'recurringTransactions'] as const) {
    if (!Array.isArray(b.data[key])) throw new Error(`"${key}" alanı eksik veya bozuk.`)
  }
  // Ödeme Takibi ve Birikim Hedefi tabloları bilerek boş diziye ÇEVRİLMEZ:
  // anahtarın yokluğu "bu yedek o tabloyu bilmiyor" demektir ve geri yükleme
  // mevcut kayıtları korur. Varsa dizi olmalı.
  for (const key of ['paymentPlans', 'paymentOccurrences', 'savingsGoals', 'transactionRules', 'workspaces'] as const) {
    if (b.data[key] !== undefined && !Array.isArray(b.data[key])) throw new Error(`"${key}" alanı bozuk.`)
  }

  // Per-record type-confusion guard (reject-all): abort on the first bad row.
  for (const key of Object.keys(RECORD_GUARDS) as Array<keyof BackupFile['data']>) {
    const rows  = b.data[key]
    if (!rows) continue // opsiyonel tablo (Ödeme Takibi / Hedefler) bu yedekte yok
    const guard = RECORD_GUARDS[key]
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      if (typeof row !== 'object' || row === null || Array.isArray(row) ||
          !guard(row as Record<string, unknown>)) {
        throw new Error(
          `"${TABLE_LABELS[key]}" kayıtlarından biri geçersiz (satır ${i + 1}). ` +
          'Yedek dosyası bozuk veya elle değiştirilmiş olabilir.',
        )
      }
    }
  }

  return b
}

/* ── Component ───────────────────────────────────────────────── */

export function BackupManager() {
  const fileRef = useRef<HTMLInputElement>(null)

  const [exporting,   setExporting]   = useState(false)
  // 'idle' | 'local' (writing Dexie) | 'cloud' (bulk-syncing Supabase)
  const [importPhase, setImportPhase] = useState<'idle' | 'local' | 'cloud'>('idle')
  const [preview,     setPreview]     = useState<BackupFile | null>(null)
  // F6: dış adresli hesap ikonları varsayılan olarak ayıklanır (bkz. backup-sync)
  const [keepExternalIcons, setKeepExternalIcons] = useState(false)
  // Aileyle paylaştığım alanlar: geri yükleme onları da yedekteki hâline
  // döndürür (aile üyelerinin sonradan girdikleri dahil) — önizlemede uyarılır.
  const [sharedFor, setSharedFor] = useState<{ preview: unknown; ids: string[] } | null>(null)
  const workspaces = useWorkspaceStore(s => s.workspaces)
  useEffect(() => {
    if (!preview) return
    let alive = true
    sharedOwnedWorkspaceIds().then(ids => {
      if (alive && ids) setSharedFor({ preview, ids })
    }).catch(() => {})
    return () => { alive = false }
  }, [preview])
  const sharedNames = preview && sharedFor?.preview === preview
    ? sharedFor.ids.map(id => workspaces.find(w => w.id === id)?.name ?? 'Paylaşılan alan')
    : []
  const [fileName,    setFileName]    = useState('')
  const [error,       setError]       = useState('')
  const [success,     setSuccess]     = useState('')

  // Bulut yedekleri
  const [cloudBackups, setCloudBackups] = useState<CloudBackupMeta[] | null>(null)
  const [cloudError,   setCloudError]   = useState('')
  // '' (boşta) | 'create' | işlem yapılan snapshot'ın id'si
  const [cloudBusy,    setCloudBusy]    = useState('')

  const importing = importPhase !== 'idle'

  /* ── Export ─────────────────────────────────────────────── */

  async function handleExport() {
    setExporting(true)
    setError('')
    try {
      // readSnapshot ile AYNI kaynak: manuel dosya ile bulut snapshot'ı birebir
      // aynı kapsamı taşımalı. Eskiden burada tablolar tek tek okunuyordu ve
      // tombstone filtresi yalnızca bir tarafa eklenseydi ikisi ayrışırdı.
      const data = await readSnapshot()

      const backup: BackupFile = {
        version:    2,
        exportedAt: new Date().toISOString(),
        data,
      }

      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a    = Object.assign(document.createElement('a'), {
        href:     url,
        download: `fintrack-backup-${new Date().toISOString().slice(0, 10)}.json`,
      })
      a.click()
      URL.revokeObjectURL(url)

      flash('success', 'Yedek başarıyla indirildi.')
    } catch {
      setError('Yedek alınırken bir hata oluştu.')
    } finally {
      setExporting(false)
    }
  }

  /* ── Cloud backups ───────────────────────────────────────── */

  useEffect(() => { void refreshCloud() }, [])

  async function refreshCloud() {
    try {
      setCloudBackups(await listCloudBackups())
      setCloudError('')
    } catch (e) {
      console.warn('[backup:cloud-list]', e)
      setCloudBackups([])
      setCloudError('Bulut yedeklerine şu an ulaşılamıyor.')
    }
  }

  async function handleCloudBackupNow() {
    setCloudBusy('create')
    setError('')
    try {
      const created = await createCloudBackup('manual')
      if (!created) {
        setError('Yedeklenecek veri bulunamadı veya oturum yok.')
      } else {
        flash('success', 'Bulut yedeği oluşturuldu.')
        await refreshCloud()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bulut yedeği oluşturulamadı.')
    } finally {
      setCloudBusy('')
    }
  }

  // Snapshot'ı indirip mevcut önizleme/onay akışına sokar: kullanıcı yine
  // aynı "mevcut veriler silinecek" uyarısını görüp onaylamadan hiçbir şey olmaz.
  async function handleCloudRestore(b: CloudBackupMeta) {
    setCloudBusy(b.id)
    setError('')
    try {
      const backup = validateBackup(await fetchCloudBackupPayload(b.id))
      setPreview(backup)
      setKeepExternalIcons(false)
      setFileName(`Bulut yedeği — ${cloudDate(b.created_at)}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bulut yedeği okunamadı.')
    } finally {
      setCloudBusy('')
    }
  }

  async function handleCloudDownload(b: CloudBackupMeta) {
    setCloudBusy(b.id)
    setError('')
    try {
      const payload = await fetchCloudBackupPayload(b.id)
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a    = Object.assign(document.createElement('a'), {
        href:     url,
        download: `fintrack-cloud-backup-${b.created_at.slice(0, 10)}.json`,
      })
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bulut yedeği indirilemedi.')
    } finally {
      setCloudBusy('')
    }
  }

  function cloudDate(iso: string): string {
    return new Date(iso).toLocaleString('tr-TR', {
      day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })
  }

  /* ── File select ─────────────────────────────────────────── */

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''   // allow re-selecting the same file
    if (!file) return

    setError('')
    setFileName(file.name)
    setPreview(null)

    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const backup = validateBackup(JSON.parse(ev.target?.result as string))
        setPreview(backup)
      setKeepExternalIcons(false)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Dosya okunamadı.')
      }
    }
    reader.onerror = () => setError('Dosya okunamadı.')
    reader.readAsText(file)
  }

  /* ── Import ─────────────────────────────────────────────── */
  // readSnapshot (tüm Dexie tablolarının kopyası) @/lib/auto-backup'tan gelir —
  // otomatik bulut yedeğiyle aynı kapsamı kullanır. Geri yüklemenin kendisi
  // (önce bulut, sonra cihaz; paylaşılan alanlar korunur) @/lib/backup-restore'da.

  // Merkezi yeniden yükleme (lib/reload-stores): FK sırası, ödeme takibi ve
  // bakiye yeniden hesabı dahil. Eskiden burada ayrı bir kopya vardı ve
  // recomputeBalances çağırmadığı için geri yükleme sonrası hesaplar yalnız
  // açılış bakiyesini gösteriyordu (kenar çubuğu Net Varlık dahil).
  // Çalışma alanları önce: geri yüklenen veri başka (yedekteki) bir alana ait
  // olabilir — aktif alan çözülmeden yüklenen store'lar onu göstermezdi.
  async function reloadStores() {
    await useWorkspaceStore.getState().load()
    await reloadAllStores()
  }

  async function handleImport() {
    if (!preview) return
    setError('')

    // Geri yükleme bulutla birlikte yapılır: bağlantı yokken hiç başlamaz
    // (eskiden yarıda kalıp bekleyen değişiklikleri siliyordu — veri denetimi #2).
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('İnternet bağlantın yok. Geri yükleme bulutla birlikte yapılır; bağlantı gelince yeniden dene. Verilerine dokunulmadı.')
      return
    }

    // Cloud-first restore needs a signed-in user; abort before touching anything.
    let userId: string | undefined
    try { userId = await getUserId() } catch { userId = undefined }
    if (!userId) {
      setError('Oturum bulunamadı. Buluta geri yükleme için giriş yapman gerekiyor.')
      return
    }

    const data = stampForRestore(keepExternalIcons
      ? preview.data as BackupData
      : stripExternalIcons(preview.data as BackupData))

    let snapshot: BackupData
    try {
      snapshot = await readSnapshot()
    } catch (e) {
      console.error('[backup:snapshot]', e)
      setError('Mevcut veriler okunamadı. Geri yükleme iptal edildi.')
      return
    }

    // Düğme güvenlik yedeği alınırken de kilitli kalsın (çift tıklama)
    setImportPhase('cloud')
    try {
      // Güvenlik ağı: geri yüklemeden önce mevcut durumun bulut snapshot'ını al.
      // Best-effort — snapshot alınamasa bile kullanıcının onayladığı geri
      // yükleme devam eder.
      await createCloudBackup('pre-restore', snapshot)
        .then(() => refreshCloud())
        .catch(e => console.warn('[backup:pre-restore]', e))

      const outcome = await restoreFromBackup(data, userId, phase => setImportPhase(phase))
      switch (outcome.status) {
        case 'offline':
          setError('İnternet bağlantın yok. Geri yükleme bulutla birlikte yapılır; bağlantı gelince yeniden dene. Verilerine dokunulmadı.')
          return
        case 'cloud-failed':
          // Cihaza hiç dokunulmadı; bekleyen değişiklikler kuyrukta duruyor.
          console.error('[backup:restore:cloud]', outcome.error)
          setError('Yedek buluta geri yüklenemedi. Bu cihazdaki verilerine ve gönderilmeyi bekleyen değişikliklerine dokunulmadı. Bağlantını kontrol edip yeniden dene.')
          return
        case 'local-failed':
          // Bulut geri yüklendi; cihaz tam çekişle buluta eşitlenir.
          console.error('[backup:restore:local]', outcome.error)
          await reloadStores().catch(e => console.error('[backup:reload-after-local-fail]', e))
          setPreview(null)
          setFileName('')
          setError('Yedek buluta geri yüklendi ama bu cihaza yazılamadı. Sayfayı yenile; veriler buluttan yeniden gelir.')
          return
        case 'done':
          break
      }

      setPreview(null)
      setFileName('')
      // Geri yükleme tamamlandı (bulut + cihaz). Ekranı yenilemenin hatası
      // geri yüklemeyi geri almaz.
      try {
        await reloadStores()
      } catch (e) {
        console.error('[backup:reload]', e)
        flash('success', 'Yedek geri yüklendi. Görünümü güncellemek için sayfayı yenile.')
        return
      }
      if (outcome.outboxTablesFailed) setError('Yedek geri yüklendi, ancak ödeme takibi, hedef ve kural kayıtları geri yüklenemedi.')
      else flash('success', 'Yedek geri yüklendi ve buluta senkronize edildi.')
    } finally {
      setImportPhase('idle')
    }
  }

  /* ── Helpers ─────────────────────────────────────────────── */

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (flashTimerRef.current) clearTimeout(flashTimerRef.current) }, [])

  function flash(type: 'success' | 'error', msg: string) {
    if (type === 'success') {
      setSuccess(msg)
      // Önceki zamanlayıcıyı iptal et: eski flash yenisini erken söndürmesin
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
      flashTimerRef.current = setTimeout(() => setSuccess(''), 4000)
    } else {
      setError(msg)
    }
  }

  /* ── Render ──────────────────────────────────────────────── */

  return (
    <Card className="overflow-hidden gap-0 py-0">
      <CardHeader className="px-5 py-4 border-b border-border">
        <span className="text-xs font-semibold text-muted-foreground">Yedekleme</span>
      </CardHeader>

      <CardContent className="p-5 flex flex-col gap-5">

        {/* ── Export ── */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold">Yedek Al</div>
            <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              Tüm verilerinizi (hesaplar, işlemler, kategoriler, bütçeler, borçlar, yatırımlar)
              JSON dosyası olarak indirin.
            </div>
          </div>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="flex-shrink-0 px-4 h-9 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/85 disabled:opacity-40 transition-colors"
          >
            {exporting ? '...' : 'Dışa Aktar'}
          </button>
        </div>

        <div className="border-t border-border" />

        {/* ── Import ── */}
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold">Yedekten Geri Yükle</div>
              <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                Daha önce aldığınız JSON yedeğini seçin.{' '}
                <span className="text-destructive font-medium">Mevcut tüm veriler silinir.</span>
              </div>
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              className="flex-shrink-0 px-4 h-9 rounded-xl border border-border text-xs font-semibold text-foreground hover:bg-accent transition-colors"
            >
              Dosya Seç
            </button>
          </div>

          <input ref={fileRef} type="file" accept=".json" onChange={handleFileChange} className="hidden" />

          {/* Preview card */}
          {preview && (
            <div className="rounded-xl border border-border overflow-hidden">
              {/* File info */}
              <div className="px-4 py-3 bg-background flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground truncate">{fileName}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Yedek tarihi: {new Date(preview.exportedAt).toLocaleString('tr-TR', {
                      day: '2-digit', month: 'long', year: 'numeric',
                      hour: '2-digit', minute: '2-digit',
                    })}
                  </div>
                </div>
                <button
                  onClick={() => { setPreview(null); setFileName('') }}
                  className="w-6 h-6 flex-shrink-0 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground text-xs transition-colors"
                >✕</button>
              </div>

              {/* Record counts */}
              <div className="px-4 py-3 flex flex-wrap gap-2">
                {(Object.keys(TABLE_LABELS) as Array<keyof BackupFile['data']>).map(key => {
                  const count = preview.data[key]?.length ?? 0
                  if (count === 0) return null
                  return (
                    <span
                      key={key}
                      className="text-xs font-semibold px-2.5 py-1 rounded-full bg-muted/50 text-foreground"
                    >
                      {count} {TABLE_LABELS[key]}
                    </span>
                  )
                })}
              </div>

              {/* F6 — dış adresli ikonlar */}
              {(() => {
                const hosts = externalIconHosts(preview.data as BackupData)
                if (hosts.length === 0) return null
                return (
                  <div className="px-4 py-3 border-t border-border flex flex-col gap-2">
                    <p className="text-xs text-foreground">
                      Bu yedekteki hesap ikonları dış adreslerden yükleniyor: <span className="font-semibold">{hosts.join(', ')}</span>.
                      Güvenlik için bu ikonlar geri yüklemede kaldırılacak.
                    </p>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={keepExternalIcons}
                        onChange={e => setKeepExternalIcons(e.target.checked)}
                        className="rounded accent-primary"
                      />
                      Kaldırma — bu yedeği ben oluşturdum
                    </label>
                  </div>
                )
              })()}

              {/* Warning + confirm */}
              <div className="px-4 py-3 border-t border-border bg-destructive/[0.06] flex flex-col gap-2">
                <p className="text-xs text-destructive font-medium">
                  Bu işlem geri alınamaz. Mevcut tüm verileriniz silinecek ve yedeğinizdeki veriler yüklenecek.
                </p>
                {sharedNames.length > 0 && (
                  <p className="text-xs text-destructive" data-testid="restore-shared-warning">
                    Aileyle paylaştığın alanlar da ({sharedNames.join(', ')}) yedekteki hâline döner: aile üyelerinin
                    yedekten sonra girdiği kayıtlar silinir.
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => { setPreview(null); setFileName('') }}
                    className="flex-1 h-9 rounded-xl border border-border bg-card text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                  >
                    İptal
                  </button>
                  <button
                    onClick={handleImport}
                    disabled={importing}
                    className="flex-1 h-9 rounded-xl bg-destructive text-white text-xs font-semibold hover:bg-destructive/80 disabled:opacity-40 transition-colors"
                  >
                    {importPhase === 'cloud'
                      ? 'Buluta senkronize ediliyor...'
                      : importPhase === 'local'
                        ? 'Geri Yükleniyor...'
                        : 'Evet, Geri Yükle'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-border" />

        {/* ── Cloud backups ── */}
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold">Bulut Yedekleri</div>
              <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                Verileriniz uygulama açıldığında günde bir kez otomatik olarak buluta
                yedeklenir; her geri yükleme öncesinde de güvenlik yedeği alınır.
                Son 14 otomatik yedek saklanır.
              </div>
            </div>
            <button
              onClick={handleCloudBackupNow}
              disabled={cloudBusy !== '' || importing}
              className="flex-shrink-0 px-4 h-9 rounded-xl border border-border text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-40 transition-colors"
            >
              {cloudBusy === 'create' ? 'Yedekleniyor...' : 'Şimdi Yedekle'}
            </button>
          </div>

          {cloudError && (
            <div className="text-xs text-muted-foreground px-4 py-2.5 bg-muted/40 rounded-xl leading-relaxed">
              {cloudError} Otomatik yedekleme için Supabase&apos;de
              0005_user_backups.sql migration&apos;ının uygulanmış olması gerekir.
            </div>
          )}

          {cloudBackups === null ? (
            <div className="text-xs text-muted-foreground px-1">Yükleniyor...</div>
          ) : cloudBackups.length === 0 && !cloudError ? (
            <div className="text-xs text-muted-foreground px-1">Henüz bulut yedeği yok.</div>
          ) : (
            <div className="flex flex-col gap-2">
              {cloudBackups.map(b => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {cloudDate(b.created_at)}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {BACKUP_KIND_LABELS[b.kind]} · {totalRecords(b.counts)} kayıt
                    </div>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <button
                      onClick={() => handleCloudDownload(b)}
                      disabled={cloudBusy !== ''}
                      className="px-3 h-8 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
                    >
                      İndir
                    </button>
                    <button
                      onClick={() => handleCloudRestore(b)}
                      disabled={cloudBusy !== '' || importing}
                      className="px-3 h-8 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-40 transition-colors"
                    >
                      {cloudBusy === b.id ? '...' : 'Geri Yükle'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Messages */}
        {error && (
          <div className="text-xs text-destructive font-medium px-4 py-2.5 bg-destructive/10 rounded-xl leading-relaxed">
            {error}
          </div>
        )}
        {success && (
          <div className="text-xs text-green-600 font-medium px-4 py-2.5 bg-green-600/10 rounded-xl">
            {success}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
