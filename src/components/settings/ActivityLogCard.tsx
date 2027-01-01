'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertDialog } from 'radix-ui'
import { ChevronRight } from 'lucide-react'
import { IC, Icon } from '@/components/layout/sidebar/icons'
import { AccountAvatar } from '@/components/accounts/AccountAvatar'
import { SettingRow } from './SettingRow'
import { ActivityDetail } from './ActivityDetail'
import { Button } from '@/components/ui/button'
import { useAccountStore, useCategoryStore, useDebtStore, usePaymentsStore, usePeopleStore, useTransactionStore } from '@/store'
import { loadActivityLog, ACTIVITY_RETENTION_DAYS } from '@/store/activity-log.store'
import { planUndo, undoneBatches, type UndoPlan } from '@/lib/activity-undo'
import { localBatch, localRowOf, isSyncTable, type BatchOp, type SyncTable } from '@/lib/sync/engine'
import { reloadTable } from '@/lib/reload-stores'
import { isReadOnlyWorkspaceError } from '@/lib/workspace-permissions'
import { formatDate } from '@/lib/utils/date'
import { formatCurrency } from '@/lib/utils/currency'
import { cn } from '@/lib/utils'
import { groupActivities, describeActivity, type ActivityGroup, type ActivityNames } from '@/lib/activity-view'
import type { ActivityLogEntry } from '@/types'

/* ────────────────────────────────────────────────────────────────────────
   Ayarlar → İşlem Kaydı

   Uygulamada yapılan her oluşturma / düzenleme / silme (son 90 gün).
   Görünüm: solda eylemler, sağda seçilenin ayrıntısı (kullanıcı seçimi D,
   23 Ara 2026); dar ekranda ayrıntı listenin yerine açılır. Satırların okunur
   hâli lib/activity-view.ts'te: aynı anda yazılanlar TEK eylemdir ve birlikte
   geri alınır. Geri alma da kayda girer.
   Yazma yolu: sync engine (recordActivity). Okuma: activity-log.store.ts.
   Geri alma planı: lib/activity-undo.ts.
──────────────────────────────────────────────────────────────────────── */

const PAGE = 20

/** Hesabı olmayan kayıtların ikonu */
const ENTITY_ICON: Record<string, string> = {
  accounts: IC.accounts, transactions: IC.tx, categories: IC.categories, budgets: IC.budgets, debts: IC.debts,
  investment_transactions: IC.investments, people: IC.recipient, recurring_transactions: IC.recurring,
  payment_plans: IC.payments, payment_occurrences: IC.payments, savings_goals: IC.goals, trips: IC.trips, transaction_rules: IC.wand,
}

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
  reconciliations: 'Bakiye kontrolü',
  fromAccountId:   'Ödeme hesabı',
  paidAmount:      'Ödenen tutar',
  paidDate:        'Ödeme tarihi',
  statementDate:   'Kesim tarihi',
  dayOfMonth:      'Ödeme günü',
  startMonth:      'Takip başlangıcı',
  startDate:       'Başlangıç',
  endDate:         'Bitiş',
  includedIds:     'Elle eklenen harcama',
  excludedIds:     'Çıkarılan harcama',
}

const MAX_TEXT = 60
const clip = (t: string) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t)
const isIsoDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })

type Pending = { group: ActivityGroup; plan: UndoPlan }

export function ActivityLogCard() {
  const [rows, setRows]       = useState<ActivityLogEntry[] | null>(null)
  const [limit, setLimit]     = useState(PAGE)
  /** Seçili eylem; yoksa geniş ekranda en yenisi, dar ekranda yalnız liste */
  const [picked, setPicked]   = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy]       = useState(false)
  const [notice, setNotice]   = useState<string | null>(null)
  const boxRef  = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)

  const categories = useCategoryStore(s => s.categories)
  const accounts   = useAccountStore(s => s.accounts)
  const people     = usePeopleStore(s => s.people)
  const transactions = useTransactionStore(s => s.transactions)
  const debts      = useDebtStore(s => s.debts)
  const plans      = usePaymentsStore(s => s.plans)
  const occurrences = usePaymentsStore(s => s.occurrences)

  const refresh = useCallback(async () => {
    setRows(await loadActivityLog())
  }, [])

  useEffect(() => {
    let alive = true
    void loadActivityLog().then(r => { if (alive) setRows(r) })
    return () => { alive = false }
  }, [])

  const rowOf = useMemo(() => {
    const index = (list: { id: string }[]) => new Map(list.map(r => [r.id, r as unknown as Record<string, unknown>]))
    const tables: Record<string, Map<string, Record<string, unknown>>> = {
      transactions: index(transactions), accounts: index(accounts), payment_occurrences: index(occurrences), payment_plans: index(plans),
    }
    return (entity: string, id: string) => tables[entity]?.get(id)
  }, [transactions, accounts, occurrences, plans])
  const groups = useMemo(() => groupActivities(rows ?? [], rowOf), [rows, rowOf])
  const byKey  = useMemo(() => new Map(groups.map(g => [g.key, g])), [groups])
  const undone = useMemo(() => undoneBatches(rows ?? []), [rows])

  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    // Silinmiş kart/borç/kategori: kaydın o günkü adı (en yenisi başta)
    for (const r of rows ?? []) if (r.label && !m.has(r.entityId)) m.set(r.entityId, r.label)
    for (const c of categories) m.set(c.id, c.name)
    for (const a of accounts) m.set(a.id, a.name)
    for (const p of people) m.set(p.id, p.name)
    for (const d of debts) m.set(d.id, d.name)
    return m
  }, [rows, categories, accounts, people, debts])

  const formatValue = useCallback((field: string, value: unknown, currency?: unknown): string => {
    if (value === undefined || value === null || value === '') return '—'
    if (field === 'deleted_at') return 'silindi'
    if (field === 'status' && value === 'paid') return 'Ödendi'
    if (field === 'status' && value === 'skipped') return 'Atlandı'
    if (typeof value === 'boolean') return value ? 'Evet' : 'Hayır'
    if (typeof value === 'number' && /amount|balance|limit|price/i.test(field)) {
      return formatCurrency(value, field === 'amountTry' ? 'TRY' : (typeof currency === 'string' ? currency as 'TRY' : 'TRY'))
    }
    if (typeof value === 'string' && /Id$/.test(field)) return nameOf.get(value) ?? clip(value)
    if (isIsoDay(value) && /date|At$|Date$/i.test(field)) return formatDate(value.slice(0, 10))
    if (Array.isArray(value) && /Ids$/.test(field)) return value.length ? `${value.length} harcama` : '—'
    if (Array.isArray(value)) return value.every(v => typeof v === 'string') ? clip(value.join(', ')) || '—' : `${value.length} öğe`
    if (typeof value === 'object') return '…'
    return clip(String(value))
  }, [nameOf])

  async function askUndo(group: ActivityGroup) {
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

  const names = useMemo<ActivityNames>(() => ({
    row: rowOf, name: id => nameOf.get(id), value: formatValue, fieldLabel: f => FIELD_LABEL[f] ?? f,
  }), [rowOf, nameOf, formatValue])
  const accountById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])

  const visible = groups.slice(0, limit)
  const views = useMemo(
    () => new Map(groups.slice(0, limit).map(g => [g.key, describeActivity(g, byKey, names)])),
    [groups, limit, byKey, names],
  )
  const selected = (picked && byKey.get(picked)) || groups[0]
  /** Dar ekranda listenin yerine ayrıntı açık */
  const inDetail = !!picked && byKey.has(picked)

  function pick(key: string) {
    setNotice(null)
    setPicked(key)
    // Dar ekranda ayrıntı listenin yerini alır: başına kay, odak "geri"ye geçsin
    requestAnimationFrame(() => {
      if (!backRef.current?.offsetParent) return
      backRef.current.focus({ preventScroll: true })
      boxRef.current?.scrollIntoView({ block: 'start' })
    })
  }

  function back() {
    const key = picked
    setPicked(null)
    requestAnimationFrame(() => {
      const el = boxRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key ?? '')}"]`)
      el?.focus({ preventScroll: true })
      el?.scrollIntoView({ block: 'center' })
    })
  }

  function avatar(accountId: string | null, entity: string, size: 'sm' | 'md') {
    const account = accountId ? accountById.get(accountId) : undefined
    // Hesabın adı başlıkta zaten var; ekran okuyucu iki kez okumasın
    if (account) return <span aria-hidden className="flex-none"><AccountAvatar account={account} size={size} /></span>
    return (
      <span aria-hidden className={cn('grid flex-none place-items-center rounded-[10px] bg-muted text-foreground', size === 'sm' ? 'size-8' : 'size-10')}>
        <Icon d={ENTITY_ICON[entity] ?? IC.list} size={18} />
      </span>
    )
  }

  const selectedView = selected ? views.get(selected.key) ?? describeActivity(selected, byKey, names) : null

  return (
    <>
    <SettingRow
      icon={IC.list}
      title="İşlem kaydı"
      short={`Son ${ACTIVITY_RETENTION_DAYS} gün; buradan geri alınır`}
      long={`Son ${ACTIVITY_RETENTION_DAYS} günde yaptığın her ekleme, düzenleme ve silme. Bir eylemi buradan geri alabilirsin; aynı anda yapılan toplu değişiklikler birlikte geri alınır.`}
      value={rows === null ? undefined : groups.length === 0 ? 'Kayıt yok' : `${groups.length} eylem`}
    />
    <div ref={boxRef} className="@container min-w-0 scroll-mt-36 px-4 pb-4 empty:hidden">
      {notice && (
        <div role="status" className="mb-3 text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">{notice}</div>
      )}
      {rows !== null && groups.length === 0 && (
        <div className="text-xs text-muted-foreground">Henüz kayıt yok. Bundan sonra yaptığın değişiklikler burada görünecek.</div>
      )}
      {selected && selectedView && (
        <div className="@2xl:grid @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-5">
          <div className={cn('min-w-0', inDetail && 'hidden @2xl:block')}>
            <ul className="flex flex-col" data-testid="activity-log">
              {visible.map((g, i) => {
                const view = views.get(g.key)!
                const on = g.key === selected.key
                return (
                  <li key={g.key}>
                    {(i === 0 || visible[i - 1].day !== g.day) && (
                      <div className={cn('px-2 pb-1 text-xs font-medium text-muted-foreground', i > 0 && 'pt-4')}>
                        {formatDate(g.day, 'd MMMM EEEE')}
                      </div>
                    )}
                    <button
                      type="button"
                      data-key={g.key}
                      onClick={() => pick(g.key)}
                      aria-current={on || undefined}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring',
                        on && '@2xl:bg-muted @2xl:hover:bg-muted',
                      )}
                    >
                      {avatar(view.accountId, view.entity, 'sm')}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium break-words">{view.title}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground break-words">
                          <span className="tabular-nums">{timeOf(g.at)}</span>{view.sub && ` · ${view.sub}`}
                        </span>
                        {undone.has(g.key) && (
                          <span className="mt-1 inline-block rounded-md border bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Geri alındı</span>
                        )}
                      </span>
                      <ChevronRight aria-hidden className="size-4 flex-none text-muted-foreground" />
                    </button>
                  </li>
                )
              })}
            </ul>
            {groups.length > limit && (
              <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setLimit(l => l + PAGE)}>
                Daha fazla göster
              </Button>
            )}
          </div>

          <div className={cn('min-w-0', !inDetail && 'hidden @2xl:block')}>
            <button
              ref={backRef}
              type="button"
              onClick={back}
              className="mb-2 flex h-11 items-center gap-1.5 rounded-lg pr-3 text-sm text-muted-foreground hover:text-foreground @2xl:hidden"
            >
              <Icon d={IC.back} size={16} /> Tüm kayıtlar
            </button>
            <ActivityDetail
              key={selected.key}
              group={selected}
              view={selectedView}
              names={names}
              avatar={avatar(selectedView.accountId, selectedView.entity, 'md')}
              undone={undone.has(selected.key)}
              onUndo={() => void askUndo(selected)}
            />
          </div>
        </div>
      )}
    </div>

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
