'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTransactionStore } from '@/store'
import { TransactionList } from '@/components/transactions/TransactionList'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { SelectField } from '@/components/ui/Select'
import { formatCurrency } from '@/lib/utils/currency'
import { tagKey, tagColor, normalizeTag } from '@/lib/utils/tags'
import { sumByType, isFlowTx } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { formatDate, today } from '@/lib/utils/date'
import { baseAmount } from '@/lib/utils/fx'
import { toMajor, toMinor, subMoney } from '@/lib/utils/money'
import { format, parseISO, subMonths } from 'date-fns'
import { cn } from '@/lib/utils'

interface Props { tag: string }

export default function TagDetailClient({ tag }: Props) {
  const router       = useRouter()
  const transactions = useTransactionStore(s => s.transactions)
  const txsReady     = useTransactionStore(s => s.ready)
  const renameTag    = useTransactionStore(s => s.renameTag)

  const [search,     setSearch]     = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [editing,    setEditing]    = useState(false)
  const [draft,      setDraft]      = useState('')
  // Toplu düzenleme seçimi — filtre değişince temizlenir
  const sel = useTxSelection(`${search}|${typeFilter}`)

  const key = tagKey(tag)

  // All transactions carrying this tag (case-insensitive).
  const tagTxs = useMemo(
    () => transactions.filter(t => t.tags?.some(x => tagKey(x) === key)),
    [transactions, key],
  )

  // Canonical display casing = most frequent among matching transactions;
  // falls back to the URL value when nothing matches (stale link).
  const displayTag = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of tagTxs) {
      for (const x of t.tags ?? []) {
        if (tagKey(x) === key) counts.set(x.trim(), (counts.get(x.trim()) ?? 0) + 1)
      }
    }
    let best = tag.trim(), bestN = -1
    for (const [casing, n] of counts) if (n > bestN) { bestN = n; best = casing }
    return best
  }, [tagTxs, key, tag])

  const filteredTxs = useMemo(
    () => tagTxs.filter(t => {
      if (typeFilter && t.type !== typeFilter) return false
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    }),
    [tagTxs, typeFilter, search],
  )

  // Başlıktaki Gelir/Gider + İşlem sayısı AYNI akış kuralıyla (isFlowTx) hesaplanır:
  // onay bekleyen/gelecek, mutabakat ghost'u ve yatırım anaparası hariç — böylece
  // etiket LİSTESİ (aggregateTags, mutabakatı zaten dışlar) ile detay sayfası aynı
  // gelir/gideri verir, ve sayaç toplamla aynı kümeden gelir. ₺ (baz PB) TRY-normalize.
  // collapseInstallments: taksitli alışverişler Raporlar ile aynı "satın alma
  // ayına toplu yaz" kuralıyla sayılır — LİSTE (`tagTxs`/`filteredTxs`, ham)
  // buna dahil değil, kullanıcı gerçek defter satırlarını görmeye devam eder.
  const flowTagTxs = useMemo(
    () => collapseInstallments(transactions)
      .filter(t => t.tags?.some(x => tagKey(x) === key) && isFlowTx(t)),
    [transactions, key],
  )
  const { income: totalIncome, expense: totalExpense } = sumByType(flowTagTxs)
  const net = subMoney(totalIncome, totalExpense)
  const counts = useMemo(() => ({
    income:   flowTagTxs.filter(t => t.type === 'income').length,
    expense:  flowTagTxs.filter(t => t.type === 'expense').length,
  }), [flowTagTxs])
  // İlk ve son kullanım
  const span = useMemo(() => {
    if (flowTagTxs.length === 0) return null
    const ds = flowTagTxs.map(t => t.date.slice(0, 10)).sort()
    return { first: ds[0], last: ds.at(-1)! }
  }, [flowTagTxs])
  // En büyük harcama (cümlede adıyla anılır)
  const biggest = useMemo(() => {
    let best: { desc: string; minor: number } | null = null
    for (const t of flowTagTxs) {
      if (t.type !== 'expense') continue
      const m = Math.abs(toMinor(baseAmount(t)))
      if (!best || m > best.minor) best = { desc: t.description, minor: m }
    }
    return best
  }, [flowTagTxs])
  const avgExpense = counts.expense > 0 ? toMajor(Math.round(toMinor(totalExpense) / counts.expense)) : 0
  // Son 12 ayın gideri (bu ay dahil), ₺ — kuruş üzerinden
  const months = useMemo(() => {
    const now = today()
    const keys = Array.from({ length: 12 }, (_, i) => format(subMonths(parseISO(`${now.slice(0, 7)}-01`), 11 - i), 'yyyy-MM'))
    const minor = new Map(keys.map(k => [k, 0]))
    for (const t of flowTagTxs) {
      if (t.type !== 'expense') continue
      const k = t.date.slice(0, 7)
      if (minor.has(k)) minor.set(k, minor.get(k)! + toMinor(baseAmount(t)))
    }
    return keys.map(k => ({ month: k, expense: Math.max(0, toMajor(minor.get(k)!)) }))
  }, [flowTagTxs])
  const maxMonth = Math.max(0, ...months.map(m => m.expense))
  // Büyük rakam: etiketin asıl sorusu "buna ne kadar harcadım?". Yalnız gelir
  // taşıyan etikette (ör. "Prim") büyük rakam gelir olur.
  const incomeOnly = totalExpense === 0 && totalIncome > 0

  const color = tagColor(key)

  function startEdit() {
    setDraft(displayTag)
    setEditing(true)
  }
  async function commitEdit() {
    const next = normalizeTag(draft)
    setEditing(false)
    if (!next || next === displayTag) return
    await renameTag(displayTag, next)
    // Etiket taşındı — key değişmişse bu URL boş kalır; yeni etikete yönlendir.
    if (tagKey(next) !== key) router.replace(`/tags/${encodeURIComponent(next)}`)
  }

  // Wait for the store before deciding a tag has no transactions.
  if (!txsReady) return null

  return (
    <div className="flex flex-col h-full">
      {/* Back header */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30 flex-shrink-0">
        <button
          onClick={() => router.push('/tags')}
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
          Etiketler
        </button>
      </div>

      {/* ── Etiket özeti: tek büyük rakam + aylık gider ─────────────── */}
      <div className="grid gap-6 px-6 pt-5 pb-6 border-b border-border flex-shrink-0 lg:grid-cols-2 lg:gap-10 lg:items-end">
        <div className="min-w-0" data-testid="tag-stats">
          {editing ? (
            <div className="flex items-center gap-2 min-w-0">
              <input
                type="text"
                autoFocus
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitEdit()
                  else if (e.key === 'Escape') { e.preventDefault(); setEditing(false) }
                }}
                aria-label="Etiket adı"
                className="flex-1 min-w-0 text-sm font-medium bg-background px-3 py-1.5 rounded-lg border border-border outline-none focus:border-primary text-foreground"
              />
              <button type="button" onClick={commitEdit}
                className="text-sm font-medium px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:opacity-90 transition-opacity flex-shrink-0">
                Kaydet
              </button>
              <button type="button" onClick={() => setEditing(false)}
                className="text-sm font-medium px-3 py-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors flex-shrink-0">
                İptal
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <span className="size-2.5 rounded-full flex-shrink-0" style={{ background: color }} aria-hidden />
              <h1 className="text-base font-semibold text-foreground truncate">#{displayTag}</h1>
              <button
                type="button"
                onClick={startEdit}
                aria-label="Etiketi düzenle"
                title="Etiketi düzenle"
                className="flex-shrink-0 size-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              >
                <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={14} height={14}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125" />
                </svg>
              </button>
            </div>
          )}

          {span && !editing && (
            <div className="mt-1 text-xs text-muted-foreground tabular-nums">
              {formatDate(span.first, 'd MMM yyyy')} – {formatDate(span.last, 'd MMM yyyy')}
            </div>
          )}

          <div className="mt-4 text-xs font-medium text-muted-foreground">{incomeOnly ? 'Toplam gelir' : 'Toplam harcama'}</div>
          <div className="mt-1 text-4xl lg:text-5xl font-bold tabular-nums leading-none text-foreground">
            {formatCurrency(incomeOnly ? totalIncome : totalExpense)}
          </div>

          {/* Döküm: gelir, gider, net yan yana; altında sayı ve ortalamalar */}
          <dl className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 border-t border-border pt-4">
            <Fact label="Gelir" value={`+${formatCurrency(totalIncome)}`} sub={`${counts.income} işlem`}
              cls={totalIncome > 0 ? 'text-green-600' : undefined} />
            <Fact label="Gider" value={`−${formatCurrency(totalExpense)}`} sub={`${counts.expense} işlem`} />
            <Fact label="Net" value={`${net >= 0 ? '+' : '−'}${formatCurrency(Math.abs(net))}`} sub="gelir − gider"
              cls={net > 0 ? 'text-green-600' : undefined} />
            <Fact label="İşlem" value={String(flowTagTxs.length)} sub={`${counts.income} gelir · ${counts.expense} gider`} />
            <Fact label="Ortalama harcama" value={counts.expense > 0 ? formatCurrency(avgExpense) : '—'} sub="işlem başına" />
            <Fact label="En büyük harcama" value={biggest ? formatCurrency(toMajor(biggest.minor)) : '—'} sub={biggest?.desc ?? ''} />
          </dl>
        </div>

        <div className="min-w-0">
          <div className="mb-2 text-xs font-medium text-muted-foreground">Aylık gider</div>
          <div className="flex h-24 items-end gap-1.5" aria-label="Son 12 ay gider grafiği">
            {months.map((m, i) => (
              <div key={m.month} className="flex flex-1 h-full items-end"
                title={`${formatDate(`${m.month}-01`, 'MMMM yyyy')}: ${formatCurrency(m.expense)}`}>
                <div
                  className={cn('w-full rounded-t-[3px]', i === months.length - 1 ? 'bg-foreground/70' : 'bg-muted-foreground/25')}
                  style={{ height: `${maxMonth > 0 && m.expense > 0 ? Math.max(4, (m.expense / maxMonth) * 100) : 2}%` }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-1.5">
            {months.map(m => (
              <span key={m.month} className="flex-1 text-center text-xs text-muted-foreground/70 capitalize">
                {formatDate(`${m.month}-01`, 'MMM').slice(0, 1)}
              </span>
            ))}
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
      {/* Standart işlem tablosunun sıkı hali (detay sayfaları: dense) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          transactions={filteredTxs}
          showAccount
          emptyTitle="İşlem bulunamadı"
          emptyDescription={
            tagTxs.length === 0
              ? `"${displayTag}" etiketli işlem yok. Bu etiket artık kullanılmıyor olabilir.`
              : 'Filtreyle eşleşen işlem yok.'
          }
          selectable
          selectedIds={sel.selectedIds}
          onToggleSelect={sel.toggle}
          onSelectMany={sel.selectMany}
        />
      </div>

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />
    </div>
  )
}

function Fact({ label, value, sub, cls }: { label: string; value: string; sub: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 text-base font-semibold tabular-nums truncate', cls ?? 'text-foreground')}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground truncate">{sub}</dd>}
    </div>
  )
}
