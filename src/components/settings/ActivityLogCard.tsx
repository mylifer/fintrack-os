'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertDialog } from 'radix-ui'
import { ChevronDown } from 'lucide-react'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow } from './SettingRow'
import { Button } from '@/components/ui/button'
import { useAccountStore, useCategoryStore, usePeopleStore } from '@/store'
import { loadActivityLog, ACTIVITY_RETENTION_DAYS } from '@/store/activity-log.store'
import { planUndo, undoneBatches, type UndoPlan } from '@/lib/activity-undo'
import { localBatch, localRowOf, isSyncTable, type BatchOp, type SyncTable } from '@/lib/sync/engine'
import { reloadTable } from '@/lib/reload-stores'
import { isReadOnlyWorkspaceError } from '@/lib/workspace-permissions'
import { formatDate } from '@/lib/utils/date'
import { formatCurrency } from '@/lib/utils/currency'
import { cn } from '@/lib/utils'
import type { ActivityLogEntry, TxHistoryAction } from '@/types'

/* ────────────────────────────────────────────────────────────────────────
   Ayarlar → İşlem Kaydı

   Uygulamada yapılan her oluşturma / düzenleme / silme (son 90 gün). Aynı
   anda yazılan kayıtlar (ör. ekstre içe aktarma, toplu düzenleme) TEK satırda
   toplanır ve tek tıkla birlikte geri alınır. Geri alma da kayda girer.
   Yazma yolu: sync engine (recordActivity). Okuma: activity-log.store.ts.
   Geri alma planı: lib/activity-undo.ts.
──────────────────────────────────────────────────────────────────────── */

const PAGE = 40

const ENTITY_LABEL: Record<string, string> = {
  accounts:                'Hesap',
  transactions:            'İşlem',
  categories:              'Kategori',
  budgets:                 'Bütçe',
  debts:                   'Borç',
  investment_transactions: 'Yatırım işlemi',
  people:                  'Kişi',
  recurring_transactions:  'Tekrarlayan işlem',
  payment_plans:           'Ödeme planı',
  payment_occurrences:     'Ödeme',
  savings_goals:           'Hedef',
  transaction_rules:       'Kural',
}

const ACTION_VERB: Record<TxHistoryAction, string> = {
  create:  'eklendi',
  update:  'düzenlendi',
  delete:  'silindi',
  restore: 'geri getirildi',
}

const SOURCE_LABEL: Record<string, string> = {
  form:      'Form',
  import:    'Ekstre',
  refund:    'İade',
  batch:     'Toplu düzenleme',
  recurring: 'Tekrarlayan',
  approval:  'Onay',
  undo:      'Geri alma',
}

const HIDDEN_FIELDS = new Set(['id', 'createdAt', 'workspaceId', 'user_id', 'updatedAt'])

const FIELD_LABEL: Record<string, string> = {
  name:            'Ad',
  date:            'Tarih',
  amount:          'Tutar',
  amountTry:       'Tutar (TL karşılığı)',
  description:     'Açıklama',
  categoryId:      'Kategori',
  accountId:       'Hesap',
  toAccountId:     'Karşı hesap',
  recipientId:     'Alıcı',
  familyMemberId:  'Aile üyesi',
  parentId:        'Üst kategori',
  tags:            'Etiketler',
  notes:           'Not',
  note:            'Not',
  deleted_at:      'Silinme',
  type:            'Tür',
  currency:        'Para birimi',
  color:           'Renk',
  icon:            'İkon',
  initialBalance:  'Açılış bakiyesi',
  creditLimit:     'Kart limiti',
  targetAmount:    'Hedef tutar',
  totalAmount:     'Toplam tutar',
  dueDate:         'Son tarih',
  status:          'Durum',
  isActive:        'Etkin',
  isArchived:      'Arşivde',
  approvalStatus:  'Onay durumu',
  pattern:         'Kalıp',
  sortOrder:       'Sıra',
  quantity:        'Miktar',
  price:           'Fiyat',
  asset:           'Varlık',
  frequency:       'Sıklık',
  limitAmount:     'Limit',
}

const MAX_TEXT = 60
const clip = (t: string) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t)
const isIsoDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })

interface Group {
  key: string
  at: string
  entries: ActivityLogEntry[]
}

function groupEntries(rows: ActivityLogEntry[]): Group[] {
  const map = new Map<string, Group>()
  for (const r of rows) {
    const key = r.batchId ?? r.id
    const g = map.get(key)
    if (g) {
      g.entries.push(r)
      if (r.at > g.at) g.at = r.at
    } else {
      map.set(key, { key, at: r.at, entries: [r] })
    }
  }
  return [...map.values()].sort((a, b) => b.at.localeCompare(a.at))
}

/** Grubun tek satırlık özeti: "İşlem eklendi — Migros" ya da "12 kayıt değişti". */
function summaryOf(g: Group): { title: string; detail: string | null } {
  const first = g.entries[0]
  if (g.entries.length === 1) {
    return {
      title: `${ENTITY_LABEL[first.entity] ?? first.entity} ${ACTION_VERB[first.action] ?? first.action}`,
      detail: first.label ?? null,
    }
  }
  const actions = new Set(g.entries.map(e => e.action))
  const entities = new Set(g.entries.map(e => e.entity))
  const verb = actions.size === 1 ? ACTION_VERB[first.action] : 'değişti'
  const what = entities.size === 1 ? (ENTITY_LABEL[first.entity] ?? first.entity).toLocaleLowerCase('tr-TR') : 'kayıt'
  return { title: `${g.entries.length} ${what} ${verb}`, detail: null }
}

type Pending = { group: Group; plan: UndoPlan }

export function ActivityLogCard() {
  const [rows, setRows]       = useState<ActivityLogEntry[] | null>(null)
  const [limit, setLimit]     = useState(PAGE)
  const [open, setOpen]       = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy]       = useState(false)
  const [notice, setNotice]   = useState<string | null>(null)
  const [showList, setShowList] = useState(false)

  const categories = useCategoryStore(s => s.categories)
  const accounts   = useAccountStore(s => s.accounts)
  const people     = usePeopleStore(s => s.people)

  const refresh = useCallback(async () => {
    setRows(await loadActivityLog())
  }, [])

  useEffect(() => {
    let alive = true
    void loadActivityLog().then(r => { if (alive) setRows(r) })
    return () => { alive = false }
  }, [])

  const groups = useMemo(() => groupEntries(rows ?? []), [rows])
  const undone = useMemo(() => undoneBatches(rows ?? []), [rows])

  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of categories) m.set(c.id, c.name)
    for (const a of accounts) m.set(a.id, a.name)
    for (const p of people) m.set(p.id, p.name)
    return m
  }, [categories, accounts, people])

  const formatValue = useCallback((field: string, value: unknown, currency?: unknown): string => {
    if (value === undefined || value === null || value === '') return '—'
    if (field === 'deleted_at') return 'silindi'
    if (typeof value === 'boolean') return value ? 'Evet' : 'Hayır'
    if (typeof value === 'number' && /amount|balance|limit|price/i.test(field)) {
      return formatCurrency(value, field === 'amountTry' ? 'TRY' : (typeof currency === 'string' ? currency as 'TRY' : 'TRY'))
    }
    if (typeof value === 'string' && /Id$/.test(field)) return nameOf.get(value) ?? clip(value)
    if (isIsoDay(value) && /date|At$|Date$/i.test(field)) return formatDate(value.slice(0, 10))
    if (Array.isArray(value)) return value.every(v => typeof v === 'string') ? clip(value.join(', ')) || '—' : `${value.length} öğe`
    if (typeof value === 'object') return '…'
    return clip(String(value))
  }, [nameOf])

  async function askUndo(group: Group) {
    setNotice(null)
    const current = new Map<string, Record<string, unknown> | undefined>()
    for (const e of group.entries) {
      if (!isSyncTable(e.entity)) continue
      current.set(`${e.entity}:${e.entityId}`, await localRowOf(e.entity, e.entityId) as Record<string, unknown> | undefined)
    }
    const plan = planUndo(group.entries, current, new Date().toISOString())
    if (plan.blocked) { setNotice(plan.blocked); return }
    if (plan.ops.length === 0) { setNotice('Geri alınacak bir şey kalmamış — kayıtlar zaten bu eylemden önceki hâlinde.'); return }
    setPending({ group, plan })
  }

  async function confirmUndo() {
    if (!pending) return
    setBusy(true)
    try {
      const ops: BatchOp[] = pending.plan.ops.map(op => ({ kind: 'patch', table: op.table as SyncTable, id: op.id, patch: op.patch }))
      await localBatch(ops, { source: 'undo', undoOf: pending.group.key })
      const tables = new Set(pending.plan.ops.map(op => op.table as SyncTable))
      // Hesap/işlem yenilemesi bakiyeleri de yeniden hesaplar.
      for (const t of tables) await reloadTable(t)
      setNotice(`${pending.plan.ops.length} kayıt eski hâline döndü.`)
      setPending(null)
      await refresh()
    } catch (err) {
      console.error('[activity-log:undo]', err)
      setNotice(isReadOnlyWorkspaceError(err)
        ? 'Bu çalışma alanında yalnız görüntüleme yetkin var; geri alınamadı.'
        : 'Geri alma sırasında bir hata oldu; hiçbir kayıt değişmedi.')
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  function toggle(key: string) {
    setOpen(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const visible = groups.slice(0, limit)

  return (
    <>
    <SettingRow
      icon={IC.list}
      title="İşlem kaydı"
      short={`Son ${ACTIVITY_RETENTION_DAYS} gün; buradan geri alınır`}
      long={`Son ${ACTIVITY_RETENTION_DAYS} günde yaptığın her ekleme, düzenleme ve silme. Bir eylemi buradan geri alabilirsin; aynı anda yapılan toplu değişiklikler birlikte geri alınır.`}
      value={rows === null ? undefined : groups.length === 0 ? 'Kayıt yok' : `${groups.length} eylem`}
      action={groups.length > 0 && (
        <Button size="sm" variant="secondary" className="rounded-xl" onClick={() => setShowList(v => !v)} aria-expanded={showList}>
          {showList ? 'Gizle' : 'Göster'}
        </Button>
      )}
    >
      {(notice || (rows !== null && groups.length === 0) || showList) && (
      <div>
        {notice && (
          <div role="status" className="mb-3 text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">{notice}</div>
        )}

        {rows !== null && groups.length === 0 && (
          <div className="text-xs text-muted-foreground">Henüz kayıt yok. Bundan sonra yaptığın değişiklikler burada görünecek.</div>
        )}

        {showList && visible.length > 0 && (
          <ul className="flex flex-col" data-testid="activity-log">
            {visible.map((g, i) => {
              const day = g.at.slice(0, 10)
              const showDay = i === 0 || visible[i - 1].at.slice(0, 10) !== day
              const { title, detail } = summaryOf(g)
              const isOpen = open.has(g.key)
              const isUndo = g.entries.some(e => e.source === 'undo')
              const wasUndone = undone.has(g.key)
              const source = g.entries[0].source
              return (
                <li key={g.key}>
                  {showDay && (
                    <div className="text-xs font-medium text-muted-foreground pt-3 pb-1 first:pt-0">
                      {isIsoDay(g.at) ? formatDate(day) : g.at}
                    </div>
                  )}
                  <div className="border-t border-border py-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggle(g.key)}
                        aria-expanded={isOpen}
                        className="flex min-w-0 flex-1 items-baseline gap-2 text-left"
                      >
                        <span className="text-sm tabular-nums text-muted-foreground flex-shrink-0">{timeOf(g.at)}</span>
                        <span className="min-w-0 break-words text-sm sm:truncate">
                          <span className="font-medium">{title}</span>
                          {detail && <span className="text-muted-foreground"> · {detail}</span>}
                        </span>
                        <ChevronDown className={cn('size-3.5 shrink-0 self-center text-muted-foreground transition-transform', isOpen && 'rotate-180')} />
                      </button>
                      {source && source !== 'app' && SOURCE_LABEL[source] && (
                        <span className="hidden sm:inline flex-shrink-0 text-xs font-medium text-muted-foreground">{SOURCE_LABEL[source]}</span>
                      )}
                      {wasUndone ? (
                        <span className="flex-shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Geri alındı</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="flex-shrink-0 h-8 rounded-lg px-3"
                          onClick={() => void askUndo(g)}
                        >
                          {isUndo ? 'Yeniden uygula' : 'Geri al'}
                        </Button>
                      )}
                    </div>

                    {isOpen && (
                      <div className="mt-2 flex flex-col gap-2 rounded-md bg-muted/40 px-3 py-2">
                        {g.entries.slice(0, 50).map(e => {
                          const changes = Object.entries(e.changes ?? {}).filter(([f]) => !HIDDEN_FIELDS.has(f))
                          const currency = (e.changes?.currency as [unknown, unknown] | undefined)?.[1]
                          return (
                            <div key={e.id} className="flex flex-col gap-0.5">
                              {g.entries.length > 1 && (
                                <div className="text-xs font-medium">
                                  {ENTITY_LABEL[e.entity] ?? e.entity} {ACTION_VERB[e.action] ?? e.action}
                                  {e.label && <span className="text-muted-foreground font-normal"> · {e.label}</span>}
                                </div>
                              )}
                              {e.action === 'create' ? (
                                <div className="text-xs text-muted-foreground">Yeni kayıt oluşturuldu.</div>
                              ) : changes.length === 0 ? null : changes.map(([field, pair]) => {
                                const [before, after] = pair as [unknown, unknown]
                                return (
                                  <div key={field} className="text-xs text-muted-foreground">
                                    <span className="font-medium text-foreground/80">{FIELD_LABEL[field] ?? field}:</span>{' '}
                                    {field === 'deleted_at'
                                      ? <span>{after ? 'kayıt silindi' : 'kayıt geri getirildi'}</span>
                                      : <>
                                          <span>{formatValue(field, before, currency)}</span>
                                          <span className="mx-1">→</span>
                                          <span className="text-foreground">{formatValue(field, after, currency)}</span>
                                        </>}
                                  </div>
                                )
                              })}
                            </div>
                          )
                        })}
                        {g.entries.length > 50 && (
                          <div className="text-xs text-muted-foreground">ve {g.entries.length - 50} kayıt daha</div>
                        )}
                        {g.entries[0].device && (
                          <div className="text-xs text-muted-foreground">Cihaz: {g.entries[0].device}</div>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {showList && groups.length > limit && (
          <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setLimit(l => l + PAGE)}>
            Daha fazla göster
          </Button>
        )}
      </div>
      )}
    </SettingRow>

        <AlertDialog.Root open={!!pending} onOpenChange={o => { if (!o && !busy) setPending(null) }}>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
            <AlertDialog.Content className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-6 shadow-xl">
              <AlertDialog.Title className="text-base font-semibold text-foreground mb-1">
                {pending?.plan.conflicts.length ? 'Kayıt sonradan değişmiş' : 'Geri alınsın mı?'}
              </AlertDialog.Title>
              <AlertDialog.Description asChild>
                <div className="text-sm text-muted-foreground mb-5 flex flex-col gap-2">
                  {pending && pending.plan.conflicts.length > 0 && (
                    <p>
                      <span className="font-medium text-foreground">{pending.plan.conflicts.slice(0, 3).join(', ')}</span>
                      {pending.plan.conflicts.length > 3 && ` ve ${pending.plan.conflicts.length - 3} kayıt daha`}
                      {' '}bu eylemden sonra yine değiştirilmiş. Geri alırsan sonraki değişikliklerin de bu alanlarda kaybolur.
                    </p>
                  )}
                  {pending && (
                    <p>
                      {pending.plan.ops.length} kayıt bu eylemden önceki hâline dönecek.
                      {pending.plan.skipped > 0 && ` ${pending.plan.skipped} kayıt zaten o hâlde ya da artık yok; atlanacak.`}
                      {' '}Geri almayı da sonradan bu listeden geri alabilirsin.
                    </p>
                  )}
                </div>
              </AlertDialog.Description>
              <div className="flex justify-end gap-2">
                <AlertDialog.Cancel asChild>
                  <Button variant="ghost" size="sm" disabled={busy}>Vazgeç</Button>
                </AlertDialog.Cancel>
                <Button size="sm" loading={busy} onClick={() => void confirmUndo()}>Geri al</Button>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
    </>
  )
}
