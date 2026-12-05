'use client'

import { useMemo, useState } from 'react'
import { notFound, useRouter } from 'next/navigation'
import { usePeopleStore, useTransactionStore } from '@/store'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { TransactionList } from '@/components/transactions/TransactionList'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useWorkspaceSwitchFallback } from '@/lib/hooks/useWorkspaceSwitchFallback'
import { SelectField } from '@/components/ui/Select'
import { formatCurrency } from '@/lib/utils/currency'
import { sumByType, isFlowTx } from '@/lib/utils/calculations'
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

  const [search,     setSearch]     = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  // Toplu düzenleme seçimi — filtre değişince temizlenir
  const sel = useTxSelection(`${search}|${typeFilter}`)

  const person = people.find(p => p.id === id && p.role === role)

  const allTxs = useMemo(
    () => transactions.filter(t =>
      role === 'family_member' ? t.familyMemberId === id : t.recipientId === id,
    ),
    [transactions, id, role],
  )

  const filteredTxs = useMemo(
    () => allTxs.filter(t => {
      if (typeFilter && t.type !== typeFilter) return false
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    }),
    [allTxs, typeFilter, search],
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
  const { income: totalIncome, expense: totalExpense } = sumByType(flowTxs)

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

      {/* Person summary */}
      <div className="px-6 py-5 border-b border-border bg-card flex-shrink-0">
        <div className="flex items-center gap-3 mb-4">
          <PersonAvatar person={person} size="md" />
          <div>
            <div className="text-base font-semibold text-foreground">{person.name}</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {role === 'family_member' ? 'Aile Üyesi' : 'Alıcı'}
            </div>
          </div>
        </div>

        <div className="flex gap-6 pt-4 border-t border-border">
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">Gelir</div>
            <div className="text-sm font-medium tabular-nums text-green-600">+{formatCurrency(totalIncome)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">Gider</div>
            <div className="text-sm font-medium tabular-nums text-destructive">−{formatCurrency(totalExpense)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">İşlem</div>
            <div className="text-sm font-medium tabular-nums text-foreground">{flowTxs.length}</div>
          </div>
        </div>
      </div>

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
      </div>

      {/* Transaction list */}
      {/* Standart işlem tablosu (İşlemler sayfasıyla aynı: çerçeve + Ekstre/Liste) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          transactions={filteredTxs}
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
    </>
  )
}
