'use client'

import { useMemo } from 'react'
import { useCategoryStore, usePeopleStore, useUIStore } from '@/store'
import { TxIcon } from '@/components/transactions/TransactionList'
import { areAmountsHidden, formatCurrency } from '@/lib/utils/currency'
import { formatDate, today } from '@/lib/utils/date'
import { isFlowTx } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { expandByCategory } from '@/lib/utils/categorySplits'
import { baseAmount } from '@/lib/utils/fx'
import { toMajor, toMinor } from '@/lib/utils/money'
import { useAccountPalette } from '@/lib/hooks/useAccountPalette'
import { AccountBalanceChart } from './AccountBalanceChart'
import type { Account, Transaction } from '@/types'
import { ReconcilePanel } from '@/components/accounts/ReconcileBadge'
import { useReconcileState } from '@/lib/hooks/useReconcileState'

/* ── Hesap detayının içgörü sütunu ──────────────────────────────────────────
   Hesabın bakiye grafiği (AccountBalanceChart), seçili dönemde para nereye
   gitti, harcama zamana nasıl yayıldı, hangi taksitler sürüyor. ≥ 1760 px ekranda işlem tablosunun sağında tek sütun;
   daha dar ekranda tablonun altında (lg ve üstü üç kart yan yana, telefonda
   alt alta). İlk sürümü bad7067'de eklenmiş, #90'da tasarım denemesi geri
   alınırken silinmişti; kullanıcının isteğiyle bugünkü koda uyarlanarak geri
   getirildi (Aralık 2026).

   Kurallar:
   • "Nereye gitti?" ve haftalık/aylık grafik, sayfanın üstündeki GİDER ile
     AYNI tabandan hesaplanır: collapseInstallments (taksitli alım, alındığı
     dönemde tek seferde — Raporlar'ın kuralı) + isFlowTx (onay bekleyen,
     gelecek tarihli, mutabakat, anapara hareketi hariç) + ₺ karşılığı
     (baseAmount). Böylece "Nereye gitti?" toplamı GİDER'le birebir tutar.
   • "En yüksek harcamalar" da aynı tabandan: taksitli alım tek kalem olarak
     (alımın toplamıyla) sıralanır, ₺ karşılığına göre büyükten küçüğe ilk 5.
   • "Taksitler" ise HAM satırları okur: hangi taksitin ödendiği, hangisinin
     sırada olduğu ancak tek tek taksit satırlarından görülür.
   • Toplamalar kuruş (toMinor) üzerinden yapılır.
   • Tutarlar formatCurrency ile basılır → "Tutarları gizle" açıkken maskelenir;
     grafiğin kısa etiketleri de areAmountsHidden ile gizlenir. */

/* Renkler hesabın banka logosundan gelir (useAccountPalette, kullanıcı talebi
   Ara 2026): palet[0] ana renk (aylık grafik, taksit halkası), kategoriler
   sırayla paletin renklerini alır. "Diğer" nötr gri kalır: bir kategori değil. */
const OTHER_COLOR = '#94a3b8'
const TOP_CATEGORIES = 4
const MAX_PLANS = 5
const TOP_EXPENSES = 5

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Grafik sütununun üstündeki kısa tutar: 4.200 → "4,2B", 850 → "850". */
function shortAmount(v: number): string {
  if (areAmountsHidden()) return '•••'
  return v >= 1000
    ? `${(v / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}B`
    : String(Math.round(v))
}

export function AccountInsights({
  account, accountTxs, from, to,
}: {
  account: Account
  /** Hesaba dokunan TÜM kayıtlar (taksit planları dönem dışına taşar). */
  accountTxs: Transaction[]
  from: string
  to: string
}) {
  const categories = useCategoryStore(s => s.categories)
  const openModal  = useUIStore(s => s.openModal)
  const recon      = useReconcileState(account.id)
  const todayStr = today()
  const palette  = useAccountPalette(account)
  const accent   = palette[0]

  // GİDER ile aynı taban (bkz. AccountDetailClient → calcPeriodFlow(reportAccountTxs))
  const spend = useMemo(
    () => collapseInstallments(accountTxs).filter(t => {
      const d = t.date.slice(0, 10)
      return t.type === 'expense' && isFlowTx(t)
        && (!from || d >= from) && (!to || d <= to)
    }),
    [accountTxs, from, to],
  )

  const cats = useMemo(() => {
    const byId = new Map(categories.map(c => [c.id, c]))
    const minorById = new Map<string, number>()
    for (const t of expandByCategory(spend)) {
      const key = t.categoryId ?? ''
      minorById.set(key, (minorById.get(key) ?? 0) + toMinor(baseAmount(t)))
    }
    const list = [...minorById.entries()].filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1])
    const top = list.slice(0, TOP_CATEGORIES).map(([id, m], i) => ({
      id, minor: m,
      name:  byId.get(id)?.name ?? 'Kategorisiz',
      color: palette[i % palette.length],
    }))
    const restMinor = list.slice(TOP_CATEGORIES).reduce((s, [, m]) => s + m, 0)
    return restMinor > 0
      ? [...top, { id: '_other', minor: restMinor, name: 'Diğer', color: OTHER_COLOR }]
      : top
  }, [spend, categories, palette])
  const catMinor = cats.reduce((s, c) => s + c.minor, 0)

  // En yüksek 5 harcama (GİDER ile aynı taban; taksitli alım tek kalem)
  const people = usePeopleStore(s => s.people)
  const topExpenses = useMemo(() => {
    const catById = new Map(categories.map(c => [c.id, c]))
    const personById = new Map(people.map(p => [p.id, p]))
    return spend
      .map(t => ({ tx: t, minor: Math.abs(toMinor(baseAmount(t))) }))
      .filter(x => x.minor > 0)
      .sort((a, b) => b.minor - a.minor || b.tx.date.localeCompare(a.tx.date))
      .slice(0, TOP_EXPENSES)
      .map(x => ({
        ...x,
        cat: x.tx.categoryId ? catById.get(x.tx.categoryId) : undefined,
        person: x.tx.recipientId ? personById.get(x.tx.recipientId) : undefined,
      }))
  }, [spend, categories, people])
  const topMax = topExpenses[0]?.minor ?? 1

  // ≤ 62 gün: haftalık sütun; daha uzun dönem: aylık (son 12 ay). Tüm Zamanlar
  // (from boş) için ilk harcamadan başlanır.
  const buckets = useMemo(() => {
    const start = from || spend.reduce((m, t) => (t.date.slice(0, 10) < m ? t.date.slice(0, 10) : m), todayStr)
    const end = to && to < todayStr ? to : todayStr
    const list: { label: string; title: string; minor: number }[] = []
    if (start > end) return { weekly: true, list }
    const days = Math.round((new Date(end + 'T12:00:00').getTime() - new Date(start + 'T12:00:00').getTime()) / 86_400_000) + 1
    const weekly = days <= 62
    if (weekly) {
      for (let s = start, i = 1; s <= end; s = addDays(s, 7), i++) {
        const e = addDays(s, 6) < end ? addDays(s, 6) : end
        let minor = 0
        for (const t of spend) {
          const d = t.date.slice(0, 10)
          if (d >= s && d <= e) minor += toMinor(baseAmount(t))
        }
        list.push({ label: `${i}. hf`, title: `${formatDate(s, 'd MMM')} – ${formatDate(e, 'd MMM')}`, minor })
      }
    } else {
      const byMonth = new Map<string, number>()
      for (const t of spend) {
        const k = t.date.slice(0, 7)
        byMonth.set(k, (byMonth.get(k) ?? 0) + toMinor(baseAmount(t)))
      }
      for (const [k, minor] of [...byMonth.entries()].sort().slice(-12)) {
        list.push({ label: formatDate(k + '-01', 'MMM'), title: formatDate(k + '-01', 'MMMM yyyy'), minor })
      }
    }
    return { weekly, list }
  }, [spend, from, to, todayStr])
  const maxBucket = Math.max(1, ...buckets.list.map(b => b.minor))

  // Ham taksit satırları: ödenen / sıradaki / kalan
  const plans = useMemo(() => {
    const groups = new Map<string, Transaction[]>()
    for (const t of accountTxs) {
      if (t.type !== 'expense' || t.accountId !== account.id || !t.installGroupId) continue
      const rows = groups.get(t.installGroupId)
      if (rows) rows.push(t); else groups.set(t.installGroupId, [t])
    }
    return [...groups.values()].map(rows => {
      rows.sort((a, b) => a.date.localeCompare(b.date))
      const future = rows.filter(r => r.date.slice(0, 10) > todayStr)
      return {
        first: rows[0],
        done:  rows.length - future.length,
        n:     rows[0].installTotal ?? rows.length,
        leftMinor: future.reduce((s, r) => s + Math.abs(toMinor(r.amount)), 0),
        next:  future[0] as Transaction | undefined,
      }
    }).filter(p => p.leftMinor > 0).sort((a, b) => b.leftMinor - a.leftMinor)
  }, [accountTxs, account.id, todayStr])
  const plansLeftMinor = plans.reduce((s, p) => s + p.leftMinor, 0)

  const card = 'rounded-3xl border border-border/70 bg-card p-5'

  const stack = 'contents lg:max-[1759px]:flex lg:max-[1759px]:min-w-0 lg:max-[1759px]:flex-col lg:max-[1759px]:gap-4'

  return (
    /* İki bağımsız yığın: her sütun kendi kartlarını alt alta dizer, kısa
       kartın altında boşluk kalmaz. Izgara (grid) her satırı en uzun kart
       kadar yapıyordu (kullanıcı, Ara 2026, MacBook). CSS `columns` da denendi:
       Chrome sütun kenarında taşanı kesiyor, grafik tooltip'i yarım kalıyordu.
       Tek sütunlu genişlikte yığınlar `contents` olur, kartlar sırayla dizilir. */
    <aside className="grid min-w-0 grid-cols-1 items-start gap-4 lg:max-[1759px]:grid-cols-2" aria-label="Hesap içgörüleri" data-testid="account-insights">
      <div className={stack}>
      <AccountBalanceChart account={account} accountTxs={accountTxs} />

      <section className={card} aria-labelledby="ins-cat">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="ins-cat" className="text-base font-bold">Nereye gitti?</h2>
          <span className="text-sm font-bold tabular-nums">{formatCurrency(toMajor(catMinor))}</span>
        </div>
        {cats.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Bu dönemde harcama yok.</p>
        ) : (
          <>
            <div className="my-3.5 flex h-3.5 gap-[3px] overflow-hidden rounded-full" role="img" aria-label="Kategorilere göre harcama dağılımı">
              {cats.map(c => <span key={c.id} style={{ width: `${(c.minor / catMinor) * 100}%`, background: c.color }} />)}
            </div>
            <ul className="grid gap-2 text-sm">
              {cats.map(c => (
                <li key={c.id} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2.5 flex-none rounded-full" style={{ background: c.color }} />
                    <span className="truncate">{c.name}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatCurrency(toMajor(c.minor))}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      </div>

      <div className={stack}>
      {topExpenses.length > 0 && (
        <section className={card} aria-labelledby="ins-top">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ins-top" className="text-base font-bold">En yüksek harcamalar</h2>
            <span className="text-xs text-muted-foreground">ilk {topExpenses.length}</span>
          </div>
          <ol className="mt-2 flex flex-col">
            {topExpenses.map(({ tx, minor, cat, person }) => (
              <li key={tx.id}>
                <button
                  type="button"
                  onClick={() => openModal('edit-transaction', { id: tx.id })}
                  className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-accent/60"
                >
                  <span className="flex size-9 flex-none items-center justify-center rounded-xl bg-muted"><TxIcon description={tx.description} recipient={person} /></span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{tx.description || cat?.name || 'Harcama'}</span>
                      <span className="flex-none text-sm font-bold tabular-nums">{formatCurrency(toMajor(minor))}</span>
                    </span>
                    {/* Tutarın en büyüğe oranı — sıralamayı bir bakışta okutur */}
                    <span className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                      <span className="block h-full rounded-full" style={{ width: `${Math.max(4, (minor / topMax) * 100)}%`, background: (cat && cats.find(c => c.id === cat.id)?.color) || accent }} />
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {formatDate(tx.date.slice(0, 10), 'd MMM')}
                      {cat ? ` · ${cat.name}` : ''}
                      {tx.installGroupId && tx.installTotal ? ` · ${tx.installTotal} taksit` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {buckets.list.length > 0 && (
        <section className={card} aria-labelledby="ins-time">
          <h2 id="ins-time" className="text-base font-bold">{buckets.weekly ? 'Haftalık harcama' : 'Aylık harcama'}</h2>
          <div className="mt-3 flex h-36 items-end gap-2">
            {buckets.list.map(b => {
              const v = toMajor(b.minor)
              return (
                <div key={b.title} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${b.title}: ${formatCurrency(v)}`}>
                  <span className="text-xs font-semibold tabular-nums text-muted-foreground">{shortAmount(v)}</span>
                  <span
                    className="w-full max-w-12 rounded-lg"
                    style={{ height: `${Math.max(4, Math.round((b.minor / maxBucket) * 90))}px`, background: accent, opacity: b.minor === maxBucket ? 1 : 0.45 }}
                    aria-label={`${b.title}: ${formatCurrency(v)}`}
                    role="img"
                  />
                  <span className="text-xs font-semibold text-muted-foreground">{b.label}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {plans.length > 0 && (
        <section className={card} aria-labelledby="ins-inst">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ins-inst" className="text-base font-bold">Taksitler</h2>
            <span className="text-xs text-muted-foreground">
              {plans.length} plan · kalan {formatCurrency(toMajor(plansLeftMinor), account.currency)}
            </span>
          </div>
          <ul className="mt-2 flex flex-col">
            {plans.slice(0, MAX_PLANS).map(p => {
              const r = 18, c = 2 * Math.PI * r
              const target = p.next ?? p.first
              return (
                <li key={p.first.installGroupId}>
                  <button
                    type="button"
                    onClick={() => openModal('edit-transaction', { id: target.id })}
                    className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-accent/60"
                  >
                    <svg width={46} height={46} viewBox="0 0 46 46" className="flex-none" aria-hidden="true">
                      <circle cx="23" cy="23" r={r} fill="none" stroke="currentColor" strokeOpacity=".15" strokeWidth="5" />
                      <circle cx="23" cy="23" r={r} fill="none" stroke={accent} strokeWidth="5" strokeLinecap="round"
                        strokeDasharray={`${(p.done / p.n) * c} ${c}`} transform="rotate(-90 23 23)" />
                      <text x="23" y="27" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">{p.done}/{p.n}</text>
                    </svg>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-semibold">{p.first.description}</span>
                      {p.next && (
                        <span className="text-xs text-muted-foreground">Sıradaki {formatDate(p.next.date.slice(0, 10), 'd MMM')}</span>
                      )}
                    </span>
                    <span className="flex flex-none flex-col items-end">
                      <span className="text-sm font-bold tabular-nums">{formatCurrency(toMajor(p.leftMinor), account.currency)}</span>
                      <span className="text-xs text-muted-foreground">kaldı</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* Mutabakat — "hangi tarihe kadar doğrulanmış". Fark analizinde
          aramanın başlangıç noktası. */}
      <ReconcilePanel
        state={recon}
        account={account}
        onReconcile={() => openModal('reconcile-balance', { id: account.id })}
        onReview={() => openModal('reconcile-review', { id: account.id })}
      />
      </div>
    </aside>
  )
}
