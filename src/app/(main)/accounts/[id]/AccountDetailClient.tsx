'use client'

import { useSettledRecurring } from '@/store/recurring-settled'
import { useCallback, useState, useMemo } from 'react'
import { notFound, useRouter } from 'next/navigation'
import { Header }             from '@/components/layout/Header'
import { PeriodTabs }         from '@/components/ui/PeriodTabs'
import { AccountAvatar }      from '@/components/accounts/AccountAvatar'
import { AccountInsights }    from '@/components/accounts/AccountInsights'
import { useAccountStore, useTransactionStore, useUIStore, usePeopleStore, useCategoryStore, useSettingsStore } from '@/store'
import { makeTxSearchMatcher } from '@/lib/utils/txSearch'
import { compareCategoriesByName } from '@/lib/utils/categories'
import { useShallow }         from 'zustand/react/shallow'
import { formatCurrency }     from '@/lib/utils/currency'
import { calcAvailableCredit, calcPendingInstallments, calcPeriodFlow, listTypeOf } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { expandByCategory, txHasCategory } from '@/lib/utils/categorySplits'
import { useCountUp }         from '@/lib/hooks/useCountUp'
import { useIsMobile }        from '@/lib/hooks/useIsMobile'
import { getPeriodRangeAt, formatPeriodLabel, periodOffsetFor, today } from '@/lib/utils/date'
import { useTxFocusStore } from '@/lib/tx-focus'
import { projectPlannedTransactions } from '@/lib/utils/planned'
import { isFutureDate } from '@/components/transactions/views/shared'
import { Badge }              from '@/components/ui/Badge'
import { Button }             from '@/components/ui/button'
import { SelectField }        from '@/components/ui/Select'
import { AccountFormModal }   from '@/components/accounts/AccountFormModal'
import { CardDueCard, CardStatementButton } from '@/components/accounts/CardStatementPanel'
import { DepositPanel } from '@/components/accounts/DepositPanel'
import { AccountDocumentsButton } from '@/components/accounts/AccountDocuments'
import { TX_SORT_OPTIONS, type TxSortOption } from '@/components/transactions/TransactionList'
import { ListStyleToggle, TableView } from '@/components/transactions/views/TableView'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useWorkspaceSwitchFallback } from '@/lib/hooks/useWorkspaceSwitchFallback'
import type { Account, PeriodType, PersonRole, Transaction } from '@/types'

const TYPE_LABELS: Record<string, string> = {
  cash: 'Nakit', checking: 'Vadesiz', savings: 'Vadeli',
  credit_card: 'Kredi Kartı', investment: 'Yatırım', loan: 'Kredi',
}

type PersonFilter = { id: string; name: string } | null

export default function AccountDetailClient({ id }: { id: string }) {
  const accounts      = useAccountStore(s => s.accounts)
  const accountsReady = useAccountStore(s => s.ready)
  const txsReady      = useTransactionStore(s => s.ready)
  const account       = accounts.find(a => a.id === id)
  const openModal     = useUIStore(s => s.openModal)
  const people        = usePeopleStore(s => s.people)
  const categories    = useCategoryStore(s => s.categories)
  // Kalıcı tercih (settings.store) — İşlemler sayfasıyla ortak, yenilemede korunur
  const showFuture    = useSettingsStore(s => s.showFutureTxs)
  const setShowFuture = useSettingsStore(s => s.setShowFutureTxs)

  const accountTxs = useTransactionStore(useShallow(s =>
    s.transactions.filter(t => t.accountId === id || t.toAccountId === id)
  ))

  const router = useRouter()

  const [editingAccount, setEditingAccount] = useState<Account | undefined>()
  const [familyFilter, setFamilyFilter]     = useState<PersonFilter>(null)
  const [recipientFilter, setRecipientFilter] = useState<PersonFilter>(null)
  const [search, setSearch]                 = useState('')
  const [typeFilter, setTypeFilter]         = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [sortOption, setSortOption]         = useState<TxSortOption>('date-desc')
  const [periodOffset, setPeriodOffset]     = useState(0)
  /* Dönem bu sayfaya ÖZEL ve her açılışta "Tüm Zamanlar": bir hesaba girince
     önce hesabın tamamı görünsün, "bu ay hareket yok" diye boş açılmasın
     (Hesaplar listesiyle aynı kural). Sayfaya özel olduğu için buradaki seçim
     İşlemler/Raporlar'ın global dönemini değiştirmez. */
  const [periodType, setPeriodType]         = useState<PeriodType>('all')

  const recurring = useSettledRecurring().recurring

  // Dönem türü değişince gezinti sıfırlanır (Aylık'ta Ağustos'a gidip Yıllık'a
  // geçmek 2027'de bırakmasın). Render sırasında ayarlanır — effect'te
  // sıfırlamak bir kare boyunca eski ofsetle yanlış dönemi çiziyordu.
  const [offsetFor, setOffsetFor] = useState(periodType)
  if (offsetFor !== periodType) {
    setOffsetFor(periodType)
    setPeriodOffset(0)
  }

  const { from, to } = useMemo(
    () => getPeriodRangeAt(periodType, periodOffset),
    [periodType, periodOffset],
  )

  // Bir satıra gidiliyorsa (bkz. lib/tx-focus) o satırın dönemini aç; kaydırma
  // ve vurgu listede yapılır.
  const focusTxId = useTxFocusStore(s => (s.accountId === id ? s.txId : null))
  const focusDate = useMemo(
    () => (focusTxId ? accountTxs.find(t => t.id === focusTxId)?.date.slice(0, 10) ?? null : null),
    [focusTxId, accountTxs],
  )
  // Render sırasında ayarlanır (yukarıdaki ofset sıfırlamasıyla aynı kalıp)
  const [focusSeen, setFocusSeen] = useState<string | null>(null)
  if (focusDate && focusDate !== focusSeen) {
    setFocusSeen(focusDate)
    if (focusDate < from || focusDate > to) setPeriodOffset(periodOffsetFor(periodType, focusDate))
  }

  // Planlanan gelecek işlemler — bu hesaba dokunan şablonlardan (bkz. planned.ts)
  const projectedTxs = useMemo(() => {
    if (!showFuture) return [] as Transaction[]
    return projectPlannedTransactions({
      recurring,
      periodType,
      periodEnd:   to,
      todayStr:    today(),
      existingIds: new Set(accountTxs.map(t => t.id)),
      accountId:   id,
    })
  }, [showFuture, recurring, id, periodType, to, accountTxs])

  const projectedIds = useMemo(() => new Set(projectedTxs.map(t => t.id)), [projectedTxs])

  // Tüm alanlarda arama — kişi/kategori/hesap adları dahil (bkz. txSearch.ts)
  const searchMatcher = useMemo(
    () => makeTxSearchMatcher(search, { people, categories, accounts }),
    [search, people, categories, accounts],
  )

  // Arama + filtreler (dönem hariç): hem liste hem üstteki Gelir/Gider aynı kuralı kullanır
  const matchesFilters = useCallback((t: Transaction) => {
    if (familyFilter    && t.familyMemberId !== familyFilter.id)    return false
    if (recipientFilter && t.recipientId    !== recipientFilter.id) return false
    if (typeFilter && listTypeOf(t) !== typeFilter) return false
    // Bölünmüş işlem ikincil payının kategorisinde de listelenir
    if (categoryFilter && !txHasCategory(t, categoryFilter)) return false
    return !search || searchMatcher(t)
  }, [familyFilter, recipientFilter, typeFilter, categoryFilter, search, searchMatcher])

  // Transactions filtered by period + person + search + type + category (planlananlar dahil)
  const filteredTxs = useMemo(
    () => [...accountTxs, ...projectedTxs].filter(t => {
      // "Gelecek işlemler" kapalıyken SADECE planlananları elemek yetmez:
      // deftere kaydedilmiş gelecek tarihli işlemler (ileri tarihli fatura,
      // gelecek taksit) de gizlenmeli — kullanıcı kutuyu kaldırdığında listede
      // hiçbir gelecek satır kalmasın.
      if (!showFuture && isFutureDate(t.date)) return false
      if (from && t.date < from) return false
      if (to   && t.date > to)   return false
      return matchesFilters(t)
    }),
    [accountTxs, projectedTxs, showFuture, from, to, matchesFilters],
  )

  // Toplu düzenleme seçimi — filtre/dönem değişince temizlenir
  const sel = useTxSelection(`${from}|${to}|${search}|${typeFilter}|${categoryFilter}|${familyFilter?.id ?? ''}|${recipientFilter?.id ?? ''}|${showFuture}`)

  // Filtre alanı seçenekleri
  const categoryOptions = useMemo(() => [
    { value: '', label: 'Tüm Kategoriler' },
    ...[...categories].sort(compareCategoriesByName).map(c => ({ value: c.id, label: c.name })),
  ], [categories])

  const familyOptions = useMemo(() => [
    { value: '', label: 'Tüm Aile Üyeleri' },
    ...people.filter(p => p.role === 'family_member' && !p.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map(p => ({ value: p.id, label: p.name })),
  ], [people])

  const recipientOptions = useMemo(() => [
    { value: '', label: 'Tüm Alıcılar' },
    ...people.filter(p => p.role === 'recipient' && !p.isArchived)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map(p => ({ value: p.id, label: p.name })),
  ], [people])

  function selectPerson(setter: (f: PersonFilter) => void, pid: string) {
    const person = people.find(p => p.id === pid)
    setter(person ? { id: person.id, name: person.name } : null)
  }

  function handlePersonClick(role: PersonRole, pid: string) {
    const person = people.find(p => p.id === pid)
    if (!person) return
    if (role === 'family_member') {
      setFamilyFilter(f => f?.id === pid ? null : { id: pid, name: person.name })
    } else {
      setRecipientFilter(f => f?.id === pid ? null : { id: pid, name: person.name })
    }
  }

  // collapseInstallments: dönem Gelir/Gider Raporlar ile aynı "satın alma ayına
  // toplu yaz" kuralıyla sayılır. calcAvailableCredit (aşağıda) HAM accountTxs
  // okumaya devam eder — kredi limiti taksitlerin gerçek posting tarihine göre
  // bloke olur.
  const reportAccountTxs = useMemo(() => collapseInstallments(accountTxs), [accountTxs])

  // Gelir/Gider arama ve filtrelere uyar (kullanıcı talebi, 22 Ara 2026); kategori
  // filtresinde bölünmüş işlemin yalnız o kategorideki payı sayılır (İşlemler'le aynı).
  const flowTxs = useMemo(() => {
    const rows = reportAccountTxs.filter(matchesFilters)
    return categoryFilter ? expandByCategory(rows).filter(t => t.categoryId === categoryFilter) : rows
  }, [reportAccountTxs, matchesFilters, categoryFilter])

  // These must be called unconditionally before any early return (Rules of Hooks)
  const { income: periodIncome, expense: periodExpense } =
    account ? calcPeriodFlow(flowTxs, from, to) : { income: 0, expense: 0 }
  const available   = account?.type === 'credit_card' ? calcAvailableCredit(account, accountTxs) : null
  /* Kartın başlığı TOPLAM borcu gösterir: bakiye + vadesi gelmemiş taksitler
     (kullanıcı talebi, 15 Ara 2026 — kenar çubuğu zaten böyle, bkz.
     useSidebarData'daki navAccounts). Bakiye yalnız tarihi gelmiş taksitleri
     içerdiği için tek başına kartın gerçek yükünü göstermiyordu (3.600 yerine
     18.150). Vadesi gelen borç küçük satırda ayrıca yazılır. Yalnız GÖRÜNTÜ:
     net varlık, dönem akışı ve kullanılabilir limit ham bakiyeyle hesaplanır. */
  const pendingInstall = account?.type === 'credit_card' ? calcPendingInstallments(account, accountTxs) : 0
  const totalBalance   = account ? account.balance - pendingInstall : 0
  const animBalance = useCountUp(Math.abs(totalBalance))
  const animPosted  = useCountUp(account ? Math.abs(account.balance) : 0)
  const animPending = useCountUp(pendingInstall)
  const animAvail   = useCountUp(available ?? 0)
  const animLimit   = useCountUp(account?.creditLimit ?? 0)
  const animIncome  = useCountUp(periodIncome)
  const animExpense = useCountUp(periodExpense)
  const isMobile    = useIsMobile()

  // Alan değişince bu hesap yeni alanda yoksa: aynı adlı hesaba, yoksa (tercihen
  // aynı türdeki) ilk aktif hesaba, o da yoksa Hesaplar'a geç — 404 yerine.
  const redirecting = useWorkspaceSwitchFallback(account, accountsReady, {
    candidates: accounts.filter(a => !a.isArchived),
    listHref:   '/accounts',
    hrefFor:    a => `/accounts/${a.id}`,
    prefer:     (c, prev) => c.type === prev.type,
    pickFirst:  true,
  })

  if (!accountsReady || !txsReady || redirecting) return null
  if (!account) return notFound()

  const usedPct = account.creditLimit && available !== null
    ? ((account.creditLimit - available) / account.creditLimit) * 100
    : 0

  // Hesap eylemleri: masaüstünde özetin sağ üstünde, telefonda kartın altında
  const actions = (
    <>
      {/* Ekstre sayfanın gövdesinde değil, bu düğmenin açtığı pencerede */}
      {account.type === 'credit_card' && <CardStatementButton account={account} />}
      {/* Ekstre / döküm asılları: uyuşmazlıkta resmi belgeye dönmek için */}
      <AccountDocumentsButton account={account} />
      <Button
        size="sm"
        variant="secondary"
        onClick={() => openModal('reconcile-balance', { id })}
      >
        Bakiyeyi Eşitle
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => setEditingAccount(account)}
      >
        Düzenle
      </Button>
    </>
  )

  return (
    <>
      <Header
        title={account.name}
        action={{ label: 'İşlem Ekle', onClick: () => openModal('add-transaction', { accountId: id }) }}
      />

      <PeriodTabs
        value={periodType}
        onChange={setPeriodType}
        nav={{
          offset:   periodOffset,
          label:    formatPeriodLabel(periodType, periodOffset),
          onChange: setPeriodOffset,
        }}
        rightSlot={
          <label className="flex items-center gap-2 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={showFuture}
              onChange={e => setShowFuture(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
            />
            <span className="text-xs font-medium text-muted-foreground">Gelecek işlemler</span>
          </label>
        }
      />

      {/* Account summary */}
      <div className="px-4 lg:px-8 py-4 lg:py-5 border-b border-border bg-card flex-shrink-0">
        {isMobile ? (
          <>
            {/* Telefon: hesabın renginde kart (Ara 2026 mobil yeniden tasarım, yön B) */}
            <div
              data-testid="account-card-mobile"
              className="rounded-3xl p-5 mb-3 text-white flex flex-col gap-4"
              style={{ background: `linear-gradient(135deg, ${account.color}, ${account.color}cc)` }}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-base font-semibold truncate">{account.name}</span>
                <span className="text-sm opacity-85 shrink-0">{TYPE_LABELS[account.type]}</span>
              </div>
              <div>
                <div className="text-sm opacity-85">
                  {account.type === 'credit_card' && totalBalance < 0
                    ? (pendingInstall > 0 ? 'Toplam borç' : 'Borç')
                    : 'Bakiye'}
                </div>
                <div className="text-3xl font-bold tabular-nums truncate">
                  {totalBalance < 0 ? '−' : ''}{formatCurrency(animBalance, account.currency)}
                </div>
                {pendingInstall > 0 && (
                  <div className="text-xs opacity-85 tabular-nums mt-1">
                    Vadesi gelen {formatCurrency(animPosted, account.currency)}
                    {' · '}kalan taksit {formatCurrency(animPending, account.currency)}
                  </div>
                )}
              </div>
              {account.type === 'credit_card' && account.creditLimit && (
                <div>
                  <div className="h-1.5 bg-white/25 rounded-full overflow-hidden">
                    <div className="h-full rounded-full bg-white" style={{ width: `${Math.min(usedPct, 100)}%` }} />
                  </div>
                  <div className="flex justify-between text-xs opacity-90 mt-1.5 tabular-nums">
                    <span>Kullanılabilir {formatCurrency(animAvail, account.currency)}</span>
                    <span>Limit {formatCurrency(animLimit, account.currency)}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              {actions}
            </div>
          </>
        ) : (
          <>
          {/* Top row: avatar + type badge + edit */}
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <AccountAvatar account={account} size="lg" />
              <div className="flex flex-col gap-1.5">
                <div className="text-base font-semibold text-foreground">{account.name}</div>
                <Badge variant="default">{TYPE_LABELS[account.type]}</Badge>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {actions}
            </div>
          </div>

          {/* Balance — kartta taksitler dahil toplam borç */}
          <div className="mb-4">
            {account.type === 'credit_card' && pendingInstall > 0 && (
              <div className="text-xs font-medium text-muted-foreground mb-0.5">
                {totalBalance < 0 ? 'Toplam borç' : 'Bakiye'}
              </div>
            )}
            <div className={`text-3xl tabular-nums text-foreground ${totalBalance < 0 ? 'font-bold' : 'font-normal'}`}>
              {totalBalance < 0 ? '−' : ''}{formatCurrency(animBalance, account.currency)}
            </div>
            {pendingInstall > 0 && (
              <div className="text-xs font-medium text-muted-foreground tabular-nums mt-1">
                Vadesi gelen {formatCurrency(animPosted, account.currency)}
                {' · '}kalan taksit {formatCurrency(animPending, account.currency)}
              </div>
            )}
          </div>

          {/* Credit card utilisation bar */}
          {account.type === 'credit_card' && account.creditLimit && (
            <div className="mb-4">
              <div className="flex justify-between text-xs text-muted-foreground mb-1.5">
                <span>Kullanılabilir: {formatCurrency(animAvail, account.currency)}</span>
                <span>Limit: {formatCurrency(animLimit, account.currency)}</span>
              </div>
              <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${usedPct > 80 ? 'bg-destructive' : usedPct > 60 ? 'bg-orange-500' : 'bg-green-600'}`}
                  style={{ width: `${Math.min(usedPct, 100)}%` }}
                />
              </div>
            </div>
          )}
          </>
        )}

        {/* Period stats — calcPeriodFlow ₺-normalize (baseAmount, S2/S3) bir
            değer döndürür, hesabın kendi para biriminde DEĞİL. Eskiden
            account.currency ile basılıyordu: USD hesabında 1.000 $ gelir
            "+34.500 $" görünüyordu (kurun katı kadar şişme). Sembol ₺ olmalı;
            hesap TRY dışıysa etiket bunu açıkça söyler. */}
        <div className="flex gap-6 pt-4 border-t border-border" data-testid="account-period-stats">
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">
              Gelir{account.currency !== 'TRY' && ' (₺)'}
            </div>
            <div className="text-sm font-medium tabular-nums text-green-600">+{formatCurrency(animIncome)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">
              Gider{account.currency !== 'TRY' && ' (₺)'}
            </div>
            <div className="text-sm font-medium tabular-nums text-destructive">−{formatCurrency(animExpense)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-0.5">İşlem</div>
            <div className="text-sm font-medium tabular-nums text-foreground">{filteredTxs.length}</div>
          </div>
        </div>
      </div>

      {account.type === 'savings' && <DepositPanel account={account} />}
      {account.type === 'credit_card' && <CardDueCard account={account} />}

      {/* Search + filters */}
      <div className="flex items-center flex-wrap gap-2 px-6 py-3 border-b border-border flex-shrink-0">
        <input
          type="text"
          placeholder="Ara: açıklama, alıcı, aile üyesi, kategori, not, etiket..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-48 text-sm bg-background px-4 py-2 rounded-xl border border-transparent focus:border-border outline-none placeholder:text-muted-foreground/60 text-foreground"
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
        <SelectField
          value={categoryFilter}
          onChange={e => setCategoryFilter(e.target.value)}
          options={categoryOptions}
          className="w-fit bg-card text-xs"
        />
        <SelectField
          value={familyFilter?.id ?? ''}
          onChange={e => selectPerson(setFamilyFilter, e.target.value)}
          options={familyOptions}
          className="w-fit bg-card text-xs"
        />
        <SelectField
          value={recipientFilter?.id ?? ''}
          onChange={e => selectPerson(setRecipientFilter, e.target.value)}
          options={recipientOptions}
          className="w-fit bg-card text-xs"
        />
        <SelectField
          value={sortOption}
          onChange={e => setSortOption(e.target.value as TxSortOption)}
          options={TX_SORT_OPTIONS}
          className="w-fit bg-card text-xs"
        />
        <ListStyleToggle className="ml-auto" />
      </div>

      {/* Active person filter chips */}
      {(familyFilter || recipientFilter) && (
        <div className="flex gap-2 px-6 py-2 bg-card border-b border-border flex-wrap flex-shrink-0">
          {familyFilter && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded" style={{ background: 'rgba(125,211,252,0.12)', color: '#7DD3FC' }}>
              Aile: {familyFilter.name}
              <button onClick={() => setFamilyFilter(null)} className="ml-0.5 hover:opacity-70 font-bold leading-none">✕</button>
            </span>
          )}
          {recipientFilter && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded" style={{ background: 'rgba(167,139,250,0.12)', color: '#A78BFA' }}>
              Alıcı: {recipientFilter.name}
              <button onClick={() => setRecipientFilter(null)} className="ml-0.5 hover:opacity-70 font-bold leading-none">✕</button>
            </span>
          )}
        </div>
      )}

      {/* İşlem tablosu: gerçekleşen + gelecek (planlanan) işlemler. Yükseklik
          viewport'a göre: 220px liste öncesi sabit krom (başlık + dönem + hesap
          özeti + filtreler); sayfa kolonu `min-h-screen` olduğu için h-full çöker.
          ≥ 1760 px ekranda sağda içgörü sütunu (Nereye gitti?, Haftalık harcama,
          Taksitler); daha dar ekranda tablonun altına iner. Eşik: tablo ~1010 px
          ister (TransactionList TABLE_MIN_W + seçim sütunu) + 360 px sütun + kenar
          çubuğu; daha dar ekranda yan yana koymak Miktar/Bakiye sütunlarını kesiyordu.
          Liste de widget'lar gibi kart çerçevesinde (TableView → framed); ikisi
          arasında 16 px boşluk, üstleri hizalı. */}
      <div className="flex-1 overflow-auto grid grid-cols-1 items-start gap-4 px-4 pt-4 pb-28 lg:px-6 lg:pb-6 min-[1760px]:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0">
        <TableView
          heightClass="h-[calc(100vh-220px)]"
          transactions={filteredTxs}
          account={account}
          projectedIds={projectedIds}
          plannedTxs={projectedTxs}
          sort={sortOption}
          emptyTitle="Bu dönemde işlem yok"
          emptyDescription="Farklı bir dönem seç veya İşlem Ekle ile kayıt oluştur."
          onPersonClick={handlePersonClick}
          selectable
          selectedIds={sel.selectedIds}
          onToggleSelect={sel.toggle}
          onSelectMany={sel.selectMany}
        />
      </div>
      <AccountInsights account={account} accountTxs={accountTxs} from={from} to={to} />
      </div>

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />

      {editingAccount && (
        <AccountFormModal
          key={editingAccount.id}
          open
          account={editingAccount}
          onClose={() => setEditingAccount(undefined)}
          onDeleted={() => router.push('/accounts')}
        />
      )}
    </>
  )
}
