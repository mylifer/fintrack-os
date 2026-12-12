'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { DropdownMenu } from 'radix-ui'
import { IconArrowBackUp, IconArrowLeft, IconDots, IconSearch, IconTrash } from '@tabler/icons-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { TransactionList } from '@/components/transactions/TransactionList'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { findLinkedInvestSell } from '@/components/transactions/TransactionList'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useAccountStore, useInvestmentStore, usePeopleStore, useTransactionStore, useWorkspaceStore } from '@/store'
import { isCommitted, statementKind, useStatementDraftsStore, type StatementDraft, type StatementKind } from '@/store/statement-drafts.store'
import { rowInWorkspace } from '@/lib/workspace-context'
import { foldText } from '@/lib/auto-category'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, localDay } from '@/lib/utils/date'
import { cn } from '@/lib/utils'
import { StatementDocumentsButton } from '@/components/accounts/AccountDocuments'
import { statementDocMeta } from '@/lib/account-documents'
import { touchingChoiceCount } from '@/lib/statement-import/history'
import { StatementBankIcon, statementAmount, statementKindLabel, statementRange, statementTitle } from './StatementCardHeader'

export { statementRange }
import type { Transaction } from '@/types'

/* ── Yüklenen (onaylanmış) ekstreler ─────────────────────────────────────────
   Onaylanan ekstre silinmez: dönemi, hesabı ve onayda girilen işlemlerin
   kimlikleriyle saklanır (statement-drafts.store, committedAt). Buradan bir
   ekstre açılınca o ekstrede girilen işlemler ve ekstrenin dönemindeki bütün
   işlemler listelenir; satıra tıklayınca işlem düzenleme penceresi açılır,
   birden çok satır seçilip toplu düzenlenebilir. "Satırlar ve kararlar" ekstreyi
   ilk yüklendiği haliyle, her satıra verilen kararla ("Girme" dahil) açar;
   değiştirilen kararlar yalnız o satırlara uygulanır (lib/statement-import/history.ts).
   "Geri al": ekstreden girilen ve hâlâ duran kayıtlar toplu silmeyle (taksit,
   borç, transfer karşı bacağı dahil) silinir; ekstre kararlarıyla yarım kalan
   taslağa döner — yanlış hesaba yüklenen ekstre hesabı değiştirilip yeniden
   onaylanabilir. Mevcut kayıtlara yapılan yamalar (onay, karşı taraf adı) ve
   Kart Takvimi değişiklikleri onay anında saklanmadığı için geri alınmaz. */

const stamp = (iso: string) => formatDate(localDay(iso), 'd MMM yyyy') + ' ' + new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })

export function StatementHistory() {
  const workspaceId = useWorkspaceStore(s => s.activeId)
  const allDrafts   = useStatementDraftsStore(s => s.drafts)
  const searchParams = useSearchParams()
  const openId = searchParams.get('ekstre')
  const kindParam: StatementKind | null = searchParams.get('tur') === 'donem-ici' ? 'period' : searchParams.get('tur') === 'ekstre' ? 'statement' : null
  // Başka cihazda onaylanan ekstreler için bulutla eşitle
  useEffect(() => { const s = useStatementDraftsStore.getState(); s.load(); void s.sync() }, [])

  const list = allDrafts
    .filter(d => isCommitted(d) && (!workspaceId || rowInWorkspace(d, workspaceId)))
    .sort((a, b) => b.statement.statementDate.localeCompare(a.statement.statementDate) || b.committedAt!.localeCompare(a.committedAt!))

  const open = openId ? list.find(d => d.id === openId) : undefined
  if (openId && open) return <StatementDetail draft={open} />
  // Sekme: adresteki tür, yoksa ekstre (ekstre yoksa dönem içi)
  const kind = kindParam ?? (list.some(d => statementKind(d.statement) === 'statement') || !list.length ? 'statement' : 'period')
  return <StatementIndex list={list} kind={kind} missing={!!openId} />
}

export const KIND_LABEL: Record<StatementKind, string> = { statement: 'Ekstreler', period: 'Dönem içi işlemler' }
const kindParamOf = (k: StatementKind) => (k === 'period' ? 'donem-ici' : 'ekstre')

/** Ekstreler / Dönem içi işlemler sekmeleri (bağlantı: sekme adreste kalır) */
export function KindTabs({ base, kind, counts }: { base: string; kind: StatementKind; counts: Record<StatementKind, number> }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 w-full sm:w-fit" role="tablist">
      {(['statement', 'period'] as const).map(k => (
        <Link key={k} href={`${base}?tur=${kindParamOf(k)}`} role="tab" aria-selected={kind === k} replace
          className={cn('rounded-md px-3 py-1.5 text-sm font-medium text-center transition-all whitespace-nowrap',
            kind === k ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          {KIND_LABEL[k]} <span className="tabular-nums text-muted-foreground font-normal">{counts[k]}</span>
        </Link>
      ))}
    </div>
  )
}

function StatementIndex({ list: all, kind, missing }: { list: StatementDraft[]; kind: StatementKind; missing: boolean }) {
  const accounts = useAccountStore(s => s.accounts)
  const remove   = useStatementDraftsStore(s => s.remove)
  const uncommit = useStatementDraftsStore(s => s.uncommit)
  const transactions = useTransactionStore(s => s.transactions)
  const removeMany   = useTransactionStore(s => s.removeMany)
  const investTxs    = useInvestmentStore(s => s.transactions)
  const [confirm, setConfirm] = useState<{ id: string; kind: 'remove' | 'undo' } | null>(null)
  const [undoing, setUndoing] = useState<string | null>(null)
  const [undoNotice, setUndoNotice] = useState<{ id: string; text: string; reopen: boolean } | null>(null)
  const liveIds = useMemo(() => new Set(transactions.filter(t => !t.deleted_at).map(t => t.id)), [transactions])

  /** Ekstreden girilen, hâlâ duran kayıtları sil; ekstreyi taslağa döndür */
  async function undoStatement(d: StatementDraft) {
    setUndoing(d.id)
    try {
      // Başka cihazda silinen/düzenlenen kayıtlar da hesaba katılsın
      await useTransactionStore.getState().load()
      const own = new Set(d.createdTxIds ?? [])
      const live = useTransactionStore.getState().transactions.filter(t => !t.deleted_at && own.has(t.id))
      // Yatırım satışına bağlı kayıt özel temizlik ister (toplu silmeyle aynı kural)
      const deletable = live.filter(t => !findLinkedInvestSell(t, investTxs))
      if (deletable.length) await removeMany(deletable.map(t => t.id))
      const left = live.length - deletable.length
      if (left) {
        setUndoNotice({ id: d.id, reopen: false, text: `${deletable.length} kayıt silindi. ${left} kayıt yatırım satışına bağlı olduğu için silinmedi; ekstreyi açıp bunları tek tek sil, sonra tekrar geri al.` })
        return
      }
      uncommit(d.id)
      setUndoNotice({ id: d.id, reopen: true, text: `“${statementTitle(d)}” geri alındı: ${deletable.length} kayıt silindi, ekstre yarım kalan taslaklara döndü.` })
    } catch (err) {
      console.error('[statement-history:undo]', err)
      setUndoNotice({ id: d.id, reopen: false, text: 'Geri alınamadı; hiçbir şey değişmemiş olabilir. Tekrar dene.' })
    } finally {
      setUndoing(null)
      setConfirm(null)
    }
  }
  const counts = {
    statement: all.filter(d => statementKind(d.statement) === 'statement').length,
    period: all.filter(d => statementKind(d.statement) === 'period').length,
  }
  const list = all.filter(d => statementKind(d.statement) === kind)

  // Hesaba göre grupla (kullanıcı seçimi E, 12 Ara 2026): bir kartın ekstre
  // geçmişi üst üste görünür, eksik ay fark edilir. Liste zaten kesim tarihine
  // göre sıralı olduğu için en yeni ekstresi olan hesap en üstte çıkar.
  const groups: { accountId: string; name: string; drafts: StatementDraft[] }[] = []
  for (const d of list) {
    const g = groups.find(x => x.accountId === d.accountId)
    if (g) g.drafts.push(d)
    else groups.push({ accountId: d.accountId, name: accounts.find(a => a.id === d.accountId)?.name ?? 'Hesap bulunamadı', drafts: [d] })
  }

  const undoBanner = undoNotice && (
    <div role="status" className="text-xs font-medium px-4 py-2.5 rounded-xl bg-muted text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="flex-1 min-w-0">{undoNotice.text}</span>
      {undoNotice.reopen && <Link href={`/ekstre-yukle?taslak=${undoNotice.id}`} className="text-primary font-medium whitespace-nowrap">Hesabı seçip yeniden yükle →</Link>}
    </div>
  )

  if (!all.length) {
    return (
      <div className="max-w-2xl mx-auto w-full flex flex-col gap-3">
        {undoBanner}
        {missing && <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">Bu ekstre bulunamadı (listeden kaldırılmış ya da başka bir çalışma alanına ait olabilir).</div>}
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            title="Yüklenmiş ekstre yok"
            description="Onayladığın ekstreler burada dönemiyle birlikte saklanır; açıp o dönemin işlemlerini düzenleyebilirsin."
            action={<Link href="/ekstre-yukle" className={buttonVariants({ className: 'rounded-xl' })}>Ekstre yükle</Link>}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto w-full flex flex-col gap-3">
      {missing && <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">Bu ekstre bulunamadı (listeden kaldırılmış ya da başka bir çalışma alanına ait olabilir).</div>}
      <KindTabs base="/ekstre-yukle/yuklenenler" kind={kind} counts={counts} />
      {undoBanner}
      <p className="text-sm text-muted-foreground">
        {kind === 'period'
          ? 'Onayladığın dönem içi işlem listeleri (ekstresi henüz kesilmemiş harcamalar). Ekstreler ayrı sekmede.'
          : 'Onayladığın kart ekstreleri ve hesap dökümleri.'}
        {' '}Birini açınca ondan girilen işlemleri ve dönemdeki bütün işlemleri görür, düzenlersin.
      </p>
      {!list.length && (
        <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {kind === 'period' ? 'Onaylanmış dönem içi işlem listesi yok.' : 'Onaylanmış ekstre yok.'}
        </div>
      )}
      {groups.map(g => {
        const head = g.drafts[0]
        const headAmount = statementAmount(head.statement)
        const account = accounts.find(a => a.id === g.accountId)
        return (
          <div key={g.accountId} className="rounded-xl border border-border bg-card overflow-hidden">
            {/* Hesap başlığı: ad, banka, kaç belge, en son tutar */}
            <div className="flex items-center gap-3 px-4 py-3 bg-muted/40 border-b border-border">
              <StatementBankIcon statement={head.statement} account={account} size="sm" />
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{g.name}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {head.statement.bankLabel} · <span className="tabular-nums">{g.drafts.length}</span> belge
                </div>
              </div>
              {headAmount && (
                <div className="ml-auto text-right flex-shrink-0">
                  <div className="text-sm font-semibold tabular-nums">{formatCurrency(headAmount.value)}</div>
                  <div className="text-xs text-muted-foreground">son {headAmount.label}</div>
                </div>
              )}
            </div>
            {g.drafts.map(d => {
              const st = d.statement
              const { start: from, end: to } = statementRange(d)
              const created = d.createdTxIds?.length ?? 0
              const stillLive = (d.createdTxIds ?? []).filter(id => liveIds.has(id)).length
              const touched = touchingChoiceCount(d.choices)
              const amount = statementAmount(st)
              return (
                <div key={d.id} className="border-b border-border last:border-b-0">
                  {/* Telefonda tutar kendi satırına iner, ⋯ sağ üste sabitlenir */}
                  <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 pr-14 sm:pr-4 hover:bg-muted/30 transition-colors">
                    <Link href={`/ekstre-yukle/yuklenenler?ekstre=${d.id}`} className="min-w-0 flex-1 group">
                      <div className="text-sm font-semibold tabular-nums group-hover:underline underline-offset-2">
                        {formatDate(from, 'd MMM')} – {formatDate(to, 'd MMM yyyy')}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 [overflow-wrap:anywhere]">
                        {statementKindLabel(st)} · {d.fileName} · <span className="tabular-nums">{st.lines.length}</span> satır
                        {' · '}{created ? <><span className="tabular-nums">{created}</span> kayıt girildi</> : 'kayıt girilmedi'}
                        {' · '}onay <span className="tabular-nums">{stamp(d.committedAt!)}</span>
                      </div>
                    </Link>
                    {amount && (
                      <div className="w-full flex items-baseline justify-between gap-3 border-t border-border pt-2
                                      sm:w-auto sm:block sm:text-right sm:border-0 sm:pt-0 sm:flex-shrink-0">
                        <div className="text-sm font-semibold tabular-nums">{formatCurrency(amount.value)}</div>
                        <div className="text-xs text-muted-foreground whitespace-nowrap">
                          {st.dueDate ? <>son ödeme <span className="tabular-nums">{formatDate(st.dueDate, 'd MMM')}</span></> : 'kapanış'}
                        </div>
                      </div>
                    )}
                    {/* İkincil işlemler menüde: her satırda dört düğme durmuyor */}
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button type="button" aria-label="Ekstre işlemleri"
                          className="absolute right-3 top-2.5 sm:static size-8 flex-shrink-0 rounded-lg border border-border text-muted-foreground flex items-center justify-center hover:bg-muted transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                          <IconDots className="size-4" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content align="end" sideOffset={6}
                          className="z-50 min-w-[14rem] rounded-xl border border-border bg-popover p-1 shadow-lg">
                          <DropdownMenu.Item asChild>
                            <Link href={`/ekstre-yukle/yuklenenler?ekstre=${d.id}`}
                              className="flex rounded-lg px-3 py-2 text-sm outline-none data-highlighted:bg-muted cursor-pointer">İşlemleri aç</Link>
                          </DropdownMenu.Item>
                          <DropdownMenu.Item asChild>
                            <Link href={`/ekstre-yukle?taslak=${d.id}`}
                              className="flex rounded-lg px-3 py-2 text-sm outline-none data-highlighted:bg-muted cursor-pointer">Satırlar ve kararlar</Link>
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator className="my-1 h-px bg-border" />
                          <DropdownMenu.Item onSelect={() => setConfirm({ id: d.id, kind: 'undo' })}
                            className="flex rounded-lg px-3 py-2 text-sm text-destructive outline-none data-highlighted:bg-destructive/10 cursor-pointer">Geri al</DropdownMenu.Item>
                          <DropdownMenu.Item onSelect={() => setConfirm({ id: d.id, kind: 'remove' })}
                            className="flex rounded-lg px-3 py-2 text-sm text-destructive outline-none data-highlighted:bg-destructive/10 cursor-pointer">Listeden kaldır</DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                  {confirm?.id === d.id && confirm.kind === 'undo' && (
                    <div className="flex flex-wrap items-center gap-2 bg-destructive/5 px-4 py-2.5">
                      <span className="text-xs text-muted-foreground flex-1 min-w-[12rem]">
                        {stillLive
                          ? <>Bu ekstreden girilen <span className="font-semibold text-foreground tabular-nums">{stillLive}</span> kayıt silinecek; ekstre kararlarıyla yarım kalan taslağa döner, hesabı değiştirip yeniden onaylayabilirsin. Mevcut kayıtlarda yaptığı güncellemeler (onay, karşı taraf adı) ve kartın ekstre tarihlerinde yaptığı değişiklikler geri alınmaz.</>
                          : 'Bu ekstreden girilen kayıtların hepsi zaten silinmiş. Ekstre yarım kalan taslağa döner.'}
                        {touched > 0 && <> <span className="font-semibold text-foreground">Dikkat:</span> bu ekstre <span className="font-semibold text-foreground tabular-nums">{touched}</span> satırda sistemdeki kayıtları sildi ya da değiştirdi (taksitli alımı iptal, tek iade, sistemden sil, tutar ya da tarih düzeltme). Geri alınca o kayıtlar geri gelmez; gerekirse İşlemler&rsquo;den elle yeniden gir.</>}
                      </span>
                      <Button size="sm" variant="ghost" className="rounded-lg" onClick={() => setConfirm(null)} disabled={undoing === d.id}>Vazgeç</Button>
                      <Button size="sm" variant="danger" className="rounded-lg" onClick={() => void undoStatement(d)} loading={undoing === d.id}>
                        <IconArrowBackUp className="size-4" />Geri al
                      </Button>
                    </div>
                  )}
                  {confirm?.id === d.id && confirm.kind === 'remove' && (
                    <div className="flex flex-wrap items-center gap-2 bg-destructive/5 px-4 py-2.5">
                      <span className="text-xs text-muted-foreground flex-1 min-w-[12rem]">Listeden kaldırılsın mı? İşlemlerine dokunulmaz.</span>
                      <Button size="sm" variant="ghost" className="rounded-lg" onClick={() => setConfirm(null)}>Vazgeç</Button>
                      <Button size="sm" variant="danger" className="rounded-lg" onClick={() => { remove(d.id); setConfirm(null) }}>
                        <IconTrash className="size-4" />Kaldır
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

type Scope = 'created' | 'period'

function StatementDetail({ draft }: { draft: StatementDraft }) {
  const accounts     = useAccountStore(s => s.accounts)
  const transactions = useTransactionStore(s => s.transactions)
  const people       = usePeopleStore(s => s.people)
  const account = accounts.find(a => a.id === draft.accountId)
  const { start, end } = statementRange(draft)
  const createdIds = useMemo(() => new Set(draft.createdTxIds ?? []), [draft.createdTxIds])
  const [scope, setScope] = useState<Scope>(createdIds.size ? 'created' : 'period')
  const [query, setQuery] = useState('')
  const sel = useTxSelection(`${draft.id}:${scope}`)

  const live = useMemo(() => transactions.filter(t => !t.deleted_at), [transactions])
  const created = useMemo(() => live.filter(t => createdIds.has(t.id)), [live, createdIds])
  const period = useMemo(() => live.filter(t =>
    (t.accountId === draft.accountId || t.toAccountId === draft.accountId) && t.date >= start && t.date <= end,
  ), [live, draft.accountId, start, end])

  const personName = useMemo(() => new Map(people.map(p => [p.id, p.name])), [people])
  const base = scope === 'created' ? created : period
  const q = foldText(query.trim())
  const shown: Transaction[] = q
    ? base.filter(t => foldText([t.description, t.merchant ?? '', t.recipientId ? personName.get(t.recipientId) ?? '' : '', String(t.amount).replace('.', ',')].join(' ')).includes(q))
    : base

  const st = draft.statement
  const tabs: [Scope, string, number][] = [
    ['created', 'Bu ekstreden girilenler', created.length],
    ['period', 'Dönemdeki tüm işlemler', period.length],
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/ekstre-yukle/yuklenenler?tur=${kindParamOf(statementKind(draft.statement))}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <IconArrowLeft className="size-4" />{KIND_LABEL[statementKind(draft.statement)]}
          </Link>
          <h2 className="text-xl font-semibold tracking-tight mt-1 flex items-center gap-2"><StatementBankIcon statement={draft.statement} account={account} size="sm" />{statementTitle(draft)}</h2>
          <div className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {formatDate(start, 'd MMM')} – {formatDate(end, 'd MMM yyyy')}
            {st.dueDate && <> · son ödeme {formatDate(st.dueDate, 'd MMM')}</>}
            {' · '}{account ? <Link href={`/accounts/${account.id}`} className="hover:underline underline-offset-2">{account.name}</Link> : 'Hesap bulunamadı'}
            {' · '}<span className="break-all">{draft.fileName}</span>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">Onaylandı: {stamp(draft.committedAt!)}</div>
        </div>
        <div className="flex gap-2">
          <StatementDocumentsButton draftId={draft.id} accountId={account?.id ?? draft.accountId ?? null} meta={statementDocMeta(draft.statement)} />
          <Link href={`/ekstre-yukle?taslak=${draft.id}`} className={buttonVariants({ size: 'sm', variant: 'outline', className: 'rounded-lg' })} title="Ekstre ilk yüklediğin haliyle, verdiğin kararlarla (“Girme” dediklerin dahil) açılır; bir kararı değiştirip kaydedebilirsin">
            Satırlar ve kararlar
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist">
          {tabs.map(([key, label, n]) => (
            <button key={key} type="button" role="tab" aria-selected={scope === key} onClick={() => setScope(key)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium transition-all whitespace-nowrap',
                scope === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
              {label} <span className="tabular-nums text-muted-foreground font-normal">{n}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px]">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <input
            value={query} onChange={e => setQuery(e.target.value)} placeholder="Açıklama, işyeri, alıcı ya da tutar ara"
            className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
      </div>
      {scope === 'created' && !createdIds.size && (
        <div className="text-xs text-muted-foreground">Bu ekstrenin onayında yeni kayıt girilmedi; satırların hepsi zaten sistemdeydi. Dönemdeki işlemlere bakabilirsin.</div>
      )}

      <TransactionList
        transactions={shown}
        showAccount={scope === 'created' || !account}
        primaryAccountId={scope === 'period' ? draft.accountId : undefined}
        emptyTitle="İşlem bulunamadı"
        emptyDescription={q ? 'Aramayla eşleşen işlem yok.' : scope === 'created' ? 'Bu ekstreden girilen işlemler silinmiş olabilir.' : 'Bu dönemde bu hesapta işlem yok.'}
        selectable
        selectedIds={sel.selectedIds}
        onToggleSelect={sel.toggle}
        onSelectMany={sel.selectMany}
      />

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />
    </div>
  )
}
