'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { IconAlertTriangle, IconArrowBackUp, IconArrowBarToRight, IconCheck, IconCopy, IconHistory, IconPlus, IconQuestionMark, IconArrowsExchange } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useUIStore } from '@/store'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { toMinor } from '@/lib/utils/money'
import { autoFixable, explainBankDiff, simulateOps, withoutDismissed, type DiffCause, type DiffCauseKind } from '@/lib/statement-import/diff-explain'
import { diffDismissKey, useDismissedCauses } from '@/lib/statement-import/diff-dismiss'
import type { ParsedStatement } from '@/lib/statement-import/statement'
import { useStatementDraftsStore } from '@/store/statement-drafts.store'
import { latestDiffDraft } from './useBankDiffs'
import type { BatchOp } from '@/lib/sync/engine'
import type { Account, Transaction } from '@/types'

/* Kart borcu ekstreyle ya da vadesiz hesabın bakiyesi dökümle tutmadığında
   farkın nedenlerini listeler (tasarım A: "Şüpheliler listesi"). Nedenler
   etkisi büyükten küçüğe; her satırda tek tıkla düzeltme. Düzelttikçe satır
   silikleşir, kalan fark küçülür. Hesap: lib/statement-import/diff-explain.ts.
   Her düzeltme bildirimdeki "Geri al" ile geri alınır.

   Onay ekranında (`preview`) hesap, onay yazılmış gibi yapılır. Henüz
   yazılmamış yeni bir kayda ya da ekstre satırına dayanan nedenin düğmesi
   "Satırı aç"tır: düzeltme o satırın kararında yapılır.

   Olası (kesin olmayan) nedenler "Bu değil, gizle" ile kapatılabilir: tutarı
   "Açıklanamayan"a geçer, tercih cihazda hatırlanır (diff-dismiss.ts). Onay
   ekranında kapalı: oradaki nedenler henüz yazılmamış satırlara dayanır. */

const ICON: Record<DiffCauseKind, { icon: typeof IconCopy; cls: string }> = {
  sign:          { icon: IconArrowBackUp,     cls: 'bg-red-500/10 text-red-600 dark:text-red-400' },
  'refund-group':{ icon: IconArrowBackUp,     cls: 'bg-red-500/10 text-red-600 dark:text-red-400' },
  amount:        { icon: IconArrowsExchange,  cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  duplicate:     { icon: IconCopy,            cls: 'bg-orange-500/10 text-orange-600 dark:text-orange-400' },
  'shift-in':    { icon: IconArrowBarToRight, cls: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  'shift-out':   { icon: IconArrowBarToRight, cls: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  missing:       { icon: IconPlus,            cls: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
  extra:         { icon: IconQuestionMark,    cls: 'bg-muted text-muted-foreground' },
  previous:      { icon: IconHistory,         cls: 'bg-muted text-muted-foreground' },
}

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatCurrency(Math.abs(n))}`

type Stmt = Pick<ParsedStatement, 'type' | 'summary' | 'statementDate' | 'prevStatementDate' | 'provisional' | 'mapped' | 'lines' | 'account'>

export interface DiffPreview {
  /** Onayın yazacakları (buildCommit / buildHistoryCommit) */
  ops: readonly BatchOp[]
  /** Nedenin düzeltileceği önizleme satırı (yoksa null: doğrudan düzeltilir) */
  rowFor: (cause: DiffCause, newTx: ReadonlySet<string>) => string | null
  /** Satır onayda yazılamıyorsa nedeni ("Kategori seçilmedi"), yazılacaksa null */
  blockedBy: (rowKey: string) => string | null
  onOpenRow: (rowKey: string) => void
}

export function StatementDiffExplainer({ statement, account, defaultOpen = false, className, preview }: {
  statement: Stmt
  account: Pick<Account, 'id' | 'type' | 'initialBalance' | 'currency'>
  defaultOpen?: boolean
  className?: string
  preview?: DiffPreview
}) {
  const transactions = useTransactionStore(s => s.transactions)
  const applyFixes = useTransactionStore(s => s.applyDiffFixes)
  const openModal = useUIStore(s => s.openModal)
  const ops = preview?.ops
  // Onay ekranında: yeni kayıtlar eklenmiş, yamalar uygulanmış hal
  const { txs, newTx } = useMemo(() => {
    if (!ops) return { txs: transactions as readonly Transaction[], newTx: new Set<string>() }
    const known = new Set(transactions.map(t => t.id))
    const sim = simulateOps(transactions, ops)
    return { txs: sim, newTx: new Set(sim.filter(t => !known.has(t.id)).map(t => t.id)) }
  }, [transactions, ops])
  const raw = useMemo(() => explainBankDiff(statement, account, txs), [statement, account, txs])
  const dismissKey = raw && !preview ? diffDismissKey(account.id, raw.kind, raw.date) : null
  const dismissed = useDismissedCauses(dismissKey)
  const ex = useMemo(() => (raw ? withoutDismissed(raw, new Set(dismissed.ids)) : null), [raw, dismissed.ids])
  const hidden = raw && ex ? raw.causes.length - ex.causes.length : 0

  const [open, setOpen] = useState(defaultOpen)
  const [busy, setBusy] = useState<string | null>(null)
  // Düğmesine basılan nedenler: yeniden hesapta kaybolunca "Düzeltildi" diye
  // basıldığı sıradaki yerinde, silik kalır (satırlar zıplamaz).
  const [touched, setTouched] = useState<Map<string, { c: DiffCause; at: number }>>(() => new Map())
  const live = useMemo(() => ex?.causes ?? [], [ex])

  if (!ex) return null
  const liveIds = new Set(live.map(c => c.id))
  const done = [...touched.values()].filter(x => !liveIds.has(x.c.id)).sort((a, b) => a.at - b.at)
  if (ex.total === 0 && done.length === 0) return null
  const rows: { c: DiffCause; fixed: boolean }[] = live.map(c => ({ c, fixed: false }))
  for (const d of done) rows.splice(Math.min(d.at, rows.length), 0, { c: d.c, fixed: true })
  const card = ex.kind === 'card'
  const after = !!preview
  const rowOf = (c: DiffCause) => (preview ? preview.rowFor(c, newTx) : null)
  // Ekstre satırı "eksik" görünüyor ama aslında karar verilmiş, yalnız bir
  // alanı eksik olduğu için onaya yazılamıyor: nedeni açıkça söylenir
  const blockedOf = (c: DiffCause) => {
    const row = c.kind === 'missing' ? rowOf(c) : null
    return row ? preview!.blockedBy(row) : null
  }
  const sureFixes = live.filter(c => c.sure && autoFixable(c) && !rowOf(c))
  const closes = ex.unexplained === 0 && live.every(c => c.fix && c.fix.type !== 'open')

  const touch = (cs: DiffCause[]) => setTouched(prev => {
    const next = new Map(prev)
    for (const c of cs) next.set(c.id, { c, at: Math.max(0, rows.findIndex(r => r.c.id === c.id)) })
    return next
  })

  async function run(cs: DiffCause[], key: string) {
    const patches = cs.flatMap(c => (c.fix?.type === 'patch' ? c.fix.patches : []))
    const deletes = cs.flatMap(c => (c.fix?.type === 'delete' ? c.fix.txIds : []))
    setBusy(key)
    try {
      const what = card ? 'Kart farkı' : 'Hesap farkı'
      await applyFixes(cs.length > 1 ? `${what}nda ${cs.length} neden düzeltildi` : `${what}: ${cs[0].title.toLocaleLowerCase('tr-TR')} düzeltildi`, { patches, deletes })
      touch(cs)
    } catch (err) {
      console.error('[card-diff:fix]', err)
    } finally {
      setBusy(null)
    }
  }

  function act(c: DiffCause) {
    const row = rowOf(c)
    if (row) { touch([c]); preview!.onOpenRow(row); return }
    const f = c.fix
    if (!f) return
    if (f.type === 'patch' || f.type === 'delete') { void run([c], c.id); return }
    touch([c])
    if (f.type === 'add') openModal('add-transaction', { accountId: account.id, prefill: f.prefill })
    else openModal('edit-transaction', { id: f.txId })
  }

  const remaining = ex.total
  const segs = rows.map(({ c, fixed }) => ({ id: c.id, w: Math.abs(toMinor(c.impact)), cls: fixed ? 'bg-muted-foreground/25' : c.impact > 0 ? 'bg-red-500' : 'bg-blue-500' }))
  if (ex.unexplained !== 0) segs.push({ id: 'unexplained', w: Math.abs(toMinor(ex.unexplained)), cls: 'bg-amber-400' })

  return (
    <div className={cn('flex flex-col gap-3 text-left', className)} data-testid="card-diff">
      <div role="status" className={cn(
        'flex items-start gap-2 rounded-xl border px-4 py-3 text-sm',
        remaining === 0
          ? 'border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-300'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      )}>
        {remaining === 0 ? <IconCheck className="size-4 mt-0.5 shrink-0" /> : <IconAlertTriangle className="size-4 mt-0.5 shrink-0" />}
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-semibold tabular-nums">
            {remaining === 0
              ? `${card ? 'Kart borcun' : 'Hesap bakiyen'} ${after ? 'onaydan sonra' : 'artık'} bankayla birebir ${after ? 'tutacak' : 'tutuyor'}`
              : <>{card ? 'Kart borcun' : 'Hesap bakiyen'} {after ? 'onaydan sonra da ' : ''}bankayla tutmuyor: fark {formatCurrency(Math.abs(remaining))}</>}
          </span>
          <span className="text-xs tabular-nums">
            {formatDate(ex.date)} itibarıyla banka {formatCurrency(ex.bank)}, sistem{after ? ' onaydan sonra' : ''} {formatCurrency(ex.system)} diyor.
          </span>
          {!open && remaining !== 0 && (
            <Button size="sm" variant="secondary" className="mt-1 self-start rounded-lg" onClick={() => setOpen(true)}>Farkı açıkla</Button>
          )}
        </div>
      </div>

      {open && (
        <div className="rounded-xl border border-border bg-card px-4 py-3" data-testid="card-diff-panel">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                {live.length === 0 && ex.unexplained === 0
                  ? 'Tüm nedenler düzeltildi'
                  : `${live.length} neden ${done.length ? 'kaldı' : 'bulundu'} · ${ex.unexplained === 0 ? 'farkın tamamını açıklıyor' : `${formatCurrency(Math.abs(ex.unexplained))} açıklanamadı`}`}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {closes && live.length > 0 ? 'Hepsini düzeltirsen sistem bankayla birebir tutar.' : 'Kırmızı: sistemde fazla · mavi: sistemde eksik · gri: düzeltildi'}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-xs font-medium text-muted-foreground">Kalan fark</div>
              <div className="text-xl sm:text-2xl font-bold tabular-nums">{formatCurrency(Math.abs(remaining))}</div>
            </div>
          </div>

          {segs.some(s => s.w > 0) && (
            <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              {segs.map(s => <span key={s.id} className={cn('h-full', s.cls)} style={{ flexGrow: s.w, minWidth: 3 }} />)}
            </div>
          )}

          <ul className="mt-2 flex flex-col">
            {rows.map(({ c, fixed }) => {
              const I = ICON[c.kind]
              const blocked = fixed ? null : blockedOf(c)
              return (
                <li key={c.id} data-testid="card-diff-cause" data-kind={c.kind}
                  className={cn('grid grid-cols-[32px_minmax(0,1fr)] sm:grid-cols-[32px_minmax(0,1fr)_auto_9.5rem] gap-x-3 gap-y-2 items-center border-t border-border py-3', fixed && 'opacity-50')}>
                  <span className={cn('grid size-8 place-items-center rounded-lg', I.cls)}><I.icon className="size-4" /></span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">
                      <span className={cn(fixed && 'line-through')}>{blocked ? 'Eksik bilgi' : c.title}</span>{' '}
                      <span className={cn('ml-1 rounded-full px-2 py-px text-xs font-medium inline-block',
                        c.sure || blocked ? 'bg-green-500/10 text-green-700 dark:text-green-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400')}>
                        {c.sure || blocked ? 'Kesin' : 'Olası'}
                      </span>
                    </div>
                    <div className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.text}</div>
                    {!fixed && !c.sure && dismissKey && (
                      <button type="button" className="mt-1 py-1 text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                        onClick={() => dismissed.dismiss(c.id)} data-testid="card-diff-dismiss">
                        Bu değil, gizle
                      </button>
                    )}
                    {blocked && (
                      <div className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400" data-testid="card-diff-blocked">
                        Bu satır şu an girilmeyecek: {blocked.toLocaleLowerCase('tr-TR')}. Satırı açıp tamamlarsan fark kapanır.
                      </div>
                    )}
                  </div>
                  <div className="col-start-2 flex items-center justify-between gap-3 sm:contents">
                  <div className={cn('text-sm font-semibold tabular-nums whitespace-nowrap',
                    fixed ? 'text-muted-foreground' : c.impact > 0 ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400')}>
                    {signed(c.impact)}
                  </div>
                  <div className="sm:justify-self-end">
                    {fixed
                      ? <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 dark:text-green-400"><IconCheck className="size-3.5" />Düzeltildi</span>
                      : (rowOf(c) || c.fixLabel) && (
                        <Button size="sm" variant="secondary" className="rounded-lg" loading={busy === c.id} disabled={!!busy} onClick={() => act(c)}>
                          {rowOf(c) ? 'Satırı aç' : c.fixLabel}
                        </Button>
                      )}
                  </div>
                  </div>
                </li>
              )
            })}
            {ex.unexplained !== 0 && (
              <li className="grid grid-cols-[32px_minmax(0,1fr)] sm:grid-cols-[32px_minmax(0,1fr)_auto_9.5rem] gap-x-3 gap-y-2 items-center border-t border-border py-3" data-testid="card-diff-unexplained">
                <span className="grid size-8 place-items-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400"><IconQuestionMark className="size-4" /></span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">Açıklanamayan</div>
                  <div className="text-sm text-muted-foreground">Bu kısmın nedeni bulunamadı. Kaydı bulamazsan bakiyeyi bankaya eşitleyebilirsin.</div>
                </div>
                <div className="col-start-2 flex items-center justify-between gap-3 sm:contents">
                  <div className="text-sm font-semibold tabular-nums whitespace-nowrap">{signed(ex.unexplained)}</div>
                  <div className="sm:justify-self-end">
                    <Button size="sm" variant="secondary" className="rounded-lg" onClick={() => openModal('reconcile-balance', { id: account.id })}>Bakiye eşitle</Button>
                  </div>
                </div>
              </li>
            )}
          </ul>

          {hidden > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 border-t border-border py-2 text-xs text-muted-foreground" data-testid="card-diff-hidden">
              <span>{hidden} tahmini “bu değil” diye gizledin; tutarı açıklanamayana eklendi.</span>
              <button type="button" className="py-1 font-medium underline underline-offset-2 hover:text-foreground" onClick={dismissed.restore}>Geri getir</button>
            </div>
          )}

          {sureFixes.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">Kesin nedenler tek seferde düzeltilir; bildirimdeki “Geri al” ile geri alınır.</span>
              <Button size="sm" className="rounded-lg w-full sm:w-auto" loading={busy === 'all'} disabled={!!busy} onClick={() => void run(sureFixes, 'all')}>
                Kesin olan {sureFixes.length} nedeni düzelt
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Hesap sayfası: hesabın en son yüklenen ekstresine (kart: kesilmiş ekstre,
 *  vadesiz: bakiyeli döküm) göre fark varsa aynı açıklamayı gösterir. Ekstre
 *  yoksa ya da fark 0 ise hiçbir şey çizmez. Ana sayfadaki uyarıdan
 *  (`?fark=1`) gelindiyse açıklama açık gelir. */
export function AccountStatementDiff({ account }: { account: Account }) {
  const drafts = useStatementDraftsStore(s => s.drafts)
  const load = useStatementDraftsStore(s => s.load)
  useEffect(() => { load() }, [load])
  const fromAlert = useSearchParams().has('fark')
  const latest = useMemo(() => latestDiffDraft(drafts, account), [drafts, account])
  if (!latest) return null
  return <StatementDiffExplainer key={latest.id} statement={latest.statement} account={account} defaultOpen={fromAlert} className="px-6 lg:px-8 py-4 border-b border-border flex-shrink-0" />
}
