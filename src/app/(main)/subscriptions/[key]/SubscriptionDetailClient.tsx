'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { useTransactionStore, useInvestmentStore, useRecurringStore } from '@/store'
import { TransactionList } from '@/components/transactions/TransactionList'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { SubscriptionLogo } from '@/components/subscriptions/SubscriptionLogo'
import { nextRenewals, untilLabel } from '@/lib/utils/subscription-renewals'
import { findSubscriptionGroup } from '@/lib/utils/subscriptions'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { toMajor, toMinor } from '@/lib/utils/money'
import { OverviewFrame, OverviewBig, OverviewFacts, OverviewChart, Fact, monthlySeries } from '@/components/overview/FlowOverview'

interface Props { groupKey: string }

/** Back header — shared by both the resolved and "not found" states. */
function BackHeader({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30 flex-shrink-0">
      <button
        onClick={onBack}
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
        </svg>
        Abonelikler
      </button>
    </div>
  )
}

export default function SubscriptionDetailClient({ groupKey }: Props) {
  const router       = useRouter()
  const transactions = useTransactionStore(s => s.transactions)
  const txsReady     = useTransactionStore(s => s.ready)
  // Kurlar gelince ₺ toplamlar yeniden hesaplansın: toBaseTry modül düzeyindeki
  // kurları okur, bu yüzden prices memo BAĞIMLILIĞI olmalı — yalnız abone olmak
  // render tetikler ama memo eski kurla hesaplanmış grubu döndürürdü.
  const prices = useInvestmentStore(s => s.prices)

  const group = useMemo(
    () => findSubscriptionGroup(transactions, groupKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, groupKey, prices],
  )

  // Özet: tarih aralığı, ödeme başına ortalama ve son 12 ayın ödemeleri (₺)
  const stats = useMemo(() => {
    const txs = group?.txs ?? []
    const ds = txs.map(t => t.date.slice(0, 10)).sort()
    return {
      span: ds.length ? { first: ds[0], last: ds.at(-1)! } : null,
      avg: group && group.count > 0 ? toMajor(Math.round(toMinor(group.totalTry) / group.count)) : 0,
      months: monthlySeries(txs),
    }
  }, [group])

  const recurring = useRecurringStore(s => s.recurring)
  const next = useMemo(
    () => (group ? nextRenewals([group], recurring, today()).get(group.key) : undefined),
    [group, recurring],
  )

  // Toplu düzenleme seçimi (koşullu return'lardan ÖNCE — hook kuralları)
  const sel = useTxSelection(groupKey)

  // Wait for the store before deciding a subscription can't be found.
  if (!txsReady) return null

  // Stale link / no matching subscription — friendly empty state, no crash.
  if (!group) {
    return (
      <div className="flex flex-col h-full">
        <BackHeader onBack={() => router.push('/subscriptions')} />
        <div className="flex-1 flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
          <div className="text-base font-semibold text-foreground">Bu abonelik bulunamadı</div>
          <div className="text-sm text-muted-foreground max-w-sm">
            Aradığın abonelik artık mevcut değil — muhtemelen işlemler değişti.
          </div>
          <button
            onClick={() => router.push('/subscriptions')}
            className="mt-2 inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
          >
            Aboneliklere dön
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* Back header */}
      <BackHeader onBack={() => router.push('/subscriptions')} />

      {/* Özet: kategori/etiket detaylarıyla aynı düzen (OverviewFrame) */}
      <OverviewFrame
        testId="subscription-stats"
        span={stats.span}
        chartLabel="Aylık ödeme"
        chartAria="Son 12 ay abonelik ödemeleri grafiği"
        chart={<OverviewChart data={stats.months} />}
        heading={
          <div className="flex items-center gap-2 min-w-0">
            <SubscriptionLogo brand={group.brand} name={group.name} txs={group.txs} size={24} />
            <h1 className="text-base font-semibold text-foreground truncate">{group.name}</h1>
            <span className="text-xs font-medium text-muted-foreground flex-shrink-0">Abonelik</span>
          </div>
        }
      >
        <OverviewBig label="Toplam ödeme" value={formatCurrency(group.totalTry)} />
        <OverviewFacts>
          <Fact label="Son ödeme" value={formatCurrency(group.latestAmount, group.currency)} sub={formatDate(group.lastDate)} />
          <Fact label="Sıradaki yenileme" value={next ? formatDate(next.date) : '—'} sub={next ? untilLabel(next.date, today()) : 'beklenmiyor'} />
          <Fact label="Aylık tahmini" value={formatCurrency(group.monthlyEstimateTry)} sub="son ödemeye göre" />
          <Fact label="Yıllık tahmini" value={formatCurrency(toMajor(toMinor(group.monthlyEstimateTry) * 12))} sub="aylık × 12" />
          <Fact label="Ödeme sayısı" value={String(group.count)} sub={stats.span ? `ilk: ${formatDate(stats.span.first)}` : ''} />
          <Fact label="Ortalama ödeme" value={formatCurrency(stats.avg)} sub="ödeme başına" />
          <Fact
            label="Fiyat değişimi"
            value={group.priceChange ? `+%${group.priceChange.pct.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : '—'}
            sub={group.priceChange ? `${formatDate(group.priceChange.date)} zammı` : 'zam yok'}
            cls={group.priceChange ? 'text-orange-500' : undefined}
          />
        </OverviewFacts>
      </OverviewFrame>

      {/* Transaction list */}
      {/* Standart işlem tablosu (İşlemler sayfasıyla aynı: çerçeve + Ekstre/Liste) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          pageScroll
          transactions={group.txs}
          showAccount
          emptyTitle="İşlem yok"
          emptyDescription="Bu aboneliğe ait işlem bulunamadı."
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
