'use client'

import { useMemo, useState } from 'react'
import { isValid, parseISO } from 'date-fns'
import { Header } from '@/components/layout/Header'
import { TransactionList } from '@/components/transactions/TransactionList'
import { useTransactionStore, useUIStore } from '@/store'
import type { Transaction } from '@/types'

/* ── Son Eklenenler ─────────────────────────────────────────────────────────
   "Az önce ne girdim?" sorusunun cevabı: işlemler İŞLEM TARİHİNE göre değil,
   uygulamaya EKLENDİĞİ ana (createdAt) göre seçilir — seçilen zaman
   penceresinde eklenenler, en son eklenen önce, sayfa sayfa. Liste her yerde
   olduğu gibi TransactionList ile, varsayılanlarıyla (tablo, çerçeve,
   kullanıcının liste stili) gösterilir; satırlar orada işlem tarihine göre
   gruplanır (telefondaki "Son İşlemler" ile aynı). Sistem satırları
   (mutabakat hayaletleri) kullanıcı eklemesi olmadığı için gösterilmez. */

type Window = '24h' | '7d' | '30d' | 'all'

const WINDOWS: { value: Window; label: string; ms: number | null }[] = [
  { value: '24h', label: 'Son 24 saat', ms: 24 * 3600_000 },
  { value: '7d',  label: 'Son 7 gün',   ms: 7 * 24 * 3600_000 },
  { value: '30d', label: 'Son 30 gün',  ms: 30 * 24 * 3600_000 },
  { value: 'all', label: 'Tümü',        ms: null },
]

const PAGE = 100

function parseStamp(iso: string | undefined): Date | null {
  if (!iso) return null
  const d = parseISO(iso)
  return isValid(d) ? d : null
}

export default function RecentTransactionsPage() {
  const transactions = useTransactionStore(s => s.transactions)
  const ready        = useTransactionStore(s => s.ready)
  const openModal    = useUIStore(s => s.openModal)

  const [win, setWin]     = useState<Window>('7d')
  const [limit, setLimit] = useState(PAGE)
  // "Şimdi" sayfa açılışında sabitlenir; pencere filtresi render başına kaymasın.
  const [now] = useState(() => new Date())

  // Pencerede eklenenler, en son eklenen önce
  const sorted = useMemo(() => {
    const ms = WINDOWS.find(w => w.value === win)?.ms ?? null
    const since = ms === null ? null : now.getTime() - ms
    return transactions
      .filter(t => !t.systemKind && !t.deleted_at)
      .map(t => ({ tx: t, at: parseStamp(t.createdAt) }))
      .filter((r): r is { tx: Transaction; at: Date } => r.at !== null)
      .filter(r => since === null || r.at.getTime() >= since)
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .map(r => r.tx)
  }, [transactions, win, now])

  const shown = useMemo(() => sorted.slice(0, limit), [sorted, limit])

  return (
    <div className="flex flex-col h-full">
      <Header title="Son Eklenenler" action={{ label: 'Ekle', onClick: () => openModal('add-transaction') }} />

      {/* Zaman penceresi */}
      <div className="flex flex-wrap items-center gap-2 px-4 lg:px-6 py-3 border-b border-border flex-shrink-0">
        {WINDOWS.map(w => (
          <button
            key={w.value}
            type="button"
            onClick={() => { setWin(w.value); setLimit(PAGE) }}
            aria-pressed={win === w.value}
            className={`text-xs font-medium px-3 py-1.5 rounded-lg transition-colors ${
              win === w.value
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            }`}
          >
            {w.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {shown.length < sorted.length ? `${shown.length} / ${sorted.length} işlem` : `${sorted.length} işlem`}
        </span>
        {sorted.length > limit && (
          <button
            type="button"
            onClick={() => setLimit(l => l + PAGE)}
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-border hover:bg-accent transition-colors"
          >
            Daha fazla göster ({sorted.length - limit} kaldı)
          </button>
        )}
      </div>

      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          heightClass="h-[calc(100dvh-160px)]"
          pageScroll
          transactions={shown}
          showAccount
          emptyTitle={!ready ? 'Yükleniyor…' : 'Bu aralıkta eklenen işlem yok'}
          emptyDescription="Eklediğin işlemler burada eklenme zamanına göre seçilir."
        />
      </div>
    </div>
  )
}
