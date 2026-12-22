'use client'

import { useSettledRecurring } from '@/store/recurring-settled'
import { useMemo, useState } from 'react'
import { notFound, useRouter } from 'next/navigation'
import { usePeopleStore, useTransactionStore, useSettingsStore } from '@/store'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { PersonEditModal } from '@/components/people/board/PersonEditModal'
import { BOARDS } from '@/components/people/board/shared'
import { TransactionList } from '@/components/transactions/TransactionList'
import { FlowOverview } from '@/components/overview/FlowOverview'
import { projectPlannedTransactions } from '@/lib/utils/planned'
import { isFutureDate } from '@/components/transactions/views/shared'
import { today } from '@/lib/utils/date'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useWorkspaceSwitchFallback } from '@/lib/hooks/useWorkspaceSwitchFallback'
import { SelectField } from '@/components/ui/Select'
import { isFlowTx, listTypeOf } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import type { PersonRole } from '@/types'

interface Props {
  id: string
  role: PersonRole
  backHref: string
  backLabel: string
}

export default function PersonDetailClient({ id, role, backHref, backLabel }: Props) {
  const router      = useRouter()
  const people      = usePeopleStore(s => s.people)
  const peopleReady = usePeopleStore(s => s.ready)
  const transactions = useTransactionStore(s => s.transactions)
  const txsReady    = useTransactionStore(s => s.ready)
  const recurring   = useSettledRecurring().recurring
  // İşlemler, hesap ve kategori detayıyla ORTAK ayar
  const showFuture    = useSettingsStore(s => s.showFutureTxs)
  const setShowFuture = useSettingsStore(s => s.setShowFutureTxs)
  const [editing, setEditing] = useState(false)

  const [search,     setSearch]     = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  // Toplu düzenleme seçimi — filtre değişince temizlenir
  const sel = useTxSelection(`${search}|${typeFilter}|${showFuture}`)

  const person = people.find(p => p.id === id && p.role === role)

  const allTxs = useMemo(
    () => transactions.filter(t =>
      role === 'family_member' ? t.familyMemberId === id : t.recipientId === id,
    ),
    [transactions, id, role],
  )

  const filteredTxs = useMemo(
    () => allTxs.filter(t => {
      if (typeFilter && listTypeOf(t) !== typeFilter) return false
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    }),
    [allTxs, typeFilter, search],
  )

  // Planlanan gelecek işlemler (tekrarlayan şablonlardan, 12 ay ileri) — bu
  // kişiye bağlı olanlar; kategori detayıyla aynı kural.
  const projectedTxs = useMemo(() => {
    if (!showFuture) return []
    return projectPlannedTransactions({
      recurring,
      periodType:  'all',
      periodEnd:   '',
      todayStr:    today(),
      existingIds: new Set(transactions.map(t => t.id)),
    }).filter(t => {
      if ((role === 'family_member' ? t.familyMemberId : t.recipientId) !== id) return false
      if (typeFilter && listTypeOf(t) !== typeFilter) return false
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [showFuture, recurring, transactions, id, role, typeFilter, search])
  const projectedIds = useMemo(() => new Set(projectedTxs.map(t => t.id)), [projectedTxs])
  // Kutu kapalıyken deftere kaydedilmiş gelecek tarihli işlemler de gizlenir
  const listTxs = useMemo(
    () => (showFuture ? [...filteredTxs, ...projectedTxs] : filteredTxs.filter(t => !isFutureDate(t.date))),
    [showFuture, filteredTxs, projectedTxs],
  )

  // Başlık Gelir/Gider + İşlem sayısı AYNI akış kuralıyla (isFlowTx) hesaplanır:
  // onay bekleyen/gelecek, mutabakat ghost'u ve yatırım anaparası hariç — Dashboard/
  // Raporlar kapsamıyla tutarlı ve toplam↔sayaç aynı kümeden. Kapsam tüm-zaman
  // (arama/tür kutusu yalnız alttaki listeyi süzer, başlık toplamlarını değil).
  // ₺ (baz PB) TRY-normalize (baseAmount) + kuruş-exact.
  // collapseInstallments: taksitli alışverişler Raporlar ile aynı "satın alma
  // ayına toplu yaz" kuralıyla sayılır — LİSTE (`allTxs`/`filteredTxs`, ham)
  // buna dahil değil.
  const flowTxs = useMemo(
    () => collapseInstallments(transactions)
      .filter(t => (role === 'family_member' ? t.familyMemberId === id : t.recipientId === id) && isFlowTx(t)),
    [transactions, id, role],
  )

  // Alan değişince bu kişi yeni alanda yoksa aynı adlı kişiye, yoksa listeye geç
  const redirecting = useWorkspaceSwitchFallback(person, peopleReady, {
    candidates: people.filter(p => p.role === role && !p.isArchived),
    listHref:   backHref,
    hrefFor:    p => `${backHref}/${p.id}`,
  })

  if (!peopleReady || !txsReady || redirecting) return null
  if (!person) return notFound()

  return (
    <>
      {/* Back header */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30 flex-shrink-0">
        <button
          onClick={() => router.push(backHref)}
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
          {backLabel}
        </button>
      </div>

      {/* ── Özet (ortak: FlowOverview — etiket ve kategori detayıyla aynı) ── */}
      <FlowOverview
        testId="person-stats"
        txs={flowTxs}
        heading={
          <div className="flex items-center gap-2 min-w-0">
            <PersonAvatar person={person} size="sm" />
            <h1 className="text-base font-semibold text-foreground truncate">{person.name}</h1>
            <span className="text-xs font-medium text-muted-foreground flex-shrink-0">
              {role === 'family_member' ? 'Aile üyesi' : 'Alıcı'}
            </span>
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={role === 'family_member' ? 'Aile üyesini düzenle' : 'Alıcıyı düzenle'}
              title="Düzenle"
              className="flex-shrink-0 size-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            >
              <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={14} height={14}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125" />
              </svg>
            </button>
          </div>
        }
      />

      {/* Search + type filter */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-border flex-shrink-0">
        <input
          type="text"
          placeholder="İşlem ara..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-32 text-sm bg-background px-4 py-2 rounded-xl border border-transparent focus:border-border outline-none placeholder:text-muted-foreground/60 text-foreground"
        />
        <SelectField
          value={typeFilter}
          onChange={e => setTypeFilter(e.target.value)}
          options={[
            { value: '',         label: 'Tüm Türler' },
            { value: 'expense',  label: 'Gider' },
            { value: 'income',   label: 'Gelir' },
            { value: 'transfer', label: 'Transfer' },
          ]}
          className="w-fit bg-card text-xs"
        />
        <label className="flex items-center gap-2 cursor-pointer select-none whitespace-nowrap pl-1">
          <input
            type="checkbox"
            checked={showFuture}
            onChange={e => setShowFuture(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
          />
          <span className="text-xs font-medium text-muted-foreground">Gelecek işlemler</span>
        </label>
      </div>

      {/* Transaction list */}
      {/* Standart işlem tablosunun sıkı hali (detay sayfaları: dense) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          pageScroll
          transactions={listTxs}
          projectedIds={projectedIds}
          showAccount
          emptyTitle="İşlem bulunamadı"
          emptyDescription={search || typeFilter ? 'Filtreyle eşleşen işlem yok.' : `${person.name} için henüz işlem eklenmemiş.`}
          selectable
          selectedIds={sel.selectedIds}
          onToggleSelect={sel.toggle}
          onSelectMany={sel.selectMany}
        />
      </div>

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />
      {editing && (
        <PersonEditModal
          config={BOARDS[role === 'family_member' ? 'member' : 'recipient']}
          person={person}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  )
}
