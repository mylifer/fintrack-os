'use client'

/* ────────────────────────────────────────────────────────────────────────
   DetailedStats — "Detaylı İstatistikler"

   Read-only analytical layer derived entirely from the local Zustand/Dexie
   stores (transactions, categories, accounts). It touches no schema, no
   Supabase RPCs — it only reads what the Reports page already has in memory.

   All aggregation is memoised and strictly respects the Reports page's
   active period + account filter (passed in via `filteredTxs` / `dateRange`
   / `accountId`). The full `transactions` list is only used to establish the
   net-worth baseline entering the period.
──────────────────────────────────────────────────────────────────────── */

import { useMemo, useState } from 'react'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { isReconciliation } from '@/lib/utils/reconciliation'
import { isPrincipalMoveTx, isRealizedInvestmentPnlTx, calcNetWorth, netWorthDelta, excludeFuture, buildDebtBurdenSeries, buildPendingInstallmentSeries, debtBirthDate } from '@/lib/utils/calculations'
import { computeHoldings, getAssetPrice } from '@/store/investment.store'
import { usePeopleStore } from '@/store'
import { today, elapsedPeriodDays } from '@/lib/utils/date'
import { baseAmount } from '@/lib/utils/fx'
import { expandByCategory } from '@/lib/utils/categorySplits'
import { toMinor, toMajor, sumBy } from '@/lib/utils/money'
import type { Account, Category, Debt, Transaction, InvestmentTransaction, PriceData, TefasFundPrice } from '@/types'

/* Percentages: TR formatting with a decimal comma and a LEADING "%", e.g. 41.58 → "%41,58". */
const PCT_FMT = new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return `%${PCT_FMT.format(value)}`
}

/* Resolve a full category path ("Ulaşım > Kiralama/Kredi") by walking
   parentId. Guards against a deleted parent (keeps the partial path) and
   against cycles (bounded depth + visited set), so it never crashes. */
function resolveCategoryPath(
  categoryId: string,
  catMap: Map<string, Category>,
): string {
  const start = catMap.get(categoryId)
  if (!start) return 'Kategorisiz' // category itself was deleted/archived away

  const names: string[] = [start.name]
  const seen = new Set<string>([start.id])
  let cur: Category | undefined = start
  let depth = 0
  while (cur?.parentId && depth < 5) {
    const parent = catMap.get(cur.parentId)
    if (!parent || seen.has(parent.id)) break // deleted parent or cycle → stop gracefully
    names.unshift(parent.name)
    seen.add(parent.id)
    cur = parent
    depth++
  }
  return names.join(' > ')
}

type RankItem = { key: string; name: string; color: string; amount: number; pct: number }

/* ── Props ────────────────────────────────────────────────────────────── */

interface DetailedStatsProps {
  filteredTxs:  Transaction[]              // already period + account filtered
  transactions: Transaction[]              // full history (net-worth baseline)
  categories:   Category[]
  accounts:     Account[]                  // non-archived
  dateRange:    { from: string; to: string }
  accountId:    string                     // 'all' | account id
  investTxs:    InvestmentTransaction[]    // net-worth: portfolio market value
  prices:       PriceData | null
  fundPrices:   Record<string, TefasFundPrice>
  debts:        Debt[]                     // net-worth: kalan borç (yükümlülük)
  includeFundGain: boolean                 // Dashboard/Raporlar ile paylaşılan "Fon getirileri dahil" ayarı
}

/* ── Component ────────────────────────────────────────────────────────── */

export function DetailedStats({
  filteredTxs,
  transactions,
  categories,
  accounts,
  dateRange,
  accountId,
  investTxs,
  prices,
  fundPrices,
  debts,
  includeFundGain,
}: DetailedStatsProps) {
  const [open, setOpen] = useState(true)

  const catMap = useMemo(
    () => new Map(categories.map(c => [c.id, c])),
    [categories],
  )

  /* Ghosting: balance-reconciliation entries are real ledger transactions that
     correct the raw account balance, but they must NEVER inflate income/expense
     analytics (counts, averages, top categories, merchants). Strip them here so
     every aggregate below is computed from genuine activity only. Net-worth math
     (further down) deliberately keeps them — it reflects the raw balance. */
  const analyticTxs = useMemo(
    () => filteredTxs.filter(t => !isReconciliation(t)),
    [filteredTxs],
  )

  /* Transaction counts by type within the period. Refunds are modelled as
     negative `expense` transactions (Negative-Expense architecture), so we
     split them out from gross expense counts and report them distinctly. */
  const counts = useMemo(() => {
    let expense = 0, income = 0, transfer = 0, refund = 0
    for (const t of analyticTxs) {
      if (t.type === 'expense') {
        if (t.amount < 0) refund++
        else expense++
      }
      else if (t.type === 'income') income++
      else if (t.type === 'transfer') transfer++
    }
    return {
      expense,
      income,
      transfer,
      balanceAdjustment: 0,
      refund,
      total: analyticTxs.length,
    }
  }, [analyticTxs])

  /* Period info + averages. */
  const period = useMemo(() => {
    // Bitiş bugüne kırpılır (net-değer bloğundaki walkEnd gibi): "Bu Ay"/"Bu Yıl"
    // ortalamaları henüz yaşanmamış günlere bölünüp düşük çıkmasın.
    const days = elapsedPeriodDays(dateRange.from, dateRange.to)
    // Yatırım anapara satırları (… Alımı/… Satışı) gelir/gider ortalamalarına
    // girmez — dashboard/rapor KPI kartlarıyla aynı kapsam (yalnızca gerçek K/Z).
    // "Fon getirileri dahil" anahtarı KAPALIYKEN gerçekleşen K/Z satırları da
    // (dashboard/Raporlar'daki gibi) hariç tutulur — aksi halde bu sayfanın
    // "Dönem Toplamı" anahtar kapalıyken bile diğer iki sayfadan yüksek çıkardı.
    const flowGate = (t: Transaction) => !isPrincipalMoveTx(t) && (includeFundGain || !isRealizedInvestmentPnlTx(t))
    const expenseTotal = sumBy(analyticTxs.filter(t => t.type === 'expense' && flowGate(t)), baseAmount)
    const incomeTotal  = sumBy(analyticTxs.filter(t => t.type === 'income'  && flowGate(t)), baseAmount)

    /* Real averages over the elapsed period — total divided by how many
       months/years the period actually spans (floored at 1 so a short
       period can never produce an "average" above its own total). */
    const avg = (total: number) => ({
      total,
      daily:   total / days,
      monthly: total / Math.max(1, days / 30.44),
      yearly:  total / Math.max(1, days / 365),
    })

    return { days, expense: avg(expenseTotal), income: avg(incomeTotal) }
  }, [analyticTxs, dateRange, includeFundGain])

  /* Dağılım (top-kategori/satıcı) tabanı: Raporlar kategori donut'uyla (sumExpenseByKey)
     BİREBİR aynı kapsam — TÜM yatırım-ikonlu satırlar (anapara + gerçekleşen K/Z)
     hariç. Böylece donut toplamı = İstatistikler top-kategori toplamı. NOT: yukarıdaki
     "Dönem Toplamı" (period) yalnız anaparayı dışlar → KPI akışıyla aynı; realize K/Z'yi
     sayar. Bu bilinçli fark (dağılım='gerçek harcama', KPI='akış') donut ile aynıdır. */
  const distTotal = useMemo(() => ({
    expense: sumBy(analyticTxs.filter(t => t.type === 'expense' && !t.icon), baseAmount),
    income:  sumBy(analyticTxs.filter(t => t.type === 'income'  && !t.icon), baseAmount),
  }), [analyticTxs])

  /* Top 5 categories (expense + income), full paths, % of scope total. */
  const topCategories = useMemo(() => {
    const build = (scope: 'expense' | 'income', total: number): RankItem[] => {
      const groups = new Map<string, number>()   // accumulate in minor units (S8)
      // Çoklu kategori: bölünmüş satırlar paylarına açılır — donut
      // (sumExpenseByKey) ile aynı kapsam, aynı toplamlar.
      for (const t of expandByCategory(analyticTxs)) {
        // Raporlar donut'uyla (sumExpenseByKey) aynı kapsam: TÜM yatırım-ikonlu
        // satırlar hariç (anapara + gerçekleşen K/Z). Realize zarar categoryId
        // taşımadığından "Kategorisiz"e düşüp donut ile top-kategori arasında
        // fark yaratıyordu; artık ikisi de dışlar. Taban = distTotal (bkz. yukarı).
        if (t.type !== scope || t.icon) continue
        const key = t.categoryId ?? '__none__'
        groups.set(key, (groups.get(key) ?? 0) + toMinor(baseAmount(t)))
      }
      return [...groups.entries()]
        .map(([key, minor]) => {
          const amount = toMajor(minor)
          const cat = key === '__none__' ? undefined : catMap.get(key)
          return {
            key,
            name:  key === '__none__' ? 'Kategorisiz' : resolveCategoryPath(key, catMap),
            color: cat?.color ?? '#8C8C8C',
            amount,
            pct:   total > 0 ? (amount / total) * 100 : 0,
          }
        })
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5)
    }
    return {
      expense: build('expense', distTotal.expense),
      income:  build('income',  distTotal.income),
    }
  }, [analyticTxs, catMap, distTotal])

  /* Top 5 payees (expense + income), % of scope total.
     Gruplama ALICI'ya (recipientId) göre: formlar karşı tarafı alıcı olarak
     kaydeder, `merchant` alanını hiçbir form yazmaz — yalnız alıcısı olmayan
     eski/demo satırlarda yedek olarak okunur. Aynı ada sahip iki alıcı (farklı
     çalışma alanlarından) ayrı kalsın diye anahtar id'dir. */
  const people = usePeopleStore(s => s.people)
  const topPayees = useMemo(() => {
    const nameById = new Map(people.map(p => [p.id, p.name]))
    const build = (scope: 'expense' | 'income', total: number): RankItem[] => {
      const groups = new Map<string, { name: string; minor: number }>()   // minor units (S8)
      for (const t of analyticTxs) {
        // Dağılım kapsamı (bkz. topCategories): tüm yatırım-ikonlu satırlar hariç.
        if (t.type !== scope || t.icon) continue
        const personName = t.recipientId ? nameById.get(t.recipientId) : undefined
        const name = personName ?? t.merchant?.trim()
        if (!name) continue
        const key = personName ? `p:${t.recipientId}` : `m:${name}`
        const g = groups.get(key)
        if (g) g.minor += toMinor(baseAmount(t))
        else groups.set(key, { name, minor: toMinor(baseAmount(t)) })
      }
      return [...groups.entries()]
        .map(([key, { name, minor }]) => ({
          key,
          name,
          color: '#8C8C8C',
          amount: toMajor(minor),
          pct: total > 0 ? (toMajor(minor) / total) * 100 : 0,
        }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5)
    }
    return {
      expense: build('expense', distTotal.expense),
      income:  build('income',  distTotal.income),
    }
  }, [analyticTxs, distTotal, people])

  /* Net worth: current (at period end), max & min with exact dates.

     Bu, dashboard/Raporlar'daki "Net Varlık" ile AYNI değer olmalı. Bu yüzden
     BUGÜNKÜ net değeri çıpa alıp geriye yürüyoruz (Raporlar "Net Varlık Trendi"
     ile birebir yöntem):
       • çıpa = calcNetWorth(inScope, prices) + yatırım portföyünün piyasa değeri
         (yalnız "Tüm Hesaplar" görünümünde — holding'ler hesap değil, alışın nakit
          bacağı zaten hesaba işlenmiş; tek hesap seçiliyken portföy eklenmez).
       • yalnızca POSTED işlemler sayılır (excludeFuture) — hesap bakiyesiyle aynı
         kural; gelecek tarihli / onay bekleyen satırlar net değeri oynatmaz.
       • yürüyüş bugünden ileri gitmez: gelecekteki net değer tanımsızdır
         (walkEnd = min(dönem sonu, bugün)).
     Dönem-içi ham nakit deltaları TRY-snapshot (baseAmount) ile alınır; çıpa canlı
     kurla hesaplanır — Raporlar trendindeki yaklaşımla aynı (dönem sonu = bugün
     ise deltalar sıfırlanır ve current çıpaya birebir eşittir). */
  const netWorth = useMemo(() => {
    const todayStr    = today()
    const selectedIds = new Set(
      accountId === 'all' ? accounts.map(a => a.id) : [accountId],
    )
    const inScope       = accounts.filter(a => selectedIds.has(a.id))
    const includeInvest = accountId === 'all' && !!prices
    // Yükümlülük hesap bazlı DEĞİL — yalnız "Tüm Hesaplar" görünümünde düşülür
    // (tek hesap seçiliyken portföyün eklenmemesiyle aynı gerekçe).
    const includeDebt   = accountId === 'all'
    const from          = dateRange.from
    const walkEnd       = dateRange.to < todayStr ? dateRange.to : todayStr

    // Çıpa: bugünkü net değer — dashboard/Raporlar başlığıyla birebir aynı.
    const investNow = includeInvest
      ? computeHoldings(investTxs, prices!, fundPrices).reduce((s, h) => s + h.currentValue, 0)
      : 0
    /* Çıpa VARLIK tarafıdır (nakit + portföy): o günün yükümlülüğü aşağıda
       noktada düşülür. Eskiden buradan da `calcDebtBurden(debts)` düşülüyordu;
       borç hem çıpada hem noktada sayıldığı için takipli borcu olan kullanıcıda
       "güncel" değer dashboard'daki Net Varlık kartından borç kadar DÜŞÜK
       çıkıyordu. */
    const anchorMinor = toMinor(calcNetWorth(inScope, prices)) + toMinor(investNow)

    // Nakit + yatırım hareketlerinin günlük net deltaları (minor birim). Nakit:
    // yalnız posted, seçili hesap kümesine netWorthDelta. Yatırım: işaretli miktar ×
    // GÜNCEL fiyat (Raporlar trendiyle aynı — geçmiş fiyat tutmuyoruz).
    const deltaByDate = new Map<string, number>()
    const add = (d: string, minor: number) => deltaByDate.set(d, (deltaByDate.get(d) ?? 0) + minor)
    // Ortak kural (netWorthDelta): "Tüm Hesaplar" ana sayfa grafiğiyle aynı
    // kapsamı kullanır; tek hesapta yalnız o hesabın bacakları sayılır.
    const scope  = accountId === 'all' ? undefined : (id: string) => selectedIds.has(id)
    const posted = excludeFuture(transactions)
    for (const t of posted) add(t.date.slice(0, 10), toMinor(netWorthDelta(t, scope)))
    if (includeInvest) {
      for (const t of investTxs) {
        const v = (t.type === 'buy' ? 1 : -1) * t.quantity * getAssetPrice(t.asset, prices!, fundPrices)
        add(t.date.slice(0, 10), toMinor(v))
      }
    }

    // Döneme giriş değeri = çıpa − [from, bugün] arasındaki tüm deltalar.
    let openingMinor = anchorMinor
    for (const [d, m] of deltaByDate) {
      if (d >= from && d <= todayStr) openingMinor -= m
    }

    // Yürüyüş tarihleri: nakit/yatırım deltası olan günler + dönem sınırları +
    // borç doğum tarihleri (nakit hareketi olmayan yükümlülük değişimi de
    // örneklensin). Doğum = paranın hesaba girdiği gün (debtBirthDate), ilk
    // taksit değil — yükümlülük serisiyle aynı tarih. Yükümlülük serisi bu
    // tarihler için bir kez hesaplanır.
    const walkDates = [...new Set([
      from,
      ...[...deltaByDate.keys()].filter(d => d >= from && d <= walkEnd),
      ...(includeDebt
        ? debts
            .filter(d => d.direction === 'owe')
            .map(d => debtBirthDate(d, posted))
            .filter(d => d >= from && d <= walkEnd)
        : []),
      walkEnd,
    ])].sort()
    const burdens = includeDebt
      ? buildDebtBurdenSeries(debts, posted, walkDates)
      : walkDates.map(() => 0)
    /* Kredi kartının vadesi gelmemiş taksitleri de borç sayılır (kullanıcı
       talebi, 15 Ara 2026) — yükümlülükle aynı desen: her gün O GÜNÜN taksit
       yükü düşülür. Taksit GELECEK tarihli satırlardan okunduğu için `posted`
       değil ham `transactions` verilir. Taksitin vadesi geldiği gün nakit ve bu
       seri aynı tutarda azalır; net değer o gün değişmez. */
    const pendings = buildPendingInstallmentSeries(inScope, transactions, walkDates)

    // Dönem içinde ileri yürüyüş (bugünle sınırlı), en yüksek/en düşüğü izle.
    // openingMinor/runningMinor VARLIK tarafıdır; o günün yükümlülüğü noktada
    // düşülür — anchor bugünün borcunu içerdiği için sabit bir kaydırma değil.
    let runningMinor = openingMinor
    const netAt = (i: number) => toMajor(runningMinor - toMinor(burdens[i] ?? 0) - toMinor(pendings[i] ?? 0))
    /* Her nokta GÜN SONU değeridir: günün hareketi işlenir, sonra o günün
       yükümlülük ve taksit yükü düşülür. En yüksek/en düşük başlangıçta
       "günün hareketi işlenmeden, ama o günün yükü düşülmüş" bir ara değerle
       tohumlanıyordu; dönem ilk gününde işlem varsa bu hiç yaşanmamış bir
       rakam üretiyordu (taksitli alımın yapıldığı gün: nakit henüz 50.000,
       taksit yükü şimdiden 10.000 → "en yüksek 40.000"). */
    let max = { value: 0, date: from }
    let min = { value: 0, date: from }
    for (let i = 0; i < walkDates.length; i++) {
      const d = walkDates[i]
      runningMinor += deltaByDate.get(d) ?? 0
      const value = netAt(i)
      if (i === 0) { max = { value, date: d }; min = { value, date: d }; continue }
      if (value > max.value) max = { value, date: d }
      if (value < min.value) min = { value, date: d }
    }

    return { current: netAt(walkDates.length - 1), max, min }
  }, [transactions, accounts, accountId, dateRange, investTxs, prices, fundPrices, debts])

  const hasExpense = period.expense.total > 0
  const hasIncome  = period.income.total > 0

  return (
    <Card className="overflow-hidden gap-0 py-0">
      {/* Collapsible header */}
      <CardHeader className="px-5 py-4 border-b border-border/50">
        <button
          onClick={() => setOpen(o => !o)}
          className="flex items-center justify-between w-full text-left"
          aria-expanded={open}
        >
          <span className="text-sm font-semibold text-foreground/90">Detaylı İstatistikler</span>
          <span className={`text-muted-foreground text-xs transition-transform ${open ? 'rotate-180' : ''}`}>
            ▾
          </span>
        </button>
      </CardHeader>

      {open && (
        <CardContent className="p-0">
          {/* Counts + Period */}
          <TwoCol>
            <Panel title="Toplam İşlem Sayısı">
              <StatLine label="Giderler"             value={String(counts.expense)} />
              <StatLine label="Gelirler"             value={String(counts.income)} />
              <StatLine label="Bakiye Düzeltmeleri"  value={String(counts.balanceAdjustment)} />
              <StatLine label="Transferler"          value={String(counts.transfer)} />
              <StatLine label="İadeler"              value={String(counts.refund)} />
              <StatLine label="Toplam" value={String(counts.total)} strong />
            </Panel>
            <Panel title="Dönem">
              <StatLine label="Başlangıç Tarihi" value={formatDate(dateRange.from)} />
              <StatLine label="Bitiş Tarihi"     value={formatDate(dateRange.to)} />
              {/* Gün sayısı bugüne kırpılır (ortalamalar yaşanmamış güne bölünmesin);
                  bitiş ileri bir tarihse bunu yazıyoruz — "12 Mar 2027 / 61 gün"
                  birlikte okununca yanlış görünüyordu (12 Ara 2026 denetimi). */}
              <StatLine
                label="Gün Sayısı"
                value={`${period.days} gün${dateRange.to.slice(0, 10) > today() ? ' (bugüne kadar)' : ''}`}
                strong
              />
            </Panel>
          </TwoCol>

          <Divider />

          {/* Averages */}
          <TwoCol>
            <Panel title="Giderler (Ortalamalar)">
              {hasExpense ? (
                <>
                  <StatLine label="Dönem Toplamı"    value={formatCurrency(period.expense.total)}   valueClass="text-destructive" strong />
                  <StatLine label="Günlük Ortalama"  value={formatCurrency(period.expense.daily)} />
                  <StatLine label="Aylık Ortalama"   value={formatCurrency(period.expense.monthly)} />
                  <StatLine label="Yıllık Ortalama"  value={formatCurrency(period.expense.yearly)} />
                </>
              ) : <Empty />}
            </Panel>
            <Panel title="Gelirler (Ortalamalar)">
              {hasIncome ? (
                <>
                  <StatLine label="Dönem Toplamı"    value={formatCurrency(period.income.total)}   valueClass="text-green-600" strong />
                  <StatLine label="Günlük Ortalama"  value={formatCurrency(period.income.daily)} />
                  <StatLine label="Aylık Ortalama"   value={formatCurrency(period.income.monthly)} />
                  <StatLine label="Yıllık Ortalama"  value={formatCurrency(period.income.yearly)} />
                </>
              ) : <Empty />}
            </Panel>
          </TwoCol>

          <Divider />

          {/* Net worth */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border/50">
            <NetWorthCell
              title="Varsayılan Net Değer"
              amount={netWorth.current}
              sub="Dönem sonu"
            />
            <NetWorthCell
              title="En Yüksek Net Değer"
              amount={netWorth.max.value}
              sub={formatDate(netWorth.max.date)}
            />
            <NetWorthCell
              title="En Düşük Net Değer"
              amount={netWorth.min.value}
              sub={formatDate(netWorth.min.date)}
            />
          </div>

          <Divider />

          {/* Top categories */}
          <TwoCol>
            <Panel title="En Büyük 5 Gider Kategorisi">
              <RankList items={topCategories.expense} amountClass="text-destructive" />
            </Panel>
            <Panel title="En Büyük 5 Gelir Kategorisi">
              <RankList items={topCategories.income} amountClass="text-green-600" />
            </Panel>
          </TwoCol>

          <Divider />

          {/* Top payees */}
          <TwoCol>
            <Panel title="En Çok Harcama Yapılan 5 Alıcı">
              <RankList items={topPayees.expense} amountClass="text-destructive" showDot={false} />
            </Panel>
            <Panel title="En Çok Gelir Gelen 5 Kaynak">
              <RankList items={topPayees.income} amountClass="text-green-600" showDot={false} />
            </Panel>
          </TwoCol>
        </CardContent>
      )}
    </Card>
  )
}

/* ── Sub-components ───────────────────────────────────────────────────── */

function TwoCol({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border/50">
      {children}
    </div>
  )
}

function Divider() {
  return <div className="border-t border-border/50" />
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="p-5">
      <div className="text-xs font-semibold text-muted-foreground mb-3">
        {title}
      </div>
      <div className="flex flex-col">{children}</div>
    </div>
  )
}

function StatLine({
  label, value, valueClass, strong,
}: {
  label: string
  value: string
  valueClass?: string
  strong?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-border/40 last:border-0">
      <span className="text-[13px] text-foreground/70">{label}</span>
      <span
        className={[
          'text-[13px] tabular-nums text-right',
          strong ? 'font-semibold' : 'font-medium',
          valueClass ?? 'text-foreground/90',
        ].join(' ')}
      >
        {value}
      </span>
    </div>
  )
}

function RankList({
  items, amountClass, showDot = true,
}: {
  items: RankItem[]
  amountClass: string
  showDot?: boolean
}) {
  if (items.length === 0) return <Empty />
  return (
    <div className="flex flex-col">
      {items.map((item, i) => (
        <div
          key={item.key}
          className="flex items-center gap-2.5 py-1.5 border-b border-border/40 last:border-0"
        >
          <span className="w-3 text-xs tabular-nums text-muted-foreground text-right flex-shrink-0">
            {i + 1}
          </span>
          {showDot && (
            <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: item.color }} />
          )}
          <span className="text-[13px] text-foreground/80 flex-1 truncate min-w-0">{item.name}</span>
          <span className={`text-[13px] tabular-nums font-medium text-right ${amountClass}`}>
            {formatCurrency(item.amount)}
          </span>
          <span className="w-16 text-[12px] tabular-nums text-muted-foreground text-right flex-shrink-0">
            {formatPct(item.pct)}
          </span>
        </div>
      ))}
    </div>
  )
}

function NetWorthCell({
  title, amount, sub,
}: {
  title: string
  amount: number
  sub: string
}) {
  const cls = amount >= 0 ? 'text-foreground' : 'text-destructive'
  return (
    <div className="p-5">
      <div className="text-xs font-semibold text-muted-foreground mb-2">
        {title}
      </div>
      <div className={`text-2xl font-normal tabular-nums ${cls}`}>
        {formatCurrency(amount)}
      </div>
      <div className="text-xs text-muted-foreground mt-1.5 font-medium tabular-nums">{sub}</div>
    </div>
  )
}

function Empty() {
  return (
    <div className="py-6 text-[13px] text-muted-foreground">Yok</div>
  )
}
