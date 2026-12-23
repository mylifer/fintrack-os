'use client'

import Link from 'next/link'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { archiveDocument, statementDocMeta } from '@/lib/account-documents'
import { useRouter, useSearchParams } from 'next/navigation'
import { IconFileTypePdf, IconLoader2, IconCircleCheck, IconAlertTriangle, IconArrowBackUp } from '@tabler/icons-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { SelectField } from '@/components/ui/Select'
import { useAccountStore, useCategoryStore, usePaymentsStore, usePeopleStore, useTransactionStore, useWorkspaceStore } from '@/store'
import { planIdFor } from '@/lib/payments/ids'
import { cardCalendarUpdate, type CalendarUpdate } from '@/lib/statement-import/card-calendar'
import { draftIdCandidates, draftIdFor, isCommitted, statementKind, useStatementDraftsStore, type StatementDraft } from '@/store/statement-drafts.store'
import { alreadyCovered, pushStamp, statementCoverage } from '@/lib/utils/account-reconcile'
import { rowInWorkspace } from '@/lib/workspace-context'
import { localBatch, lastPullWasAuthoritative } from '@/lib/sync/engine'
import { foldText, recipientCategory } from '@/lib/auto-category'
import { cn } from '@/lib/utils'
import { useEscapeKey } from '@/lib/hooks/useEscapeKey'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, localDay, today } from '@/lib/utils/date'
import { readPdfPages } from '@/lib/statement-import/pdf-text'
import { readImagesText } from '@/lib/statement-import/ocr'
import { parseScreenshots, parseStatement, UnrecognizedStatementError, type ParsedStatement } from '@/lib/statement-import/statement'
import { buildMappedStatement, gridToTable, guessMapping, pdfToTable, tableSignature, type ColumnMapping, type StatementTable } from '@/lib/statement-import/column-map'
import { forgetMapping, loadMapping, rememberMapping } from '@/lib/statement-import/mapping-memory'
import { decodeCsvBytes, parseCsvRecords } from '@/lib/utils/csv'
import { isLegacyXls, isZip, readXlsxRows } from '@/lib/utils/xlsx'
import { useRulesStore } from '@/store/rules.store'
import { buildImportPlan, txIdFromSeed, type ImportPlan, type PlanRow, type RowOption } from '@/lib/statement-import/classify'
import { buildAccountPlan } from '@/lib/statement-import/classify-account'
import { bankDiff, statementStamp } from '@/lib/statement-import/bank-diff'
import { sortNewestFirst, withManualOptions } from '@/lib/statement-import/manual-options'
import { StatementBankIcon } from './StatementCardHeader'
import { StatementDiffExplainer, type DiffPreview } from './StatementDiffExplainer'
import { db } from '@/lib/db'
import { useDebtStore, debtPaymentPatches } from '@/store/debts.store'
import type { Debt } from '@/types'
import { buildCommit, commitEffect, optionForEdit, recipientEdit, remapByStableKey, rowTitle, selectedOption, withRecommended, type RowChoices, type RowEdit } from '@/lib/statement-import/commit'
import { categoryTargets, decisionTargets, recipientTargets, selectedDraft, type BulkDecision } from '@/lib/statement-import/bulk'
import { forgetSkipped, loadSkipped, rememberSkipped } from '@/lib/statement-import/skip-memory'
import { buildHistoryCommit, changedRows, skippedAsOf, transactionsAsOf, type CommittedBaseline } from '@/lib/statement-import/history'
import type { BatchOp } from '@/lib/sync/engine'
import { PreviewList, STATUS_META } from './PreviewList'
import { RowModal } from './RowModal'
import { BulkEditBar } from './BulkEditBar'
import { ColumnMapper } from './ColumnMapper'

type Step = 'upload' | 'reading' | 'mapping' | 'preview' | 'saving' | 'done'

/** Sıraya alınmış belge; PDF'i baştan okunabildiyse ayrıştırılmış hali saklanır */
interface QueueItem { file: File; parsed?: ParsedStatement }

/** Sıralama: vadesiz hesap dökümü → kart ekstresi → okunamayanlar (sütun eşleme) */
const queueRank = (it: QueueItem) => (!it.parsed ? 2 : it.parsed.type === 'credit_card' ? 1 : 0)

interface DoneState {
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
const planSignature = (p: ImportPlan) => p.rows.map(r => `${r.stableKey}:${r.status}:${r.match?.txIds.join(',') ?? ''}`).join('|')

// Kart ekstresi kartlara, vadesiz döküm kart dışı hesaplara yüklenir
const accountFits = (a: { type: string; isArchived?: boolean }, st: ParsedStatement | null) =>
  !a.isArchived && (!st || st.type === 'credit_card' ? a.type === 'credit_card' : a.type !== 'credit_card')

/** Buluttaki taslakları çek (başka cihazda başlanan ekstre); ağ yavaşsa beklemeden devam */
function syncDrafts(): Promise<unknown> {
  return Promise.race([useStatementDraftsStore.getState().sync(), new Promise(r => setTimeout(r, 4000))])
}

/** Çalışma alanının adı (bildirimlerde) */
function wsName(id: string | null | undefined): string {
  const ws = useWorkspaceStore.getState().workspaces
  return (id ? ws.find(w => w.id === id) : ws.find(w => w.isDefault))?.name ?? 'başka bir'
}

/** Onaylanmış ekstrenin kararları: liste onay anındaki haliyle kurulur (history.ts) */
function baselineOf(d: Pick<StatementDraft, 'committedAt' | 'createdTxIds' | 'choices' | 'edits'>): CommittedBaseline | null {
  return d.committedAt ? { ownTxIds: new Set(d.createdTxIds ?? []), committedAt: d.committedAt, choices: d.choices, edits: d.edits } : null
}

/** Yüklenmiş ekstre açılınca gösterilen bilgi */
function committedNotice(d: Pick<StatementDraft, 'committedAt'>, st: ParsedStatement): string {
  const at = d.committedAt ? formatDate(localDay(d.committedAt), 'd MMM yyyy') : ''
  return `${statementKind(st) === 'period' ? 'Bu dönem içi liste' : 'Bu ekstre'} ${at} tarihinde onaylandı. Liste ilk yüklediğin haliyle, verdiğin kararlarla gösteriliyor (“Girme” dediklerin dahil). Bir kararı değiştirip kaydedersen yalnız o satır güncellenir.`
}

/** Hesap önerisi: kayıtlarıyla en çok eşleşen hesap (kart ekstresinde kart,
 *  vadesiz dökümde kart dışı hesap); eşitlikte adı bankayı içeren */
function bestAccount(st: ParsedStatement, plan: (st: ParsedStatement, accId: string) => ImportPlan | null) {
  const scored = useAccountStore.getState().accounts
    .filter(a => !a.isArchived && accountFits(a, st))
    .map(a => ({ id: a.id, name: a.name, matched: plan(st, a.id)?.matchedLines ?? 0, byName: foldText(a.name).includes(st.bank) }))
  scored.sort((x, y) => (y.matched - x.matched) || (Number(y.byName) - Number(x.byName)))
  return scored[0] ?? null
}

export function StatementImport({ incoming, onIncomingRead }: {
  /** iPhone uygulamasından paylaşılan dosyalar (useOrbitInbox) */
  incoming?: { id: string; files: File[] } | null
  onIncomingRead?: (id: string) => void
}) {
  const accounts     = useAccountStore(s => s.accounts)
  const transactions = useTransactionStore(s => s.transactions)
  const people       = usePeopleStore(s => s.people)
  const categories   = useCategoryStore(s => s.categories)
  const rules        = useRulesStore(s => s.rules)

  const fileRef = useRef<HTMLInputElement>(null)
  /** Okunan asıl dosya(lar): onayda hesabın belge arşivine yüklenir. Taslak
   *  başka cihazda/sonradan açıldıysa boştur (PDF taslağa yazılmaz). */
  const sourceFiles = useRef<File[]>([])
  // Birden çok belge birlikte yüklenince sıraya alınır: biri onaylanınca sıradakine
  // geçilir (kullanıcı seçimi B, 12 Ara 2026). Hesap dökümleri önce işlenir ki
  // karttan yapılan ödeme girilmiş olsun, kart ekstresinde "zaten var" görünsün.
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [queueAt, setQueueAt] = useState(0)
  const [readingNote, setReadingNote] = useState('')
  const [archive, setArchive] = useState<{ state: 'saving' | 'saved' | 'duplicate' | 'failed' | 'none'; text?: string } | null>(null)
  const [step, setStep]             = useState<Step>('upload')
  const [error, setError]           = useState('')
  const [notice, setNotice]         = useState('')
  const [fileName, setFileName]     = useState('')
  const [statement, setStatement]   = useState<ParsedStatement | null>(null)
  const [accountId, setAccountId]   = useState('')
  const [suggested, setSuggested]   = useState<{ id: string; matched: number } | null>(null)
  const [choices, setChoices]       = useState<RowChoices>({})
  const [edits, setEdits]           = useState<Record<string, RowEdit>>({})
  const [query, setQuery]           = useState('')
  const [openKey, setOpenKey]       = useState<string | null>(null)
  const [dragging, setDragging]     = useState(false)
  const [done, setDone]             = useState<DoneState | null>(null)
  const [undoing, setUndoing]       = useState(false)
  const [offlineOk, setOfflineOk]   = useState(false)
  const [draftId, setDraftId]       = useState<string | null>(null)
  /** Yüklenmiş (onaylanmış) ekstre açıksa onaylanan kararlar: liste ilk yüklemedeki
   *  gibi kurulur, yalnız değiştirilen satırlar yazılır */
  const [baseline, setBaseline]     = useState<CommittedBaseline | null>(null)
  /** Açık ekstrenin ait olduğu çalışma alanı (açıldığı ya da yüklendiği an) */
  const [draftWs, setDraftWs]       = useState<string | null | undefined>(undefined)
  const [applyCalendar, setApplyCalendar] = useState(true)
  const [closedSections, setClosedSections] = useState<Record<string, boolean>>({ exists: true, info: true })
  const [highlightKey, setHighlightKey] = useState<string | null>(null)
  const [showTodo, setShowTodo]     = useState(false)
  // "Kalanlar" açılır listesi Radix dışı bir katman → Esc ile kapanır.
  const todoRef = useRef<HTMLDivElement>(null)
  useEscapeKey(showTodo, () => setShowTodo(false), todoRef)
  /** Toplu düzenleme: seçim modu, seçili satırlar ve son işlemin sonucu */
  const [selecting, setSelecting]   = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set())
  const [bulkMsg, setBulkMsg]       = useState('')
  // Tanınmayan ekstre: elle sütun eşleme (column-map.ts)
  const [table, setTable]           = useState<StatementTable | null>(null)
  const [mapping, setMapping]       = useState<ColumnMapping | null>(null)
  const [mapLabel, setMapLabel]     = useState('')
  const [remembered, setRemembered] = useState<string | null>(null)
  const payPlans       = usePaymentsStore(s => s.plans)
  const payOccurrences = usePaymentsStore(s => s.occurrences)

  const router       = useRouter()
  const searchParams = useSearchParams()
  const workspaceId  = useWorkspaceStore(s => s.activeId)
  const drafts       = useStatementDraftsStore(s => s.drafts)
  const saveDraft    = useStatementDraftsStore(s => s.save)
  useEffect(() => { useStatementDraftsStore.getState().load() }, [])
  const draftCount = drafts.filter(d => !isCommitted(d) && (!workspaceId || rowInWorkspace(d, workspaceId))).length
  const committedCount = drafts.filter(d => isCommitted(d) && (!workspaceId || rowInWorkspace(d, workspaceId))).length

  const candidates = useMemo(() => accounts.filter(a => accountFits(a, statement)), [accounts, statement])
  const account = accounts.find(a => a.id === accountId)

  /* Mükerrer yükleme uyarısı: seçilen hesap bu dönemi KAPSIYORSA söylenir.
     Kapsama onaylanmış ekstrelerin en geç dönem sonundan türetilir; bu
     taslağın kendisi hariç tutulur, yoksa yüklenmiş bir ekstreyi yeniden
     açmak kendi kendini "zaten kapsanıyor" diye uyarır. */
  /* Yükleme ekranındaki kapsama listesi: "hangi hesap hangi tarihe kadar
     yüklü". Mükerrer yüklemeyi dosyayı seçmeden ÖNCE engeller. */
  const coverageList = useMemo(() => {
    const out: { id: string; name: string; through: string }[] = []
    for (const a of accounts) {
      if (a.isArchived) continue
      const cov = statementCoverage(drafts, a.id)
      if (cov) out.push({ id: a.id, name: a.name, through: cov.through })
    }
    return out.sort((x, y) => y.through.localeCompare(x.through))
  }, [accounts, drafts])

  const covered = useMemo(() => {
    if (!statement || !accountId) return null
    const others = drafts.filter(d => d.id !== draftId)
    const cov = statementCoverage(others, accountId)
    return alreadyCovered(cov, statement.statementDate) ? cov : null
  }, [statement, accountId, drafts, draftId])

  /** Ekstrenin planı. `base` verilirse (yüklenmiş ekstre) onay anındaki kayıtlarla:
   *  bu ekstrenin girdikleri ve sonradan girilenler eşleşmez, bu ekstrede verilen
   *  "girme" kararları hafızadan sayılmaz — satırlar ilk yüklemedeki gibi sorulur. */
  const makePlan = useCallback((st: ParsedStatement, accId: string, base?: CommittedBaseline | null): ImportPlan | null => {
    const acc = useAccountStore.getState().accounts.find(a => a.id === accId)
    if (!acc) return null
    const all = useTransactionStore.getState().transactions
    // Bu hesabın ekstrelerinden girilmiş kayıtlar bankanın tarihini taşır: yalnız aynı günde eşleşir
    const importedTxIds = new Set(useStatementDraftsStore.getState().drafts
      .filter(d => d.accountId === accId).flatMap(d => d.createdTxIds ?? []))
    const build = (skipped: ReadonlySet<string>) => sortNewestFirst(withManualOptions((st.type === 'checking' ? buildAccountPlan : buildImportPlan)({
      statement: st, account: acc, accounts: useAccountStore.getState().accounts,
      transactions: base ? transactionsAsOf(all, base) : all, people: usePeopleStore.getState().people, categories: useCategoryStore.getState().categories,
      todayStr: today(), skipped, rules: useRulesStore.getState().rules, importedTxIds,
    })))
    const skipped = loadSkipped(accId)
    if (!base) return build(skipped)
    return build(skippedAsOf(skipped, build(skipped).rows, base.choices))
  }, [])

  // Plan, store'daki her değişiklikte (başka cihazdan gelen kayıt dahil) yeniden hesaplanır
  const plan = useMemo(() => {
    if (!statement || !accountId) return null
    void transactions; void people; void categories; void accounts; void rules
    return makePlan(statement, accountId, baseline)
  }, [statement, accountId, baseline, transactions, people, categories, accounts, rules, makePlan])

  // Yüklenmiş ekstrede bugünkü kayıtlarla eşleşmeler: sonradan başka yoldan girilen
  // satır, kararı "gir"e çevrilirse mükerrer olmasın
  const liveMatches = useMemo(() => {
    if (!baseline || !statement || !accountId) return null
    void transactions; void people; void categories; void accounts; void rules
    const live = makePlan(statement, accountId)
    return new Map((live?.rows ?? []).filter(r => r.match).map(r => [r.stableKey, r.match!.txIds]))
  }, [baseline, statement, accountId, transactions, people, categories, accounts, rules, makePlan])

  const existing = useMemo(() => new Map(transactions.map(t => [t.id, t])), [transactions])

  // Önerilen kararlar baştan uygulanır (yalnız yeni yüklemede): kullanıcı yalnız önerisi
  // olmayanlara karar verir, yanlış olanı değiştirir. Taslağa kullanıcının kararları
  // yazılır; otomatikler her açılışta yeniden hesaplanır.
  const { choices: decisions, auto: autoKeys } = useMemo(
    () => (plan && !baseline ? withRecommended(plan.rows, choices) : { choices, auto: new Set<string>() }),
    [plan, baseline, choices],
  )

  const preview = useMemo(() => {
    if (!plan || !accountId) return null
    const input = {
      rows: plan.rows, choices: decisions, edits, accountId, existing, people, workspaceId,
      nowIso: new Date().toISOString(), todayStr: today(), newId: () => 'preview',
    }
    return baseline
      ? buildHistoryCommit({ ...input, base: baseline, liveMatches: liveMatches ?? new Map() })
      : { ...buildCommit(input), changed: 0, unskippedKeys: [] as string[], rewrittenTxIds: [] as string[] }
  }, [plan, decisions, edits, accountId, existing, people, workspaceId, baseline, liveMatches])

  // Fark açıklaması (onaydan önce): nedenin düzeltileceği satır. Henüz
  // yazılmamış kayıt → onu yaratan satır; ekstre satırı → onu içeren satır.
  const diffPreview = useMemo<DiffPreview | null>(() => {
    if (!plan || !preview) return null
    const rowOfTx = new Map<string, string>()
    for (const r of plan.rows) {
      const i = selectedOption(r, decisions)
      if (i === null) continue
      for (const a of r.options[i]?.actions ?? []) {
        if (a.type !== 'create') continue
        const seed = a.draft.idSeed
        const n = a.draft.installments?.amounts.length ?? 0
        for (const id of [txIdFromSeed(seed), txIdFromSeed(seed, 'ws-link'), txIdFromSeed(seed, 'ws-in'), txIdFromSeed(seed, 'ws-debt'),
          ...Array.from({ length: n }, (_, k) => txIdFromSeed(seed, k + 1))]) rowOfTx.set(id, r.key)
      }
    }
    return {
      ops: preview.ops,
      rowFor: (c, newTx) => {
        const viaTx = c.txIds.find(id => newTx.has(id) && rowOfTx.has(id))
        if (viaTx) return rowOfTx.get(viaTx)!
        if (c.kind === 'missing' && c.line !== undefined) return plan.rows.find(r => r.lines.includes(c.line!))?.key ?? null
        return null
      },
      onOpenRow: key => setOpenKey(key),
      blockedBy: key => preview.problems.find(p => p.rowKey === key && p.message !== 'Karar verilmedi')?.message ?? null,
    }
  }, [plan, preview, decisions])

  // Ekstrenin kesim / son ödeme tarihleri → Kart Takvimi (hesap seçiliyse)
  const calendarFor = useCallback((st: ParsedStatement, accId: string): CalendarUpdate | null => {
    const acc = useAccountStore.getState().accounts.find(a => a.id === accId)
    // Dönem içi liste kesim/son ödeme tarihi taşımaz
    if (!acc || acc.type !== 'credit_card' || st.provisional) return null
    const { plans, occurrences } = usePaymentsStore.getState()
    return cardCalendarUpdate({
      statement: st, account: acc, plan: plans.find(p => p.id === planIdFor('card', acc.id)),
      occurrences, nowIso: new Date().toISOString(),
    })
  }, [])
  const calendar = useMemo(() => {
    if (!statement || !accountId) return null
    void accounts; void payPlans; void payOccurrences
    return calendarFor(statement, accountId)
  }, [statement, accountId, accounts, payPlans, payOccurrences, calendarFor])

  // ── Yükleme ──────────────────────────────────────────────────────────────
  const isImageFile = (f: File) => /^image\/(png|jpeg|webp)$/.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name)

  async function readFiles(files: File[]) {
    setError('')
    setNotice('')
    if (!files.length) return
    if (files.length > 1 && files.every(isImageFile)) {
      // Uzun dönem içi listesi: aşağı kaydırarak alınmış ekran görüntüleri birlikte okunur
      setQueue([]); setQueueAt(0)
      sourceFiles.current = files
      setStep('reading')
      try {
        const pages = await readImagesText(files)
        await openStatement(parseScreenshots(pages), `${files.length} ekran görüntüsü`)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ekran görüntüleri okunamadı.')
        setStep('upload')
      }
      return
    }
    if (files.length === 1) {
      setQueue([]); setQueueAt(0)
      sourceFiles.current = files
      await openFile(files[0])
      return
    }
    // Çoklu belge: her biri okunup türüne göre sıralanır, sonra tek tek açılır
    setStep('reading')
    setReadingNote(`${files.length} belge okunuyor…`)
    const items: QueueItem[] = []
    for (const f of files) items.push({ file: f, parsed: await tryParse(f) })
    items.sort((a, b) => queueRank(a) - queueRank(b))
    setQueue(items)
    setReadingNote('')
    await openQueueItem(items, 0)
  }

  // iPhone'dan paylaşılan dosyalar: seçilmiş gibi okunur. Açık bir önizleme varsa
  // kapanır; kararları zaten taslakta kayıtlı.
  const openIncoming = useEffectEvent(async (pack: { id: string; files: File[] }) => {
    reset()
    if (pack.files.length) await readFiles(pack.files)
    else setError('Paylaşılan dosya okunamadı. Dosyayı aşağıdan seçerek yükle.')
    onIncomingRead?.(pack.id)
  })
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- bilinçli: uygulamadan (dış durum) gelen dosya, kullanıcı seçmiş gibi okunur
    if (incoming) void openIncoming(incoming)
  }, [incoming])

  /** Sıradaki belgeyi açar (onaylandıktan ya da kapatıldıktan sonra) */
  async function openQueueItem(items: QueueItem[], i: number) {
    const it = items[i]
    if (!it) return
    setQueueAt(i)
    sourceFiles.current = [it.file]
    await openFile(it.file, it.parsed)
  }

  /** Sıraya alırken belgeyi önceden okumayı dener; okunamazsa sıranın sonuna kalır */
  async function tryParse(file: File): Promise<ParsedStatement | undefined> {
    try {
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return parseStatement(await readPdfPages(await file.arrayBuffer()))
      if (isImageFile(file)) return parseScreenshots(await readImagesText([file]))
    } catch { /* tanınmadı: sütun eşleme adımında açılır */ }
    return undefined
  }

  /** Tek belgeyi okur ve önizlemeye açar */
  async function openFile(file: File, parsed?: ParsedStatement) {
    setError('')
    setNotice('')
    if (parsed) {
      setStep('reading')
      try {
        await openStatement(parsed, file.name)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Dosya okunamadı.')
        setStep('upload')
      }
      return
    }
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
    const isImage = isImageFile(file)
    const isSheet = /\.(csv|txt|xlsx?)$/i.test(file.name) || file.type === 'text/csv' || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if (!isPdf && !isImage && !isSheet) {
      setError('PDF ekstre, ekran görüntüsü (PNG/JPG) ya da CSV/Excel (.xlsx) döküm yükle.')
      return
    }
    setStep('reading')
    try {
      if (isSheet) {
        const bytes = await file.arrayBuffer()
        if (isLegacyXls(bytes)) throw new Error('Eski Excel (.xls) biçimi okunamıyor. Dosyayı Excel\'de .xlsx ya da CSV olarak kaydet.')
        openMapping(gridToTable(isZip(bytes) ? readXlsxRows(bytes) : parseCsvRecords(decodeCsvBytes(bytes))), file.name)
        return
      }
      let st: ParsedStatement
      if (isPdf) {
        const pages = await readPdfPages(await file.arrayBuffer())
        try {
          st = parseStatement(pages)
        } catch (err) {
          // Tanınmayan biçim: tablo çıkarılabiliyorsa sütun eşleme adımı açılır
          const t = err instanceof UnrecognizedStatementError ? pdfToTable(pages) : null
          if (!t) throw err
          openMapping(t, file.name)
          return
        }
      } else {
        st = parseScreenshots(await readImagesText([file]))
      }
      await openStatement(st, file.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dosya okunamadı.')
      setStep('upload')
    }
  }

  /** Eşleme adımı: bu imzayla daha önce kaydedilen eşleme varsa o, yoksa tahmin */
  function openMapping(t: StatementTable, name: string) {
    const prev = loadMapping(tableSignature(t))
    const ok = prev && [prev.mapping.date, prev.mapping.description, prev.mapping.amount, prev.mapping.debit, prev.mapping.credit, prev.mapping.balance].every(i => i < t.headers.length)
    setTable(t)
    setMapping(ok ? prev.mapping : guessMapping(t))
    setMapLabel(ok ? prev.label : '')
    setRemembered(ok ? prev.label : null)
    setFileName(name)
    setStep('mapping')
  }

  async function confirmMapping() {
    if (!table || !mapping) return
    setError('')
    try {
      const st = buildMappedStatement(table, mapping, mapLabel)
      rememberMapping(st.mapped!.signature, mapping, mapLabel.trim())
      setStep('reading')
      await openStatement(st, fileName)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eşleme uygulanamadı.')
      setStep('mapping')
    }
  }

  /** Ayrıştırılmış ekstreyi (banka ayrıştırıcısı ya da elle eşleme) önizlemeye açar */
  async function openStatement(st: ParsedStatement, name: string) {
    // Mükerrer kontrolü en güncel kayıtlarla yapılsın: önce buluttan çek
    await Promise.all([useTransactionStore.getState().load(), usePeopleStore.getState().load(), syncDrafts()])
    const best = bestAccount(st, makePlan)
    // Bu alanın taslağı; yoksa eski (alansız) kimlikle kaydedilmiş ve bu alana ait olan
    const drafts = useStatementDraftsStore.getState()
    // Ekstre ile dönem içi liste birbirinin kaydına düşmez (tür aynı olmalı)
    const prev = draftIdCandidates(st, workspaceId)
      .map(i => drafts.get(i))
      .find(d => d && statementKind(d.statement) === statementKind(st) && (!workspaceId || rowInWorkspace(d, workspaceId)))
    const id = prev?.id ?? draftIdFor(st, workspaceId)
    const prevAccount = prev && useAccountStore.getState().accounts.some(a => a.id === prev.accountId) ? prev.accountId : null
    setStatement(st)
    setFileName(name)
    setDraftId(id)
    setDraftWs(workspaceId)
    setAccountId(prevAccount ?? best?.id ?? '')
    setSuggested(best && best.matched > 0 ? { id: best.id, matched: best.matched } : null)
    // Ekstre yeniden okununca satırlar değişmiş olabilir (okuyucu düzeltmesi):
    // kararlar satır sırasıyla değil, satırın kalıcı kimliğiyle taşınır.
    // Yüklenmiş ekstrenin planları onay anındaki kayıtlarla kurulur (kararlar görünsün)
    const oldBase = prevAccount ? baselineOf(prev!) : null
    const oldPlan = prevAccount ? makePlan(prev!.statement, prevAccount, oldBase) : null
    const newPlan = prevAccount ? makePlan(st, prevAccount, oldBase) : null
    const nextChoices = oldPlan && newPlan ? remapByStableKey(oldPlan.rows, newPlan.rows, prev!.choices) : {}
    const nextEdits = oldPlan && newPlan ? remapByStableKey(oldPlan.rows, newPlan.rows, prev!.edits) : {}
    setChoices(nextChoices)
    setEdits(nextEdits)
    setBaseline(oldBase ? { ...oldBase, choices: nextChoices, edits: nextEdits } : null)
    if (prevAccount) setNotice(prev?.committedAt
      ? committedNotice(prev, st)
      : 'Bu ekstre daha önce yüklenip yarım bırakılmış; verdiğin kararlar geri getirildi.')
    setStep('preview')
  }

  function clearState() {
    setStep('upload'); setStatement(null); setFileName(''); setAccountId(''); setChoices({}); setEdits({}); setBaseline(null)
    setSelecting(false); setSelectedKeys(new Set()); setBulkMsg('')
    setError(''); setNotice(''); setDone(null); setOpenKey(null); setOfflineOk(false); setDraftId(null); setDraftWs(undefined)
    setTable(null); setMapping(null); setMapLabel(''); setRemembered(null)
    sourceFiles.current = []; setArchive(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function reset() {
    clearState()
    setQueue([]); setQueueAt(0); setReadingNote('')
  }

  /** Çoklu yüklemede sıradaki belgeye geçer (sıra korunur) */
  async function nextInQueue() {
    const i = queueAt + 1
    if (!queue[i]) return
    clearState()
    await openQueueItem(queue, i)
  }

  // ── Yarım kalan ekstre: aç, otomatik kaydet ──────────────────────────────
  const openDraft = useCallback(async (id: string) => {
    // Mükerrer kontrolü taslağın kaydedildiği andaki değil, bugünkü kayıtlarla
    // yapılır. (State güncellemeleri bu beklemeden SONRA: efektten çağrılıyor.)
    // Hesaplar da beklenir: sayfa doğrudan taslak bağlantısıyla açılınca hesaplar
    // henüz yüklenmemiş olur; o zaman taslağın hesabı ve kararları düşüyordu
    await Promise.all([useTransactionStore.getState().load(), usePeopleStore.getState().load(), useAccountStore.getState().load(), syncDrafts()])
    const d = useStatementDraftsStore.getState().get(id)
    setNotice('')
    if (!d) { setError('Bu taslak bulunamadı (silinmiş ya da başka bir cihazda kalmış olabilir).'); return }
    // Başka alanın taslağı bu alanın hesaplarıyla açılamaz
    const active = useWorkspaceStore.getState().activeId
    if (active && !rowInWorkspace(d, active)) {
      setError(`Bu yarım kalan ekstre “${wsName(d.workspaceId)}” alanına ait. Devam etmek için o alana geç.`)
      return
    }
    setError('')
    sourceFiles.current = []
    // Hesap (henüz) bulunamasa da taslağın hesabı ve kararları korunur: hesaplar
    // sonradan gelirse liste kendiliğinden kurulur; kararlar sessizce atılmaz
    const accountOk = useAccountStore.getState().accounts.some(a => a.id === d.accountId)
    setStatement(d.statement)
    setFileName(d.fileName)
    setDraftId(d.id)
    setDraftWs(d.workspaceId ?? null)
    // Hesap bulunamazsa ekstreye en uygun hesap seçilir (yüklemedeki öneriyle aynı);
    // aynı ekstrenin satırları olduğu için kararlar geçerli kalır
    const fallback = accountOk ? null : bestAccount(d.statement, makePlan)
    setAccountId(accountOk ? d.accountId : fallback?.id ?? d.accountId)
    setSuggested(null)
    setChoices(d.choices)
    setEdits(d.edits)
    // Yüklenmiş ekstre ilk yüklendiği haliyle, verilen kararlarla açılır
    setBaseline(baselineOf(d))
    if (d.committedAt) setNotice(committedNotice(d, d.statement))
    if (!accountOk) setNotice(fallback
      ? `Bu taslağın kayıtlı hesabı bulunamadı; ekstreye en uygun hesap “${fallback.name}” seçildi. Doğru değilse yukarıdan değiştir; verdiğin kararlar korunuyor.`
      : 'Bu taslağın hesabı bulunamadı. Listeyi görmek için yukarıdan hesabı seç; verdiğin kararlar korunuyor.')
    setStep('preview')
  }, [makePlan])

  // /ekstre-yukle?taslak=<id> → taslağı aç, adres çubuğunu temizle
  const draftParam = searchParams.get('taslak')
  useEffect(() => {
    if (!draftParam) return
    router.replace('/ekstre-yukle')
    // eslint-disable-next-line react-hooks/set-state-in-effect -- bilinçli: adres çubuğundaki taslağı açar (dış durumla eşitleme); openDraft state'i ancak kayıtlar yüklendikten SONRA, eşzamansız günceller
    void openDraft(draftParam)
  }, [draftParam, openDraft, router])

  // Alan değişince açık ekstre kapanır: o alanın hesaplarıyla eşleştirilemez,
  // taslağı da öbür alana taşınmamalı. Taslak yerinde kalır; o alana dönünce açılır.
  // Alan henüz yüklenmemişken (activeId null) bir şey yapılmaz: ilk yüklemede
  // null → gerçek alan geçişi bir alan değişikliği değildir.
  useEffect(() => {
    if (step !== 'preview' || draftWs === undefined || !workspaceId) return
    if (rowInWorkspace({ workspaceId: draftWs }, workspaceId)) return
    const name = wsName(draftWs)
    reset()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- bilinçli: çalışma alanı (dış durum) değişince açık ekstre kapatılır
    setNotice(`Çalışma alanı değişti. Açık ekstre “${name}” alanına ait; o alana dönünce Yarım Kalanlar'dan kaldığın yerden devam edebilirsin.`)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnız alan değişince
  }, [workspaceId])

  // Önizlemedeki her değişiklik taslağa yazılır; içerik değişmediyse yazılmaz
  const lastSaved = useRef('')
  useEffect(() => {
    if (step !== 'preview' || !statement || !draftId || !plan || !preview) return
    // Yüklenmiş ekstrede kararlar yalnız "Değişiklikleri kaydet"le yazılır: kaydedilmeyen
    // değişiklik onaylanmış kararların yerine geçmesin
    if (baseline) return
    // Taslak yalnız ait olduğu alanda yazılır (alan değişirken öbür alana taşınmasın)
    if (draftWs !== undefined && workspaceId && !rowInWorkspace({ workspaceId: draftWs }, workspaceId)) return
    const review = plan.rows.filter(r => r.status === 'review')
    const progress = {
      review: review.length,
      pending: review.filter(r => selectedOption(r, decisions) === null).length,
      create: preview.createdTxIds.length,
    }
    const sig = JSON.stringify([draftId, accountId, choices, edits, progress])
    if (sig === lastSaved.current) return
    lastSaved.current = sig
    saveDraft({ id: draftId, workspaceId, fileName, statement, accountId, choices, edits, progress })
  }, [step, statement, draftId, draftWs, accountId, choices, decisions, edits, fileName, plan, preview, workspaceId, saveDraft, baseline])

  // ── Onay ─────────────────────────────────────────────────────────────────
  const authoritative = lastPullWasAuthoritative('transactions')

  async function handleCommit() {
    if (!statement || !plan || !accountId) return
    setError('')
    setStep('saving')
    try {
      // Son bir kez buluttan çek ve planı yeniden kur: bu arada başka cihazda
      // girilen bir kayıt varsa önizleme değişir, yazma yapılmaz.
      await useTransactionStore.getState().load()
      const fresh = makePlan(statement, accountId, baseline)
      if (!fresh || planSignature(fresh) !== planSignature(plan)) {
        setNotice('Bu arada sistemde değişiklik oldu (başka bir cihazdan kayıt gelmiş olabilir). Önizleme güncellendi; kontrol edip yeniden onayla.')
        setStep('preview')
        return
      }
      const txs = useTransactionStore.getState().transactions
      // Onaylanan ekstrenin kararları otomatikler dahil yazılır (yüklenenler listesi onlarla kurulur)
      const finalChoices = baseline ? choices : withRecommended(fresh.rows, choices).choices
      const input = {
        rows: fresh.rows, choices: finalChoices, edits, accountId, existing: new Map(txs.map(t => [t.id, t])),
        people: usePeopleStore.getState().people, nowIso: new Date().toISOString(), todayStr: today(), workspaceId,
      }
      const live = baseline ? makePlan(statement, accountId) : null
      const res = baseline
        ? buildHistoryCommit({ ...input, base: baseline, liveMatches: new Map((live?.rows ?? []).filter(r => r.match).map(r => [r.stableKey, r.match!.txIds])) })
        : { ...buildCommit(input), unskippedKeys: [] as string[] }
      if (res.problems.length) {
        setError(`${res.problems.length} satırda eksik var: ${res.problems[0].message}.`)
        setStep('preview')
        return
      }
      // Kart Takvimi değişiklikleri kayıtlarla AYNI işlemde: ya hepsi ya hiçbiri
      const cal = applyCalendar ? calendarFor(statement, accountId) : null
      // Borç ödemeleri (bu alandaki ya da başka alandaki borç): yamalar kayıtlarla
      // aynı işlemde yazılır; geri alma borcun ÖNCEKİ değerlerini geri koyar.
      // Yüklenmiş ekstrede (buildHistoryCommit) liste YÖN İŞARETLİ farktır:
      // eski kararın ödemesi eksiyle geri alınır, yenisi artıyla uygulanır;
      // değişmeyen ödeme listede yoktur (borç ikinci kez ödenmez).
      const debtOps: BatchOp[] = []
      const debtUndo: BatchOp[] = []
      const debtPatches = await debtPaymentPatches(res.debtPayments, 1)
      for (const [id, patch] of debtPatches) {
        const prev = useDebtStore.getState().debts.find(d => d.id === id) ?? await db.debts.get(id) as Debt | undefined
        if (!prev) continue
        debtOps.push({ kind: 'patch', table: 'debts', id, patch })
        debtUndo.push({ kind: 'patch', table: 'debts', id, patch: { paidAmount: prev.paidAmount, paidInstallments: prev.paidInstallments ?? 0, isSettled: prev.isSettled } })
      }
      await localBatch([...res.ops, ...debtOps, ...(cal?.ops ?? [])], { source: 'import' })
      if (debtPatches.size) useDebtStore.getState().applyLocal(debtPatches)
      rememberSkipped(accountId, res.skippedKeys)
      forgetSkipped(accountId, res.unskippedKeys)
      // Onaylanan ekstre silinmez: "Yüklenen Ekstreler"de dönemiyle birlikte kalır
      const drafts = useStatementDraftsStore.getState()
      const draftBefore = draftId ? drafts.get(draftId) : undefined
      if (draftId) {
        const review = fresh.rows.filter(r => r.status === 'review')
        drafts.save({
          id: draftId, workspaceId: draftWs !== undefined ? draftWs : workspaceId, fileName, statement, accountId, choices: finalChoices, edits,
          progress: { review: review.length, pending: review.filter(r => selectedOption(r, finalChoices) === null).length, create: res.createdTxIds.length },
        })
        drafts.markCommitted(draftId, res.createdTxIds)
      }
      await Promise.all([
        useTransactionStore.getState().load(), usePeopleStore.getState().load(),
        ...(cal?.ops.length ? [useAccountStore.getState().load(), usePaymentsStore.getState().load()] : []),
      ])
      useAccountStore.getState().recomputeBalances(useTransactionStore.getState().transactions)
      const stampUndo = await autoStamp(statement, accountId)
      setDone({
        stamped: stampUndo?.through ?? null,
        calendar: cal?.changes.length ?? 0,
        created: res.createdTxIds.length, people: res.createdPeople.length, deleted: res.deletedTxIds.length,
        patched: res.patchedTxIds.length, undo: [...res.undo, ...debtUndo, ...(cal?.undo ?? []), ...(stampUndo ? [stampUndo.op] : [])], skippedKeys: res.skippedKeys, unskippedKeys: res.unskippedKeys, accountId, undone: false,
        draftId, draftBefore,
      })
      setStep('done')
      void archiveSources(statement, accountId, draftId, draftWs !== undefined ? draftWs : workspaceId)
    } catch (err) {
      console.error('[statement-import:commit]', err)
      setError('Kayıt yazılamadı; hiçbir değişiklik yapılmadı. Tekrar dene.')
      setStep('preview')
    }
  }

  /** Onaylanan ekstrenin asıl dosyasını hesabın belge arşivine koyar. Hata onayı
   *  bozmaz: yalnız bitiş ekranında söylenir, "Tekrar dene" ile yinelenir. */
  async function archiveSources(st: ParsedStatement, accId: string, dId: string | null, ws: string | null) {
    const files = sourceFiles.current
    if (!files.length) { setArchive({ state: 'none' }); return }
    setArchive({ state: 'saving' })
    try {
      let duplicates = 0
      for (const file of files) {
        const res = await archiveDocument({ file, accountId: accId, workspaceId: ws, draftId: dId, meta: statementDocMeta(st) })
        if (res.duplicate) duplicates++
      }
      setArchive({ state: duplicates === files.length ? 'duplicate' : 'saved' })
    } catch (err) {
      setArchive({ state: 'failed', text: err instanceof Error ? err.message : 'Belge arşivlenemedi.' })
    }
  }

  /* Otomatik mutabakat: onaydan sonra sistem bakiyesi bankanın rakamıyla
     kuruşu kuruşuna tutuyorsa hesaba "şu tarihte tuttu" damgası atılır
     (kullanıcı bunu Bakiye Eşitle ile elle yapıyordu). Tutmuyorsa hiçbir şey
     yazılmaz; fark ekranda nedenleriyle açıklanır. Geri al damgayı da kaldırır.
     Kayıtlar zaten yazılmış olduğundan buradaki bir hata onayı bozmaz. */
  async function autoStamp(st: ParsedStatement, accId: string): Promise<{ through: string; op: BatchOp } | null> {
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

  async function handleUndo() {
    if (!done) return
    setUndoing(true)
    try {
      await localBatch(done.undo, { source: 'undo' })
      forgetSkipped(done.accountId, done.skippedKeys)
      rememberSkipped(done.accountId, done.unskippedKeys)
      // Ekstre onaydan önceki haline döner (yarım kalan taslak olarak)
      if (done.draftId) useStatementDraftsStore.getState().restore(done.draftId, done.draftBefore)
      await Promise.all([
        useTransactionStore.getState().load(), usePeopleStore.getState().load(), useDebtStore.getState().load(),
        ...(done.calendar ? [useAccountStore.getState().load(), usePaymentsStore.getState().load()] : []),
        ...(done.stamped && !done.calendar ? [useAccountStore.getState().load()] : []),
      ])
      useAccountStore.getState().recomputeBalances(useTransactionStore.getState().transactions)
      setDone({ ...done, undone: true })
    } finally {
      setUndoing(false)
    }
  }

  // ── Görünüm ──────────────────────────────────────────────────────────────
  // Çoklu yükleme sırası: kaçıncı belgedeyiz, sırada ne var
  const nextDoc = queue[queueAt + 1] ?? null
  const queueLabel = queue.length > 1 ? `${queueAt + 1}/${queue.length}` : ''
  const nextButton = (cls: string) => nextDoc && (
    <Button onClick={() => void nextInQueue()} className={cls}>
      Sıradaki belge ({queueAt + 2}/{queue.length})
    </Button>
  )

  if (step === 'upload' || step === 'reading') {
    return (
      <div className="max-w-2xl mx-auto w-full flex flex-col gap-4">
        <input ref={fileRef} type="file" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" multiple
          onChange={e => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void readFiles(fs) }} />
        <p className="text-sm text-muted-foreground leading-relaxed">
          Kredi kartı ekstresini ya da vadesiz hesap dökümünü (PDF, CSV ya da Excel) yükle. Her satır sistemdeki kayıtlarınla karşılaştırılır; neyin yeni, neyin zaten
          girilmiş olduğunu ve karar gereken satırları tek ekranda görürsün. Onaylamadan hiçbir şey kaydedilmez.
        </p>
        {step === 'upload' && nextDoc && (
          <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3">
            <span className="min-w-0 break-all">Sırada: <span className="font-medium">{nextDoc.file.name}</span></span>
            {nextButton('rounded-xl shrink-0')}
          </div>
        )}
        <div
          role="button" tabIndex={0}
          onClick={() => step === 'upload' && fileRef.current?.click()}
          onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && step === 'upload') { e.preventDefault(); fileRef.current?.click() } }}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); void readFiles([...(e.dataTransfer.files ?? [])]) }}
          className={`flex flex-col items-center justify-center gap-3 border-2 border-dashed rounded-2xl py-14 cursor-pointer transition-colors ${
            dragging ? 'border-primary bg-accent/40' : 'border-border hover:border-primary/50 hover:bg-accent/30'}`}
        >
          {step === 'reading'
            ? <><IconLoader2 className="size-8 animate-spin text-muted-foreground" /><div className="text-sm font-medium">{readingNote || 'Ekstre okunuyor ve kayıtlarınla karşılaştırılıyor…'}</div></>
            : <>
                <IconFileTypePdf className="size-9 text-muted-foreground" stroke={1.5} />
                <div className="text-center">
                  <div className="text-sm font-semibold">Ekstre PDF&apos;ini ya da ekran görüntüsünü seç</div>
                  <div className="text-xs text-muted-foreground mt-1">veya buraya sürükle · birden çok belgeyi birlikte seçebilirsin</div>
                </div>
              </>}
        </div>
        <div className="rounded-xl bg-muted/40 px-4 py-3 text-xs text-muted-foreground leading-relaxed">
          <span className="font-semibold text-foreground">Desteklenen:</span> Garanti BBVA, QNB, Burgan (ON), Yapı Kredi, Odeabank ve Kuveyt Türk kredi kartı ekstresi;
          Garanti BBVA, QNB ve Odeabank dönem içi işlemler (PDF); Kuveyt Türk &quot;Dönem İçi Harcamalar&quot; ve Burgan (ON) &quot;Kart Hareketleri → Dönem İçi&quot; ekran görüntüsü
          (uzun listede aşağı kaydırarak aldığın ekran görüntülerini birlikte seç); Odeabank vadesiz hesap dökümü.
          Tanınmayan PDF ve CSV/Excel dökümlerinde sütunları bir kez eşlersin; aynı bankanın sonraki ekstresinde eşleme hatırlanır.
          Dosya yalnız bu tarayıcıda okunur, hiçbir sunucuya gönderilmez. Diğer bankalar örnekleri geldikçe eklenecek.
        </div>
        {draftCount > 0 && step === 'upload' && (
          <Link href="/ekstre-yukle/taslaklar" className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors">
            <span><span className="font-semibold tabular-nums">{draftCount}</span> yarım kalan ekstre var</span>
            <span className="text-primary font-medium">Devam et →</span>
          </Link>
        )}
        {committedCount > 0 && step === 'upload' && (
          <Link href="/ekstre-yukle/yuklenenler" className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors">
            <span><span className="font-semibold tabular-nums">{committedCount}</span> yüklenmiş ekstre</span>
            <span className="text-primary font-medium">İşlemleri gör →</span>
          </Link>
        )}
        {coverageList.length > 0 && step === 'upload' && (
          <div data-testid="coverage-list" className="rounded-xl border border-border bg-card px-4 py-3">
            <div className="text-xs font-medium text-muted-foreground mb-2">
              Hangi hesap hangi tarihe kadar yüklü
            </div>
            <div className="divide-y divide-border">
              {coverageList.map(c => (
                <div key={c.id} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                  <span className="text-foreground truncate">{c.name}</span>
                  <span className="tabular-nums text-muted-foreground shrink-0">
                    {formatDate(c.through, 'd MMM yyyy')}&apos;a kadar
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        {notice && <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">{notice}</div>}
        {error && <div className="text-xs text-destructive font-medium px-4 py-2.5 bg-destructive/10 rounded-xl">{error}</div>}
      </div>
    )
  }

  if (step === 'mapping' && table && mapping) {
    return (
      <ColumnMapper
        table={table}
        mapping={mapping}
        onChange={setMapping}
        label={mapLabel}
        onLabel={setMapLabel}
        fileName={fileName}
        remembered={remembered}
        onForget={() => { forgetMapping(tableSignature(table)); setRemembered(null); setMapping(guessMapping(table)) }}
        onConfirm={() => void confirmMapping()}
        onCancel={reset}
        error={error}
      />
    )
  }

  if (step === 'done' && done) {
    // Onaydan sonra kayıtlar store'da: kıyas doğrudan güncel kayıtlarla yapılır
    const doneDiff = !done.undone && statement ? bankDiff(statement, account, transactions, 0) : null
    // Fark nedenleriyle açılır (StatementDiffExplainer); düzeltildikçe kendisi günceller
    const explain = !done.undone && statement && account && doneDiff && doneDiff.diff !== 0
    return (
      <div className={cn('mx-auto w-full flex flex-col items-center gap-5 py-10 text-center', explain ? 'max-w-2xl' : 'max-w-lg')}>
        {done.undone ? <IconArrowBackUp className="size-12 text-muted-foreground" /> : <IconCircleCheck className="size-12 text-green-600" />}
        <div>
          <div className="text-base font-semibold">{done.undone ? 'Yükleme geri alındı' : 'Ekstre işlendi'}</div>
          <div className="text-sm text-muted-foreground mt-1 tabular-nums">
            {done.undone
              ? (archive?.state === 'saved'
                  // Belge arşivi geri alınmaz: belge buluttadır ve aynı ekstrenin daha önce
                  // arşivlenmiş belgesi olabilir; kendiliğinden silmek güvenli değil
                  ? 'Kayıtlar, borçlar ve kartın ekstre tarihleri geri alındı. Ekstrenin aslı hesabın belge arşivinde kaldı; istemiyorsan hesabın Belgeler bölümünden silebilirsin.'
                  : 'Bütün değişiklikler geri alındı.')
              : <>{done.created} kayıt eklendi{done.people ? `, ${done.people} yeni alıcı` : ''}{done.deleted ? `, ${done.deleted} kayıt silindi` : ''}{done.patched ? `, ${done.patched} kayıt güncellendi (onay / karşı taraf adı)` : ''}{done.calendar ? '; kartın ekstre tarihleri güncellendi' : ''}.</>}
          </div>
        </div>
        {!done.undone && done.stamped && (
          <div data-testid="statement-auto-stamp" className="text-sm text-green-600">
            Bakiye bankayla kuruşu kuruşuna tuttu; {formatDate(done.stamped, 'd MMMM')} için mutabakat kaydı eklendi.
          </div>
        )}
        {explain && <div className="w-full"><StatementDiffExplainer statement={statement} account={account} /></div>}
        {!done.undone && archive && (
          <div data-testid="statement-archive-status" className={`text-sm ${archive.state === 'failed' ? 'text-destructive' : archive.state === 'saving' || archive.state === 'none' ? 'text-muted-foreground' : 'text-green-600'}`}>
            {archive.state === 'saving' && 'Ekstrenin aslı hesabın belge arşivine kaydediliyor…'}
            {archive.state === 'saved' && 'Ekstrenin aslı hesabın belge arşivine kaydedildi.'}
            {archive.state === 'duplicate' && 'Ekstrenin aslı zaten hesabın belge arşivindeydi.'}
            {archive.state === 'none' && 'Ekstrenin aslı bu cihazda yok. Arşive eklemek için ekstrenin işlemlerinden "Asıl belgeyi ekle"yi kullan.'}
            {archive.state === 'failed' && (
              <>
                Ekstrenin aslı arşive kaydedilemedi: {archive.text}{' '}
                {statement && done.accountId && (
                  <button type="button" className="underline font-medium" onClick={() => archiveSources(statement, done.accountId, done.draftId, draftWs !== undefined ? draftWs : workspaceId)}>Tekrar dene</button>
                )}
              </>
            )}
          </div>
        )}
        <div className="flex gap-2 flex-wrap justify-center">
          {!done.undone && <Button variant="secondary" onClick={handleUndo} loading={undoing} className="rounded-xl">Geri al</Button>}
          {nextButton('rounded-xl')}
          <Button variant="outline" onClick={reset} className="rounded-xl">Başka ekstre yükle</Button>
          {!done.undone && done.draftId && (
            <Link href={`/ekstre-yukle/yuklenenler?ekstre=${done.draftId}`} className={buttonVariants({ variant: 'outline', className: 'rounded-xl' })}>Ekstrenin işlemleri</Link>
          )}
          {account && <Link href={`/accounts/${account.id}`} className={buttonVariants({ className: 'rounded-xl' })}>{account.name}</Link>}
        </div>
      </div>
    )
  }

  if (!statement) return null

  const rows = plan?.rows ?? []
  const openRow = rows.find(r => r.key === openKey) ?? null
  const selectedRows = rows.filter(r => selectedKeys.has(r.key))
  const reviewKeys = rows.filter(r => r.status === 'review')
  // Yüklenmiş ekstrede yalnız değiştirilen satırlar yazılır: karar beklemesi engel olmaz
  const pending = baseline ? 0 : reviewKeys.filter(r => selectedOption(r, decisions) === null).length
  const changedCount = baseline && plan ? changedRows(plan.rows, choices, edits, baseline).length : 0
  const blockers = plan?.blockers ?? []
  const needsOfflineAck = !authoritative && !offlineOk
  const problems = (preview?.problems ?? []).filter(p => p.message !== 'Karar verilmedi')
  const effect = preview ? commitEffect(preview.ops, accountId, existing) : 0
  const diffDate = statement.type === 'credit_card' ? statement.statementDate : statement.account?.periodEnd
  const s = statement.summary
  // Elle eşlenen vadesiz dökümde bakiye sütunu yoksa bakiye bilinmez: kıyas gösterilmez
  const accountInfo = statement.account && (!statement.mapped || statement.mapped.hasBalance) ? statement.account : null
  // Sistemdeki bakiye/borç (kesim tarihi ya da dönem sonu), onaydan sonraki hali ve bankayla fark
  const balance = bankDiff(statement, account, transactions, preview && diffDate ? commitEffect(preview.ops, accountId, existing, diffDate) : 0)
  const calChanges = calendar?.changes ?? []
  const calValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v, 'd MMM yyyy') : v ?? '—')

  // Yapılacaklar: karar bekleyen ya da eksik alanı olan satırlar (listedeki sırayla)
  const problemByKey = new Map(problems.map(p => [p.rowKey, p.message]))
  const todo = rows
    .filter(r => (!baseline && r.status === 'review') || problemByKey.has(r.key))
    .map(r => {
      const undecided = r.status === 'review' && selectedOption(r, decisions) === null
      const problem = problemByKey.get(r.key) ?? null
      return { row: r, undecided, done: !undecided && !problem, why: undecided ? (r.issue ?? 'Karar bekliyor') : problem }
    })
  const todoDone = todo.filter(t => t.done).length
  const remaining = todo.filter(t => !t.done)

  function jumpTo(row: PlanRow, openDrawer: boolean) {
    setClosedSections(c => ({ ...c, [row.status]: false }))
    setQuery('')
    setHighlightKey(row.key)
    setShowTodo(false)
    if (openDrawer) setOpenKey(row.key)
    window.setTimeout(() => setHighlightKey(k => (k === row.key ? null : k)), 2200)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById(`stmt-row-${row.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }))
  }
  // Karar bekleyen satırda seçim listede yapılır; eksik alan için çekmece açılır
  const jumpNext = () => { const t = remaining[0]; if (t) jumpTo(t.row, !t.undecided) }

  // Karar değişince alıcıyı o seçenek belirler ("Yeni alıcıyla gir" / "Alıcısız gir"):
  // çekmecede daha önce yapılan alıcı değişikliği silinir, açıklama ve kategori kalır.
  function choose(key: string, i: number) {
    const row = rows.find(r => r.key === key)
    const opt = row?.options[i]
    if (!row || !opt) return
    setChoices(c => ({ ...c, [key]: opt.key }))
    const prevIdx = selectedOption(row, decisions)
    if (prevIdx === i) return
    // Gider ↔ gelir geçişinde seçilmiş kategori öteki türe ait olur: o da silinir
    const typeOf = (o?: RowOption) => { const a = o?.actions.find(x => x.type === 'create'); return a?.type === 'create' ? a.draft.type : undefined }
    const typeChanged = typeOf(prevIdx !== null ? row.options[prevIdx] : undefined) !== typeOf(opt)
    setEdits(e => {
      const cur = e[key]
      if (!cur || (cur.recipientId === undefined && cur.newRecipient === undefined && !(typeChanged && (cur.categoryId !== undefined || cur.categorySplits !== undefined)) && !cur.linkFill && cur.amount === undefined)) return e
      const rest = { ...cur }
      // Tutar seçeneğe göredir (taksit ↔ toplam): elle düzeltilen tutar karar değişince sıfırlanır
      delete rest.amount
      delete rest.recipientId
      delete rest.newRecipient
      if (typeChanged) { delete rest.categoryId; delete rest.categoryAuto; delete rest.categorySplits }
      // "İade, alıma bağla"dan çıkınca seçilen alımın doldurdukları da geri alınır
      if (cur.linkFill) {
        for (const k of ['refundOfId', 'description', 'categoryId', 'familyMemberId', 'tags', 'linkFill'] as const) delete rest[k]
      }
      return { ...e, [key]: rest }
    })
  }

  // Çekmecede alıcı değişince karar da ona uyar: yeni alıcı yazıldıysa "Yeni alıcıyla
  // gir", var olan seçildiyse "Var olan alıcıyla gir", kaldırıldıysa "Alıcısız gir"
  function editRow(row: PlanRow, patch: RowEdit) {
    const next = { ...edits[row.key], ...patch }
    setEdits(e => ({ ...e, [row.key]: { ...e[row.key], ...patch } }))
    if (!('recipientId' in patch) && !('newRecipient' in patch)) return
    const i = optionForEdit(row, next)
    if (i !== null) setChoices(c => ({ ...c, [row.key]: row.options[i].key }))
  }

  // ── Toplu düzenleme: her alan yalnız uyan satırlara yazılır, atlananlar söylenir
  const bulkReport = (n: number, skipped: number, why: string) =>
    setBulkMsg(`${n} satıra uygulandı${skipped ? ` · ${skipped} satır atlandı (${why})` : ''}`)

  function bulkDecide(kind: BulkDecision) {
    const t = decisionTargets(selectedRows, decisions, kind)
    for (const { row, index } of t.apply) choose(row.key, index)
    bulkReport(t.apply.length, t.skip.length, 'bu karar yok')
  }

  function bulkCategory(categoryId: string, scope: 'expense' | 'income') {
    const t = categoryTargets(selectedRows, decisions, scope)
    for (const row of t.apply) editRow(row, { categoryId, categoryAuto: false, categorySplits: null })
    bulkReport(t.apply.length, t.skip.length, scope === 'income' ? 'gelir olarak girmiyor' : 'gider olarak girmiyor')
  }

  function bulkRecipient(r: { id: string } | { name: string } | null) {
    const t = recipientTargets(selectedRows, decisions)
    for (const row of t.apply) {
      if (r === null) editRow(row, { recipientId: null, newRecipient: undefined })
      else if ('name' in r) editRow(row, { recipientId: undefined, newRecipient: r.name })
      else {
        const type = selectedDraft(row, decisions)?.type
        editRow(row, recipientEdit(edits[row.key], r.id, rid => type === 'expense' || type === 'income' ? recipientCategory(rid, type, transactions, categories) : undefined))
      }
    }
    bulkReport(t.apply.length, t.skip.length, 'girilmiyor ya da transfer')
  }

  function toggleSelect(keys: string[], on: boolean) {
    setSelectedKeys(prev => {
      const next = new Set(prev)
      for (const k of keys) if (on) next.add(k); else next.delete(k)
      return next
    })
    setBulkMsg('')
  }

  function stopSelecting() { setSelecting(false); setSelectedKeys(new Set()); setBulkMsg('') }

  return (
    <div className="flex flex-col gap-4">
      {/* Başlık + hesap */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex items-start gap-3">
          <StatementBankIcon statement={statement} account={account} />
          <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">{statement.bankLabel} {statement.mapped ? (statement.type === 'checking' ? '· hesap dökümü' : '· kart işlemleri') : statement.type === 'checking' ? 'vadesiz hesap dökümü' : statement.provisional ? 'kredi kartı · dönem içi işlemler' : 'kredi kartı ekstresi'}</h2>
          <div className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {plan ? formatDate(plan.periodStart, 'd MMM') : statement.account ? formatDate(statement.account.periodStart, 'd MMM') : '…'} – {formatDate(statement.statementDate, 'd MMM yyyy')}
            {statement.dueDate && <> · son ödeme {formatDate(statement.dueDate, 'd MMM')}</>} · <span className="break-all">{fileName}</span>
            {queueLabel && <> · <span className="font-medium text-foreground">belge {queueLabel}</span></>}
          </div>
          </div>
        </div>
        <div className="flex gap-2">
        {table && mapping && step === 'preview' && (
          <Button variant="outline" size="sm" onClick={() => { setError(''); setStep('mapping') }} className="rounded-lg">Eşlemeyi düzenle</Button>
        )}
        <Button variant="outline" size="sm" onClick={() => (nextDoc ? clearState() : reset())} className="rounded-lg" title="Kararların kaybolmaz; ekstre Yarım Kalanlar'da saklanır">Kapat</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-semibold">Hesap</span>
        <SelectField
          value={accountId}
          onChange={e => {
            // Taslağın hesabı bulunamamışsa hesap seçmek bir onarımdır: kararlar korunur
            const repairing = !!accountId && !accounts.some(a => a.id === accountId)
            setAccountId(e.target.value)
            // Başka hesaba geçmek yeni bir yüklemedir: önceki kararlar o hesaba ait değil
            if (!repairing) { setChoices({}); setEdits({}); setBaseline(null) }
          }}
          options={candidates.map(a => ({ value: a.id, label: a.name }))}
          placeholder={statement.type === 'checking' ? 'Hesap seç' : 'Kart seç'}
          className="w-56 bg-background"
        />
        {suggested && suggested.id === accountId && (
          <span className="text-sm text-muted-foreground">{suggested.matched} satır bu hesaptaki kayıtlarla eşleşti</span>
        )}
      </div>

      {/* Doğrulama: tek bakışta "tuttu mu", ayrıntı gri */}
      <section className="rounded-xl border border-border bg-card px-4 py-3.5 flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-4">
          {statement.check.ok
            ? statement.mapped
              ? <span className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"><IconCircleCheck className="size-4 self-center" />{statement.lines.length} işlem okundu · sütunlar elle eşlendi, toplam kontrolü yapılamaz</span>
              : statement.provisional
              ? <span className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"><IconCircleCheck className="size-4 self-center" />{statement.lines.length} işlem okundu · ekstre henüz kesilmedi, toplam kontrolü yapılamaz</span>
              : <span className="flex items-center gap-1.5 text-sm font-semibold text-green-600"><IconCircleCheck className="size-4 self-center" />{statement.type === 'checking' ? 'Döküm eksiksiz okundu, bakiyeler birebir tuttu' : 'Ekstre bankayla birebir tuttu'}</span>
            : <span className="flex items-center gap-1.5 text-sm font-semibold text-destructive"><IconAlertTriangle className="size-4 self-center" />Ekstre okunamadı</span>}
          {s && <span className="text-lg font-semibold tabular-nums">{formatCurrency(s.debt)}</span>}
          {accountInfo && <span className="text-lg font-semibold tabular-nums">{formatCurrency(accountInfo.closingBalance)}</span>}
        </div>
        {accountInfo && (
          <div className="text-xs text-muted-foreground tabular-nums">
            Dönem başı bakiye {formatCurrency(accountInfo.openingBalance)} · {statement.lines.length} hareket · dönem sonu bakiye {formatCurrency(accountInfo.closingBalance)}
          </div>
        )}
        {s && (
          <div className="text-xs text-muted-foreground tabular-nums">
            Önceki dönem {formatCurrency(s.previous)} + harcamalar {formatCurrency(s.spending)} + faiz ve ücret {formatCurrency(s.fees)} − ödemeler {formatCurrency(s.payments)}
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs">
          {balance && (
            <span className="text-muted-foreground tabular-nums" title="Sistemdeki rakam kesim tarihi / dönem sonu itibarıyla; ileri tarihli taksitler dahil değil.">
              {balance.kind === 'card' ? 'Sistemde kesim tarihindeki borç' : 'Sistemde dönem sonu bakiyesi'} {formatCurrency(balance.before)}{balance.after !== balance.before && <> → onaydan sonra {formatCurrency(balance.after)}</>} · bankayla fark{' '}
              <b className={cn('font-semibold', balance.diff === 0 ? 'text-green-600' : 'text-amber-700 dark:text-amber-400')}>{formatCurrency(balance.diff)}</b>
            </span>
          )}
          {plan && (
            <span className="text-muted-foreground tabular-nums" title={plan.openingDate ? `Hesabın açılışı ${formatDate(plan.openingDate)}; bundan önceki alımların taksitleri açılış bakiyesinde sayılır.` : undefined}>
              {plan.matchedLines}/{plan.totalLines} satır sistemdeki kayıtlarla eşleşti
            </span>
          )}
        </div>
        {calChanges.length > 0 && (
          <div className="mt-1.5 border-t border-border/60 pt-2.5 flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer w-fit">
              <input type="checkbox" checked={applyCalendar} onChange={e => setApplyCalendar(e.target.checked)} className="accent-primary" />
              Kartın ekstre tarihleri ekstreye göre güncellensin
            </label>
            <ul className={cn('flex flex-col gap-0.5 text-xs tabular-nums pl-6', !applyCalendar && 'opacity-50')}>
              {calChanges.map(c => (
                <li key={c.label} className="text-muted-foreground">
                  {c.label}: {c.from !== null && <><span className="line-through decoration-muted-foreground/50">{calValue(c.from)}</span> → </>}
                  <span className="text-foreground font-medium">{c.to === null ? 'temizlenir' : calValue(c.to)}</span>
                </li>
              ))}
            </ul>
            <span className="text-xs text-muted-foreground pl-6">
              Kayıtlarla birlikte yazılır ve birlikte geri alınır. <Link href="/payments" className="underline">Ödeme Takibi</Link>
            </span>
          </div>
        )}
      </section>

      {balance && balance.diff !== 0 && !pending && account && diffPreview && (
        <StatementDiffExplainer statement={statement} account={account} preview={diffPreview} />
      )}
      {!authoritative && (
        <label className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
          <input type="checkbox" checked={offlineOk} onChange={e => setOfflineOk(e.target.checked)} className="mt-0.5 accent-amber-600" />
          <span>Buluttaki en güncel kayıtlar alınamadı (çevrimdışı olabilirsin). Başka bir cihazdan girilen kayıtlar mükerrer kontrolünde görünmeyebilir. Yine de devam etmek için işaretle.</span>
        </label>
      )}
      {covered && (
        <div
          data-testid="statement-covered"
          className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400"
        >
          Bu hesap <span className="tabular-nums">{formatDate(covered.through, 'd MMM yyyy')}</span> tarihine kadar
          zaten kapsanıyor ({covered.fileName}). Bu ekstrenin dönemi o tarihin içinde kalıyor — muhtemelen daha önce
          yüklediğin bir dönemi tekrar yüklüyorsun. Yine de devam edebilirsin; girilmiş satırlar “zaten sistemde”
          görünür.
        </div>
      )}
      {notice && <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">{notice}</div>}
      {error && <div className="text-xs text-destructive font-medium px-4 py-2.5 bg-destructive/10 rounded-xl">{error}</div>}

      {!plan && step === 'preview' && (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          İşlemleri görmek için yukarıdan ekstrenin <span className="font-medium text-foreground">hesabını seç</span>.
        </div>
      )}

      {plan && (
        <PreviewList
          rows={rows}
          blockers={blockers}
          choices={decisions}
          autoKeys={autoKeys}
          edits={edits}
          categories={categories}
          problems={preview?.problems ?? []}
          query={query}
          onQuery={setQuery}
          onChoose={choose}
          onOpen={setOpenKey}
          openKey={openKey}
          onEdit={(key, patch) => { const r = rows.find(x => x.key === key); if (r) editRow(r, patch) }}
          closed={closedSections}
          onToggleSection={(sec, open) => setClosedSections(c => ({ ...c, [sec]: open === undefined ? !c[sec] : !open }))}
          highlightKey={highlightKey}
          committed={!!baseline}
          selecting={selecting}
          selectedKeys={selectedKeys}
          onSelect={toggleSelect}
          onStartSelecting={() => { setSelecting(true); setBulkMsg('') }}
        />
      )}

      {openRow && <RowModal
        key={openRow.key}
        row={openRow}
        statement={statement}
        accountId={accountId}
        choice={openRow ? selectedOption(openRow, decisions) : null}
        edit={openRow ? edits[openRow.key] : undefined}
        onChoose={i => openRow && choose(openRow.key, i)}
        onEdit={patch => openRow && editRow(openRow, patch)}
        onClose={() => setOpenKey(null)}
      />}

      {/* Onay çubuğu — düğme solda: sağ alttaki senkron uyarısı (SyncStatusBanner) üstüne binmesin */}
      <footer className="sticky bottom-20 lg:bottom-0 z-20 -mx-4 sm:-mx-6 border-t border-border bg-background/95 backdrop-blur">
        {plan && selecting && (
          <BulkEditBar
            selected={selectedRows}
            choices={decisions}
            onDecide={bulkDecide}
            onCategory={bulkCategory}
            onRecipient={bulkRecipient}
            onClear={() => { setSelectedKeys(new Set()); setBulkMsg('') }}
            onDone={stopSelecting}
            message={bulkMsg}
          />
        )}
        {/* Mobilde sağdaki boşluk hızlı ekle (+) düğmesine yer bırakır */}
        <div className="pl-4 pr-20 sm:pl-6 lg:pr-6 py-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button
            onClick={handleCommit}
            loading={step === 'saving'}
            disabled={!plan || blockers.length > 0 || pending > 0 || problems.length > 0 || needsOfflineAck || step === 'saving' || (!!baseline && changedCount === 0)}
            className="rounded-xl"
          >
            {baseline
              ? changedCount ? `Değişiklikleri kaydet · ${changedCount} satır` : 'Değişiklik yok'
              : pending > 0 ? 'Önce kararları ver' : `Onayla ve gir · ${preview?.createdTxIds.length ?? 0} kayıt`}
          </Button>
          {todo.length > 0 && (
            <div className="relative flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowTodo(v => !v)}
                aria-expanded={showTodo}
                className="flex items-center gap-2 text-xs tabular-nums rounded-lg px-2 py-1 -mx-2 hover:bg-muted"
                title="Kalanları göster"
              >
                <span className={cn('font-semibold', remaining.length ? 'text-amber-600' : 'text-green-600')}>
                  {remaining.length ? `${todoDone}/${todo.length} tamamlandı · ${remaining.length} kalan` : `${todo.length}/${todo.length} tamamlandı`}
                </span>
                <span className="h-1.5 w-16 rounded-full bg-muted overflow-hidden">
                  <span className={cn('block h-full rounded-full transition-all', remaining.length ? 'bg-primary' : 'bg-green-600')} style={{ width: `${(todoDone / todo.length) * 100}%` }} />
                </span>
              </button>
              {remaining.length > 0 && (
                <Button size="sm" variant="outline" className="rounded-lg" onClick={jumpNext}>Sıradaki →</Button>
              )}
              {showTodo && remaining.length > 0 && (
                <div ref={todoRef} className="absolute bottom-full left-0 mb-2 w-[min(22rem,calc(100vw-2rem))] max-h-72 overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-popover shadow-lg p-1.5">
                  <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">Kalanlar</div>
                  {remaining.map(t => (
                    <button
                      key={t.row.key}
                      type="button"
                      onClick={() => jumpTo(t.row, !t.undecided)}
                      className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-muted flex items-start gap-2"
                    >
                      <span className={cn('size-2 rounded-full mt-1.5 flex-shrink-0', t.undecided ? 'bg-orange-600' : 'bg-destructive')} />
                      <span className="min-w-0 flex-1">
                        <span className="flex justify-between gap-2 text-sm">
                          <span className="truncate font-medium">{rowTitle(t.row, decisions, edits[t.row.key])}</span>
                          {t.row.amount !== null && <span className="tabular-nums text-muted-foreground whitespace-nowrap">{formatCurrency(t.row.amount)}</span>}
                        </span>
                        <span className="block text-xs text-muted-foreground truncate">{t.why}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {pending === 0 && !problems.length && needsOfflineAck && (
            <span className="text-xs font-semibold text-amber-600">Çevrimdışı uyarısını onayla</span>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground flex-1 tabular-nums">
            <span><b className="text-foreground">{preview?.createdTxIds.length ?? 0}</b> kayıt girilecek</span>
            {!!preview?.createdPeople.length && <span><b className="text-foreground">{preview.createdPeople.length}</b> yeni alıcı</span>}
            {!!preview?.deletedTxIds.length && <span><b className="text-foreground">{preview.deletedTxIds.length}</b> kayıt silinecek</span>}
            <span className="hidden sm:inline"><b className="text-foreground">{preview?.patchedTxIds.length ?? 0}</b> kayıt güncellenecek</span>
            {statement.type === 'checking'
              ? <span className="hidden sm:inline">hesaba etkisi <b className="text-foreground">{effect > 0 ? '−' : '+'}{formatCurrency(Math.abs(effect))}</b></span>
              : <span className="hidden sm:inline">karta etkisi <b className="text-foreground">{effect >= 0 ? '+' : '−'}{formatCurrency(Math.abs(effect))}</b> borç</span>}
          </div>
        </div>
      </footer>
    </div>
  )
}

export { STATUS_META }
export type { PlanRow }
