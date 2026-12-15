import { describe, it, expect, beforeAll } from 'vitest'
import { addMonths, format } from 'date-fns'
import type { Account, Budget, Category, Debt, PriceData, Transaction } from '@/types'
import { awaitsApproval, buildDebtBurdenSeries, calcAvailableCredit, calcNetWorthDelta, debtBirthDate, netWorthDelta, calcBudgetSpent, calcPendingInstallments, calcPendingInstallmentsAsOf, buildPendingInstallmentSeries, withPendingInstallments, calcNetWorth, calcTotalAssets, calcDebtBurden, calcDebtBurdenAsOf, calcPeriodFlow, computeTransactionEffect, enrichBudget, enrichDebt, excludeFuture, expandCategoryIds, isDebtCollectionTx, isDebtPrincipalTx, isFlowTx, isInvestmentPrincipalTx, isPrincipalMoveTx, isRealizedInvestmentPnlTx, isPosted, sumByType, sumExpenseByKey, sumIncomeByKey, txTouchesAccount } from './calculations'
import { setBaseRates } from './fx'

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 0, currency: 'TRY', date: '2026-01-15',
  accountId: 'a', description: '', isInstallment: false, createdAt: '', updatedAt: '', ...o,
})

beforeAll(() => {
  setBaseRates({ usdTry: 34.5, eurTry: 37, gbpTry: 43, goldGramTry: 0, updatedAt: 0 } as PriceData)
})

/* Kart limiti: taksitli alım satın alma günü TÜM tutarıyla limitten düşer. Bakiye
   yalnız işlenmiş taksitleri içerir; kalanlar calcAvailableCredit'te bloke edilir.
   calcAvailableCredit bugüne göre çalıştığı için tarihler bugünden türetilir. */
describe('calcAvailableCredit — taksitli alım', () => {
  const card = { id: 'cc', type: 'credit_card', currency: 'TRY', creditLimit: 60000, initialBalance: 0, balance: 0 } as Account
  const day = (months: number) => format(addMonths(new Date(), months), 'yyyy-MM-dd')
  // 12.000 ₺ / 6 taksit, bugün başlıyor — addInstallmentGroup'un ürettiği şekil
  const group = (o: Partial<Transaction> = {}) => Array.from({ length: 6 }, (_, i) => tx({
    id: `i${i}`, accountId: 'cc', amount: 2000, amountTry: 2000, date: day(i),
    isInstallment: true, installTotal: 6, installIndex: i + 1, installGroupId: 'G',
    approvalStatus: i > 0 ? 'pending' : undefined, ...o,
  }))
  const available = (txs: Transaction[]) => {
    const balance = computeTransactionEffect(card, excludeFuture(txs))
    return calcAvailableCredit({ ...card, balance }, txs)
  }

  it('toplam tutar ilk gün bloke olur; karta ödeme limiti açar', () => {
    expect(available(group())).toBe(48000)
    const pay = tx({ id: 'p', type: 'transfer', amount: 2000, date: day(0), accountId: 'bank', toAccountId: 'cc' })
    expect(available([...group(), pay])).toBe(50000)
  })

  it("vadesi gelen taksit 'pending' damgalı olsa da onay beklemeden bakiyeye işlenir; toplam bloke değişmez", () => {
    const txs = group().map((t, i) => i === 1 ? { ...t, date: day(0) } : t)
    expect(computeTransactionEffect(card, excludeFuture(txs))).toBe(-4000)
    expect(available(txs)).toBe(48000)
  })

  it('isInstallment bayrağı olmayan grup satırları installGroupId ile yine bloke edilir', () => {
    expect(available(group({ isInstallment: undefined as unknown as boolean }))).toBe(48000)
  })

  it('calcPendingInstallments: yalnız vadesi gelmemiş taksitler (kenar çubuğu taksit dahil borç)', () => {
    expect(calcPendingInstallments(card, group())).toBe(10000)
    expect(calcPendingInstallments({ id: 'other' }, group())).toBe(0)
  })
})

/* "Her şey dahil" net varlık (kullanıcı talebi, 15 Ara 2026): net varlık nerede
   görünürse görünsün kredi kartının vadesi gelmemiş taksitlerini de borç sayar.
   Üç yardımcı aynı kümeyi okur — biri bugünü, biri tek bir tarihi, biri gün gün
   seriyi verir; grafiklerin son noktası başlıktaki rakamla birebir tutmalı.

   Kurulum: 50.000 ₺ banka + 12.000 ₺ / 6 taksitlik kart alışverişi, 2 ay önce.
   3 taksit bakiyeye işlendi (−6.000), 3'ü gelecek (6.000). */
describe('taksitler dahil net varlık', () => {
  const day = (months: number) => format(addMonths(new Date(), months), 'yyyy-MM-dd')
  const card = {
    id: 'cc', name: 'Kart', type: 'credit_card', currency: 'TRY',
    creditLimit: 60000, initialBalance: 0, balance: -6000,
  } as Account
  const bank = {
    id: 'bank', name: 'Banka', type: 'checking', currency: 'TRY',
    initialBalance: 50000, balance: 50000,
  } as Account
  const group = (shift = -2) => Array.from({ length: 6 }, (_, i) => tx({
    id: `i${i}`, accountId: 'cc', amount: 2000, amountTry: 2000, date: day(i + shift),
    isInstallment: true, installTotal: 6, installIndex: i + 1, installGroupId: 'G',
  }))

  it('withPendingInstallments: kart borcu taksitlerle büyür, diğer hesaplar aynı kalır', () => {
    const [b, c] = withPendingInstallments([bank, card], group())
    expect(b.balance).toBe(50000)
    expect(c.balance).toBe(-12000)
    // Net varlık: 50.000 − 12.000 (ham bakiyeyle 44.000 görünürdü)
    expect(calcNetWorth([b, c])).toBe(38000)
    // Varlıklar etkilenmez: taksit kartın borcunu büyütür, varlığı değil
    expect(calcTotalAssets([b, c])).toBe(50000)
  })

  it('taksitsiz hesapta hiçbir şey değişmez', () => {
    const out = withPendingInstallments([bank, card], [])
    expect(out.map(a => a.balance)).toEqual([50000, -6000])
  })

  it('calcPendingInstallmentsAsOf: geçmiş bir günde bugün işlenmiş taksitler de borçtur', () => {
    const txs = group()
    // Bugün: 3 taksit gelecek
    expect(calcPendingInstallmentsAsOf([bank, card], txs, day(0))).toBe(6000)
    // Alışverişin yapıldığı gün: 5 taksit gelecekti
    expect(calcPendingInstallmentsAsOf([bank, card], txs, day(-2))).toBe(10000)
    // Alışveriştan ÖNCE hiç borç yok (yükümlülük henüz doğmamıştı)
    expect(calcPendingInstallmentsAsOf([bank, card], txs, day(-3))).toBe(0)
    // Arşivli kart sayılmaz (calcNetWorth ile aynı kural)
    expect(calcPendingInstallmentsAsOf([{ ...card, isArchived: true }], txs, day(0))).toBe(0)
  })

  it('buildPendingInstallmentSeries: gün gün o günün yükü, son gün bugünkü yükle aynı', () => {
    const txs = group()
    const series = buildPendingInstallmentSeries([bank, card], txs, [day(-3), day(-2), day(-1), day(0)])
    expect(series).toEqual([0, 10000, 8000, 6000])
    // Son nokta başlıktaki rakamla tutmalı: aynı kümenin bugünkü toplamı
    expect(series[series.length - 1]).toBe(calcPendingInstallments(card, txs))
  })

  it('taksit vadesi geldiği gün net varlık DEĞİŞMEZ (bakiye ve seri aynı tutarda düşer)', () => {
    const txs = group()
    const series = buildPendingInstallmentSeries([bank, card], txs, [day(-1), day(0)])
    // Geçen ay: bakiye −4.000 (2 taksit işlenmişti), yük 8.000
    const gecenAy = 50000 - 4000 - series[0]
    // Bugün: bakiye −6.000 (3 taksit işlendi), yük 6.000
    const bugun = 50000 - 6000 - series[1]
    expect(gecenAy).toBe(bugun)
    expect(bugun).toBe(38000)
  })

  it('ileri tarihli girilmiş alışveriş geçmişi düşürmez, bugünden itibaren sayılır', () => {
    const txs = group(1)   // alışveriş gelecek ay
    const series = buildPendingInstallmentSeries([bank, card], txs, [day(-1), day(0)])
    expect(series[0]).toBe(0)
    // Bugün: hepsi hâlâ vadesi gelmemiş — başlıktaki rakamla aynı kalsın diye
    expect(series[1]).toBe(calcPendingInstallments(card, txs))
    expect(series[1]).toBe(12000)
  })
})

/* Gerçek kart regresyonu (Kuveyt Türk, 15 Ara 2026). Kullanılabilir limit banka
   mantığıyla: Limit − (açılış borcu + geçmiş net işlemler + gelecek taksitler).
   Kullanıcı −₺15.650 "kullanılabilir" bildirdi; o rakam kartın BAKİYESİ, formül
   doğru çalışıyordu — borcu şişiren şey 12.000 ₺'lik mükerrer satırlardı.
   Kuruşlu açılış borcu (−50,92) toplamların kuruş üzerinden yapıldığını da
   doğrular: ondalık toplansa 6799,999… çıkardı. */
describe('calcAvailableCredit — açılış borcu + geçmiş net + gelecek taksitler', () => {
  const card = {
    id: 'kt', type: 'credit_card', currency: 'TRY',
    creditLimit: 25000, initialBalance: -50.92, balance: 0,
  } as Account
  // Ayın kaçında çalıştığından bağımsız olsun diye gün bugünden alınır: ay 0
  // bugündür (işlenmiş), ay 1+ gelecektir. Üstteki describe ile aynı helper.
  const day = (months: number) => format(addMonths(new Date(), months), 'yyyy-MM-dd')

  // 5 taksitli alım: 1. taksit bugün (işlendi), kalan 4'ü gelecek aylarda
  const grup = (gid: string, aylik: number) => Array.from({ length: 5 }, (_, i) => tx({
    id: `${gid}-${i}`, accountId: 'kt', amount: aylik, amountTry: aylik, date: day(i),
    isInstallment: true, installTotal: 5, installIndex: i + 1, installGroupId: gid,
  }))

  const txs = [...grup('g1500', 1500), ...grup('g750', 750), ...grup('g600', 600)]
  const available = (rows: Transaction[]) => {
    const balance = card.initialBalance + computeTransactionEffect(card, excludeFuture(rows))
    return calcAvailableCredit({ ...card, balance }, rows)
  }

  it('gelecek taksitler limitten düşer, açılış borcu kuruşuyla sayılır', () => {
    // işlenen: 1500 + 750 + 600 = 2850 → bakiye −2900,92
    // gelecek: 4 × 2850 = 11.400        → 25.000 − 2900,92 − 11.400
    expect(calcPendingInstallments(card, txs)).toBe(11400)
    expect(available(txs)).toBe(10699.08)
  })

  it('karta yapılan ödeme limiti geri açar', () => {
    const odeme = tx({ id: 'o', type: 'transfer', amount: 2900.92, date: day(0), accountId: 'nakit', toAccountId: 'kt' })
    expect(available([...txs, odeme])).toBe(13600)
  })

  it('mükerrer (taksitsiz) satır borcu şişirir ama bloke edilen taksitleri değiştirmez', () => {
    const mukerrer = tx({ id: 'm', accountId: 'kt', amount: 12000, amountTry: 12000, date: day(0) })
    expect(calcPendingInstallments(card, [...txs, mukerrer])).toBe(11400)
    expect(available([...txs, mukerrer])).toBe(-1300.92)
  })
})

describe('calcPeriodFlow (S2/S3)', () => {
  it('sums amountTry, nets refunds, excludes reconciliation ghosts', () => {
    const txs = [
      tx({ type: 'income',  amount: 1000, amountTry: 1000 }),
      tx({ type: 'expense', amount: 300,  amountTry: 300 }),
      tx({ type: 'expense', amount: -100, amountTry: -100 }),                 // refund nets down
      tx({ type: 'income',  amount: 50, currency: 'USD', amountTry: 1725 }),  // 50 * 34.5
      tx({ type: 'expense', amount: 9999, amountTry: 9999, systemKind: 'reconciliation' }), // ghost
    ]
    const r = calcPeriodFlow(txs, '2026-01-01', '2026-01-31')
    expect(r.income).toBe(2725)
    expect(r.expense).toBe(200)
    expect(r.net).toBe(2525)
  })
})

/* Borç anaparası: borç kurulurken paranın hesaba girişi/hesaptan çıkışı. Bakiyeyi
   oynatır (income/expense satırı) ama gelir/gider DEĞİLDİR — akıştan dışlanır. */
describe('borç anaparası akıştan hariç', () => {
  it('isDebtPrincipalTx: yalnız icon\'lu "… borç girişi"/"… verilen borç" satırları', () => {
    expect(isDebtPrincipalTx(tx({ icon: '🏦', description: 'Araba Kredisi — borç girişi' }))).toBe(true)
    expect(isDebtPrincipalTx(tx({ icon: '🤝', description: "Ahmet'e Borç — verilen borç" }))).toBe(true)
    // borç ÖDEMESİ anapara değil — kendi akış kuralı transfer olmasından gelir
    expect(isDebtPrincipalTx(tx({ icon: '🏦', description: 'Araba Kredisi ödemesi' }))).toBe(false)
    // icon yoksa (kullanıcının elle yazdığı benzer açıklama) eşleşmez
    expect(isDebtPrincipalTx(tx({ description: 'Ahmete verilen borç' }))).toBe(false)
  })

  it('isPrincipalMoveTx: yatırım VE borç anaparasını birlikte kapsar', () => {
    expect(isPrincipalMoveTx(tx({ icon: 'F', description: '10 AKB Alımı' }))).toBe(true)
    expect(isPrincipalMoveTx(tx({ icon: '🏦', description: 'Kredi — borç girişi' }))).toBe(true)
    expect(isPrincipalMoveTx(tx({ description: 'Maaş' }))).toBe(false)
  })

  it('calcPeriodFlow: anapara girişi gelire, çıkışı gidere YAZILMAZ', () => {
    const txs = [
      tx({ type: 'income',  amount: 1000, amountTry: 1000, description: 'Maaş' }),
      tx({ type: 'expense', amount: 300,  amountTry: 300,  description: 'Market' }),
      tx({ type: 'income',  amount: 120000, amountTry: 120000, icon: '🏦', description: 'Kredi — borç girişi' }),
      tx({ type: 'expense', amount: 5000,   amountTry: 5000,   icon: '🤝', description: "Ahmet'e Borç — verilen borç" }),
    ]
    const r = calcPeriodFlow(txs, '2026-01-01', '2026-01-31')
    expect(r.income).toBe(1000)
    expect(r.expense).toBe(300)
    expect(r.net).toBe(700)
  })

  it('bakiyeyi ise GERÇEKTEN oynatır (akış dışı olmak bakiyeyi etkilemez)', () => {
    const account = { id: 'a', currency: 'TRY' as const }
    const effect = computeTransactionEffect(account, [
      tx({ type: 'income',  amount: 120000, icon: '🏦', description: 'Kredi — borç girişi' }),
      tx({ type: 'expense', amount: 5000,   icon: '🤝', description: "Ahmet'e Borç — verilen borç" }),
    ])
    expect(effect).toBe(115000)
  })
})

/* Alacak tahsilatı: verdiğim borcun geri ödemesi gelir tipli, debtId'li bir
   satırdır. Para hesaba girer ama gelir DEĞİLDİR — hiçbir akış ya da dağılım
   toplamına girmez; bakiye ise gerçekten artar. */
describe('alacak tahsilatı akıştan hariç', () => {
  const collection = tx({ type: 'income', amount: 5000, amountTry: 5000, icon: '🤝', description: 'Ahmet geri ödeme', debtId: 'd1', categoryId: undefined })

  it('isDebtCollectionTx yalnız debtId taşıyan GELİR satırını işaretler', () => {
    expect(isDebtCollectionTx(collection)).toBe(true)
    expect(isDebtCollectionTx({ type: 'transfer', debtId: 'd1' })).toBe(false)
    expect(isDebtCollectionTx({ type: 'income' })).toBe(false)
  })

  it('isPrincipalMoveTx / isFlowTx: tahsilat akış değildir', () => {
    expect(isPrincipalMoveTx(collection)).toBe(true)
    expect(isFlowTx(collection, '2026-12-31')).toBe(false)
    // İkonu kaybolmuş olsa bile debtId yeterlidir
    expect(isFlowTx({ ...collection, icon: undefined }, '2026-12-31')).toBe(false)
  })

  it('calcPeriodFlow: tahsilat gelire yazılmaz', () => {
    const r = calcPeriodFlow([
      collection,
      tx({ type: 'income',  amount: 1000, amountTry: 1000, description: 'Maaş' }),
    ], '2026-01-01', '2026-01-31')
    expect(r).toEqual({ income: 1000, expense: 0, net: 1000 })
  })

  it('kategori dağılımına girmez (ikon düşmüş olsa bile)', () => {
    const m = sumIncomeByKey([{ ...collection, icon: undefined }, tx({ type: 'income', amount: 1000, amountTry: 1000, categoryId: 'c1' })], t => t.categoryId ?? '__none__')
    expect([...m.entries()]).toEqual([['c1', 1000]])
  })

  it('bakiyeyi ise gerçekten artırır', () => {
    expect(computeTransactionEffect({ id: 'a', currency: 'TRY' }, [collection])).toBe(5000)
  })
})

/* Çalışma alanları arası transfer: iki alan da aynı kullanıcının — para yalnız
   kendi cepleri arasında yer değiştirir. Hedef alandaki giriş GELİR, kaynak
   alandaki çıkış GİDER sayılmaz; bakiyeler ise gerçekten değişir. */
describe('çalışma alanları arası transfer akıştan hariç', () => {
  const legs = [
    tx({ type: 'income',  amount: 1500, amountTry: 1500, icon: '⇄', description: 'Ev Kredisi ödemesi', workspaceTransferId: 'w1' }),
    tx({ type: 'expense', amount: 1500, amountTry: 1500, icon: '⇄', description: 'Ev Kredisi ödemesi', workspaceTransferId: 'w1' }),
  ]

  it('isPrincipalMoveTx / isFlowTx: transfer bacakları akış değildir', () => {
    for (const t of legs) {
      expect(isPrincipalMoveTx(t)).toBe(true)
      expect(isFlowTx(t, '2026-12-31')).toBe(false)
    }
  })

  it('calcPeriodFlow: giriş gelire, çıkış gidere yazılmaz', () => {
    const r = calcPeriodFlow([
      ...legs,
      tx({ type: 'income',  amount: 1000, amountTry: 1000, description: 'Maaş' }),
      tx({ type: 'expense', amount: 300,  amountTry: 300,  description: 'Market' }),
    ], '2026-01-01', '2026-01-31')
    expect(r).toEqual({ income: 1000, expense: 300, net: 700 })
  })

  it('bakiyeyi ise gerçekten oynatır', () => {
    const account = { id: 'a', currency: 'TRY' as const }
    expect(computeTransactionEffect(account, [legs[0]])).toBe(1500)
    expect(computeTransactionEffect(account, [legs[1]])).toBe(-1500)
  })
})

describe('yatırım anaparası akıştan hariç, gerçekleşen K/Z dahil', () => {
  it('isInvestmentPrincipalTx: yalnız icon\'lu "… Alımı"/"… Satışı" satırları', () => {
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: '10 AKB Alımı' }))).toBe(true)
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: '10 AKB Satışı' }))).toBe(true)
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: '10 AKB Satışı (maliyet; satış bedeli ₺288.442,11)' }))).toBe(true)
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: '10 AKB Satışı (x) ek' }))).toBe(false)
    // gerçekleşen kâr/zarar anapara DEĞİL — akışta kalmalı
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: 'AKB Satış Kârı' }))).toBe(false)
    expect(isInvestmentPrincipalTx(tx({ icon: 'F', description: 'AKB Satış Zararı' }))).toBe(false)
    // icon yoksa (normal işlem) hiç eşleşmez, açıklaması ne olursa olsun
    expect(isInvestmentPrincipalTx(tx({ description: 'Manuel Alımı' }))).toBe(false)
  })

  it('isRealizedInvestmentPnlTx: yalnız icon\'lu "… Satış Kârı/Zararı" satırları', () => {
    expect(isRealizedInvestmentPnlTx(tx({ icon: 'F', description: 'AKB Satış Kârı' }))).toBe(true)
    expect(isRealizedInvestmentPnlTx(tx({ icon: 'F', description: 'AKB Satış Zararı' }))).toBe(true)
    // anapara hareketi P&L değil
    expect(isRealizedInvestmentPnlTx(tx({ icon: 'F', description: '10 AKB Satışı' }))).toBe(false)
    expect(isRealizedInvestmentPnlTx(tx({ icon: 'F', description: '10 AKB Alımı' }))).toBe(false)
    // stopaj kârın ekidir — aynı kovada (fon-sız akışta kâr çıkıp vergisi kalmasın)
    expect(isRealizedInvestmentPnlTx(tx({ icon: 'F', description: 'AKB Satış Stopajı' }))).toBe(true)
    // icon yoksa eşleşmez (kullanıcının elle yazdığı benzer açıklama)
    expect(isRealizedInvestmentPnlTx(tx({ description: 'Dükkan Satış Kârı' }))).toBe(false)
  })

  it('dashboard fon-sız akış: P&L satırları çıkarılınca gelir/net fon-sız olur', () => {
    // Dashboard "Fon getirileri dahil" KAPALIYKEN uygulanan ön-filtre ile aynı:
    // gerçekleşen "… Satış Kârı/Zararı" satırları akış dışı bırakılır.
    const txs = [
      tx({ type: 'income',  amount: 800,  amountTry: 800,  icon: 'F', description: 'AKB Satış Kârı' }),
      tx({ type: 'expense', amount: 200,  amountTry: 200,  icon: 'F', description: 'THY Satış Zararı' }),
      tx({ type: 'income',  amount: 1000, amountTry: 1000, description: 'Maaş' }),
      tx({ type: 'expense', amount: 300,  amountTry: 300,  description: 'Market' }),
    ]
    const fundFree = txs.filter(t => !isRealizedInvestmentPnlTx(t))
    const r = calcPeriodFlow(fundFree, '2026-01-01', '2026-01-31')
    expect(r.income).toBe(1000)   // yalnız maaş — satış kârı düştü
    expect(r.expense).toBe(300)   // yalnız market — satış zararı düştü
    expect(r.net).toBe(700)
  })

  it('calcPeriodFlow: satış anaparasını atar, satış kârını gelir sayar', () => {
    const txs = [
      tx({ type: 'income',  amount: 5000, amountTry: 5000, icon: 'F', description: '10 AKB Satışı' }),   // anapara → hariç
      tx({ type: 'income',  amount: 800,  amountTry: 800,  icon: 'F', description: 'AKB Satış Kârı' }),  // realize kâr → dahil
      tx({ type: 'expense', amount: 3000, amountTry: 3000, icon: 'F', description: '5 THY Alımı' }),      // alış maliyeti → hariç
      tx({ type: 'expense', amount: 200,  amountTry: 200,  icon: 'F', description: 'THY Satış Zararı' }), // realize zarar → dahil
      tx({ type: 'income',  amount: 1000, amountTry: 1000, description: 'Maaş' }),                        // normal gelir
    ]
    const r = calcPeriodFlow(txs, '2026-01-01', '2026-01-31')
    expect(r.income).toBe(1800)  // 1000 maaş + 800 satış kârı (5000 anapara hariç)
    expect(r.expense).toBe(200)  // sadece satış zararı (3000 alış maliyeti hariç)
    expect(r.net).toBe(1600)
  })
})

describe('isPosted / excludeFuture (pending transactions)', () => {
  it('a transaction dated after asOf is pending; on/before asOf is posted', () => {
    expect(isPosted(tx({ date: '2026-01-16' }), '2026-01-15')).toBe(false)
    expect(isPosted(tx({ date: '2026-01-15' }), '2026-01-15')).toBe(true)
    expect(isPosted(tx({ date: '2026-01-14' }), '2026-01-15')).toBe(true)
  })

  it('tolerates full ISO datetime dates via slice(0,10)', () => {
    expect(isPosted(tx({ date: '2026-02-01T09:30:00.000Z' }), '2026-01-15')).toBe(false)
    expect(isPosted(tx({ date: '2026-01-15T23:59:00.000Z' }), '2026-01-15')).toBe(true)
  })

  it("approval gate: a 'pending' row is NOT posted even when its date has arrived", () => {
    expect(isPosted(tx({ date: '2026-01-10', approvalStatus: 'pending' }), '2026-01-15')).toBe(false)
    expect(isPosted(tx({ date: '2026-01-15', approvalStatus: 'pending' }), '2026-01-15')).toBe(false)
    // approved / legacy (undefined) rows keep the normal date rule
    expect(isPosted(tx({ date: '2026-01-10', approvalStatus: 'approved' }), '2026-01-15')).toBe(true)
    expect(isPosted(tx({ date: '2026-01-10', approvalStatus: null }), '2026-01-15')).toBe(true)
    expect(isPosted(tx({ date: '2026-01-16', approvalStatus: 'approved' }), '2026-01-15')).toBe(false)
  })

  it("taksit satırları onay kapısında beklemez: 'pending' damgalı taksit günü gelince işlenir", () => {
    const inst = { approvalStatus: 'pending' as const, isInstallment: true, installGroupId: 'G' }
    expect(awaitsApproval(tx(inst))).toBe(false)
    expect(awaitsApproval(tx({ approvalStatus: 'pending' }))).toBe(true)
    // Tarihi oluşturulma gününden ÖNCE olan bekleyen satır: damga bir tarih
    // düzeltmesinden kalmış (ileri tarihle girilip geçmişe çekilmiş). Gerçek bir
    // onay bekleyişi değil — veri yazılmadan kapıdan çıkar, bakiyeye girer.
    expect(awaitsApproval(tx({ approvalStatus: 'pending', date: '2026-09-25', createdAt: '2026-10-16T17:55:34.870Z' }))).toBe(false)
    // Gerçekten ileri tarihli kayıt (tarih >= oluşturulma): onay bekler
    expect(awaitsApproval(tx({ approvalStatus: 'pending', date: '2027-01-12', createdAt: '2026-07-20T01:41:15.661Z' }))).toBe(true)
    // createdAt yoksa kural uygulanmaz (eski satırlar)
    expect(awaitsApproval({ approvalStatus: 'pending', date: '2026-09-25' })).toBe(true)
    expect(isPosted(tx({ ...inst, date: '2026-01-10' }), '2026-01-15')).toBe(true)
    expect(isPosted(tx({ ...inst, date: '2026-01-16' }), '2026-01-15')).toBe(false)   // tarih kuralı sürer
    // bayrağı düşmüş grup satırı da installGroupId ile tanınır
    expect(isPosted(tx({ ...inst, isInstallment: false, date: '2026-01-10' }), '2026-01-15')).toBe(true)
  })

  it('excludeFuture drops pending rows regardless of date, legacy rows only when future', () => {
    const txs = [
      tx({ id: 'legacy-past',  date: '2026-01-01' }),
      tx({ id: 'pending-past', date: '2026-01-02', approvalStatus: 'pending' }),
      tx({ id: 'approved',     date: '2026-01-03', approvalStatus: 'approved' }),
    ]
    expect(excludeFuture(txs, '2026-01-15').map(t => t.id)).toEqual(['legacy-past', 'approved'])
  })

  it('excludeFuture drops only future-dated transactions', () => {
    const txs = [
      tx({ id: 'past',   date: '2026-01-01' }),
      tx({ id: 'today',  date: '2026-01-15' }),
      tx({ id: 'future', date: '2026-03-01' }),
    ]
    expect(excludeFuture(txs, '2026-01-15').map(t => t.id)).toEqual(['past', 'today'])
  })

  it('balance effect ignores future transactions once filtered', () => {
    const acc = { id: 'a', currency: 'TRY' } as Account
    const txs = [
      tx({ type: 'income',  amount: 1000, accountId: 'a', date: '2026-01-10' }),
      tx({ type: 'expense', amount: 400,  accountId: 'a', date: '2026-02-20' }), // gelecek
    ]
    expect(computeTransactionEffect(acc, excludeFuture(txs, '2026-01-15'))).toBe(1000)
    expect(computeTransactionEffect(acc, excludeFuture(txs, '2026-02-20'))).toBe(600)
  })
})

describe('computeTransactionEffect (S2 balances)', () => {
  const acc = (id: string, currency: Account['currency']) => ({ id, currency }) as Account

  it('income adds, expense subtracts in the account currency', () => {
    const txs = [tx({ type: 'income', amount: 1000, accountId: 'a' }), tx({ type: 'expense', amount: 250, accountId: 'a' })]
    expect(computeTransactionEffect(acc('a', 'TRY'), txs)).toBe(750)
  })

  it('same-currency transfer moves the raw amount both legs', () => {
    const txs = [tx({ type: 'transfer', amount: 500, accountId: 'a', toAccountId: 'b', currency: 'TRY' })]
    expect(computeTransactionEffect(acc('a', 'TRY'), txs)).toBe(-500)
    expect(computeTransactionEffect(acc('b', 'TRY'), txs)).toBe(500)
  })

  it('cross-currency transfer: source loses native, target gains converted', () => {
    const txs = [tx({ type: 'transfer', amount: 100, currency: 'USD', accountId: 'usd', toAccountId: 'try', amountTry: 3450 })]
    expect(computeTransactionEffect(acc('usd', 'USD'), txs)).toBe(-100)   // native USD out
    expect(computeTransactionEffect(acc('try', 'TRY'), txs)).toBe(3450)   // TRY in
  })
})

describe('sumByType (currency-safe per-type totals)', () => {
  it('TRY-normalizes each type via baseAmount (never adds ₺+$ raw)', () => {
    const r = sumByType([
      tx({ type: 'income',  amount: 1000, amountTry: 1000 }),
      tx({ type: 'income',  amount: 50, currency: 'USD', amountTry: 1725 }),   // 50 * 34.5
      tx({ type: 'expense', amount: 300,  amountTry: 300 }),
      tx({ type: 'expense', amount: 10, currency: 'USD', amountTry: 345 }),    // 10 * 34.5
      tx({ type: 'transfer', amount: 200, amountTry: 200 }),
    ])
    expect(r.income).toBe(2725)
    expect(r.expense).toBe(645)
    expect(r.transfer).toBe(200)
  })

  it('is kuruş-exact (no float drift accumulating many rows)', () => {
    const r = sumByType([
      tx({ type: 'expense', amount: 0.1, amountTry: 0.1 }),
      tx({ type: 'expense', amount: 0.2, amountTry: 0.2 }),
    ])
    expect(r.expense).toBe(0.3)
  })

  it('legacy foreign row (no amountTry) uses the live rate', () => {
    const r = sumByType([tx({ type: 'income', amount: 100, currency: 'USD' })])
    expect(r.income).toBe(3450)
  })
})

describe('sumExpenseByKey (category/tag donut grouping)', () => {
  it('groups expenses by key in TRY, skipping investment-linked & reconciliation', () => {
    const m = sumExpenseByKey([
      tx({ type: 'expense', amount: 100, amountTry: 100, categoryId: 'food' }),
      tx({ type: 'expense', amount: 5, currency: 'USD', amountTry: 172.5, categoryId: 'food' }), // 5*34.5
      tx({ type: 'expense', amount: 40, amountTry: 40, categoryId: 'transport' }),
      tx({ type: 'income',  amount: 999, amountTry: 999, categoryId: 'food' }),                  // not expense
      tx({ type: 'expense', amount: 500, amountTry: 500, categoryId: 'food', icon: 'Au' }),      // investment-linked
      tx({ type: 'expense', amount: 700, amountTry: 700, categoryId: 'food', systemKind: 'reconciliation' }), // ghost
    ], t => t.categoryId ?? '__none__')
    expect(m.get('food')).toBe(272.5)
    expect(m.get('transport')).toBe(40)
    expect(m.size).toBe(2)
  })
})

describe('sumIncomeByKey (income category donut grouping)', () => {
  it('groups income by key in TRY, skipping expense/investment-linked & reconciliation', () => {
    const m = sumIncomeByKey([
      tx({ type: 'income',  amount: 1000, amountTry: 1000, categoryId: 'salary' }),
      tx({ type: 'income',  amount: 5, currency: 'USD', amountTry: 172.5, categoryId: 'salary' }), // 5*34.5
      tx({ type: 'income',  amount: 250, amountTry: 250 }),                                        // uncategorized
      tx({ type: 'expense', amount: 999, amountTry: 999, categoryId: 'salary' }),                  // not income
      tx({ type: 'income',  amount: 500, amountTry: 500, categoryId: 'salary', icon: 'Au' }),       // investment-linked
      tx({ type: 'income',  amount: 700, amountTry: 700, categoryId: 'salary', systemKind: 'reconciliation' }), // ghost
    ], t => t.categoryId ?? '__none__')
    expect(m.get('salary')).toBe(1172.5)
    expect(m.get('__none__')).toBe(250)
    expect(m.size).toBe(2)
  })
})

describe('bütçe devri (rollover)', () => {
  const budget = (o: Partial<Budget> = {}) =>
    ({ id: 'b', categoryId: 'c', amount: 1000, period: 'monthly', rollover: true, alertThreshold: 80, ...o }) as Budget
  const feb = { month: 2, year: 2026 }

  it('önceki ayda harcanmayan tutar bu ayın limitine eklenir', () => {
    const b = enrichBudget(budget(), [
      tx({ amount: 700, amountTry: 700, categoryId: 'c', date: '2026-01-10' }),
      tx({ amount: 900, amountTry: 900, categoryId: 'c', date: '2026-02-10' }),
    ], feb)
    expect(b.carryover).toBe(300)
    expect(b.limit).toBe(1300)
    expect(b.remaining).toBe(400)
    // Yüzde devirli limite göre: 900 / 1300 ≈ %69 → eşik (%80) altında. Devirsiz
    // limitle %90 olur ve 'warning' çıkardı.
    expect(b.percentUsed).toBeCloseTo(69.23, 1)
    expect(b.status).toBe('ok')
  })

  it('devir kapalıysa limit bütçe tutarıdır', () => {
    const b = enrichBudget(budget({ rollover: false }), [
      tx({ amount: 100, amountTry: 100, categoryId: 'c', date: '2026-01-10' }),
    ], feb)
    expect(b.carryover).toBe(0)
    expect(b.limit).toBe(1000)
  })

  it('aşım sonraki aya devretmez', () => {
    const b = enrichBudget(budget(), [
      tx({ amount: 1500, amountTry: 1500, categoryId: 'c', date: '2026-01-10' }),
    ], feb)
    expect(b.carryover).toBe(0)
    expect(b.limit).toBe(1000)
  })

  it('takip başlamadan önceki boş ay devretmez (defterde o aya kadar işlem yok)', () => {
    const b = enrichBudget(budget(), [
      tx({ amount: 200, amountTry: 200, categoryId: 'c', date: '2026-02-03' }),
    ], feb)
    expect(b.carryover).toBe(0)
  })

  it('yalnızca bir ay geriye bakar — birikim zincirlenmez; Ocak → önceki yılın Aralık ayı', () => {
    const txs = [
      tx({ amount: 1, amountTry: 1, categoryId: 'other', date: '2025-11-01' }), // takip Kasım'da başladı
    ]
    // Kasım ve Aralık'ta bütçeye hiç harcama yok: Ocak'a yalnız Aralık'ın 1000'i devreder
    expect(enrichBudget(budget(), txs, { month: 1, year: 2026 }).carryover).toBe(1000)
  })
})

describe('enrich helpers', () => {
  it('budget spent/remaining/status', () => {
    const b = enrichBudget(
      { id: 'b', categoryId: 'c', amount: 1000, period: 'monthly', rollover: false, alertThreshold: 80 } as Budget,
      [tx({ type: 'expense', amount: 600, amountTry: 600, categoryId: 'c' })],
      { month: 1, year: 2026 },
    )
    expect(b.spent).toBe(600)
    expect(b.remaining).toBe(400)
    expect(b.status).toBe('ok')
  })

  it('budget on a parent category includes subcategory spending (transitively)', () => {
    const cat = (o: Partial<Category>): Category => ({
      id: '', name: '', icon: '', color: '', scope: 'expense', isSystem: false, sortOrder: 0, ...o,
    })
    const categories = [
      cat({ id: 'shopping' }),
      cat({ id: 'clothing', parentId: 'shopping' }),
      cat({ id: 'shoes', parentId: 'clothing' }), // level 2
      cat({ id: 'unrelated' }),
    ]
    expect([...expandCategoryIds(['shopping'], categories)].sort())
      .toEqual(['clothing', 'shoes', 'shopping'])

    const b = enrichBudget(
      { id: 'b', categoryId: 'shopping', amount: 1000, period: 'monthly', rollover: false, alertThreshold: 80 } as Budget,
      [
        tx({ type: 'expense', amount: 100, amountTry: 100, categoryId: 'shopping' }),
        tx({ type: 'expense', amount: 200, amountTry: 200, categoryId: 'clothing' }),
        tx({ type: 'expense', amount: 50,  amountTry: 50,  categoryId: 'shoes' }),
        tx({ type: 'expense', amount: 999, amountTry: 999, categoryId: 'unrelated' }),
      ],
      { month: 1, year: 2026 },
      categories,
    )
    expect(b.spent).toBe(350)
  })

  it('debt remaining floors at 0 and progress caps at 100', () => {
    const d = enrichDebt({ totalAmount: 1000, paidAmount: 1200 } as Debt)
    expect(d.remainingAmount).toBe(0)
    expect(d.progressPercent).toBe(100)
  })
})

/* Net değer = varlıklar − KALAN BORÇ. Bugünkü kalan kesin; geçmiş noktalar
   bugünden geriye yürünerek bulunur (o tarihten sonraki ödemeler geri eklenir,
   borç startDate'inden önce sayılmaz). */
describe('borç yükümlülüğü (net değer)', () => {
  const debt = (o: Partial<Debt>): Debt => ({
    id: 'd1', name: 'Kredi', type: 'bank_loan', direction: 'owe',
    totalAmount: 1000, paidAmount: 0, startDate: '2026-01-10',
    isSettled: false, createdAt: '2026-01-10', ...o,
  })

  it('kapatılmış borç yükümlülük değildir, ama geçmişte açıktı', () => {
    // isSettled elle de işaretlenebilir (paid < total): bugün 0 sayılır…
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 400, isSettled: true })]
    expect(calcDebtBurden(debts)).toBe(0)
    // …ama 400'lük ödemenin YAPILMADIĞI bir tarihte 400 borç vardı.
    const txs = [tx({ id: 'p1', type: 'transfer', amount: 400, amountTry: 400, date: '2026-01-20', debtId: 'd1' })]
    expect(buildDebtBurdenSeries(debts, txs, ['2026-01-15', '2026-01-25'])).toEqual([400, 0])
  })

  it('calcDebtBurden: yalnız "owe" borçların kalanı; alacaklar sayılmaz', () => {
    expect(calcDebtBurden([
      debt({ id: 'a', totalAmount: 1000, paidAmount: 300 }),           // 700
      debt({ id: 'b', totalAmount: 500,  paidAmount: 500, isSettled: true }), // 0
      debt({ id: 'c', totalAmount: 900,  paidAmount: 1200 }),          // taban 0
      debt({ id: 'd', direction: 'owed', totalAmount: 400 }),          // alacak → hariç
    ])).toBe(700)
  })

  it('buildDebtBurdenSeries: ödemeler geri eklenir, doğum öncesi sıfır', () => {
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 300, startDate: '2026-01-10' })]
    const txs = [tx({ id: 'p1', type: 'transfer', amount: 300, amountTry: 300, date: '2026-01-20', debtId: 'd1' })]
    // 05 Oca: borç henüz doğmamış · 15 Oca: ödeme yapılmamıştı → 1000 · 25 Oca: 700
    expect(buildDebtBurdenSeries(debts, txs, ['2026-01-05', '2026-01-15', '2026-01-25']))
      .toEqual([0, 1000, 700])
  })

  it('buildDebtBurdenSeries: totalAmount üstünü aşmaz (elle "Ödenen" düzeltmesi)', () => {
    // paidAmount 800 ama karşılığında yalnız 300'lük işlem var → geriye yürüyüşte
    // 200 + 300 = 500 çıkar; tavan totalAmount olduğundan aşım yaşanmaz.
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 800 })]
    const txs = [tx({ id: 'p1', type: 'transfer', amount: 900, amountTry: 900, date: '2026-01-20', debtId: 'd1' })]
    expect(buildDebtBurdenSeries(debts, txs, ['2026-01-15'])).toEqual([1000])
  })

  it('calcDebtBurdenAsOf: tek tarih için aynı kuralı verir', () => {
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 300 })]
    const txs = [tx({ id: 'p1', type: 'transfer', amount: 300, amountTry: 300, date: '2026-01-20', debtId: 'd1' })]
    expect(calcDebtBurdenAsOf(debts, txs, '2026-01-15')).toBe(1000)
    expect(calcDebtBurdenAsOf(debts, txs, '2026-01-25')).toBe(700)
  })

  it('calcDebtBurdenAsOf: kesimden SONRAKİ ödemeyi görmesi için bugüne kadarki satırları ister', () => {
    // Dashboard/kenar çubuğu eskiden yalnız kesime kadarki satırları veriyordu:
    // bu ayki ödeme görünmüyor, geçen ayın borcu bugünkü kalan sanılıyordu.
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 300 })]
    const pay = tx({ id: 'p1', type: 'transfer', amount: 300, amountTry: 300, date: '2026-02-05', debtId: 'd1' })
    expect(calcDebtBurdenAsOf(debts, [pay], '2026-01-31')).toBe(1000)
    expect(calcDebtBurdenAsOf(debts, [], '2026-01-31')).toBe(700)   // eski (yanlış) çağrı
  })

  it('borç, ilk taksitte değil paranın hesaba girdiği gün (borrowDate) doğar', () => {
    // Denetim senaryosu: bugün (10 Ara) 100.000 ₺ kredi, ilk taksit 10 Ocak.
    // Başlık borcu 100.000 sayarken grafiğin bugünkü noktası 0 sayıyordu.
    const debts = [debt({ id: 'd1', totalAmount: 100000, paidAmount: 0, borrowDate: '2026-12-10', startDate: '2027-01-10' })]
    expect(buildDebtBurdenSeries(debts, [], ['2026-12-09', '2026-12-10'])).toEqual([0, 100000])
    expect(calcDebtBurdenAsOf(debts, [], '2026-12-10')).toBe(calcDebtBurden(debts))
  })

  it('borrowDate yoksa anapara satırının tarihi, o da yoksa startDate', () => {
    const legacy = debt({ id: 'd1', name: 'Kredi', startDate: '2026-02-10' })
    const linked = tx({ id: 'pr', type: 'income', icon: '🏦', amount: 1000, date: '2026-01-12', description: 'Başka ad', debtPrincipalId: 'd1' })
    expect(debtBirthDate(legacy, [linked])).toBe('2026-01-12')
    // Alan eklenmeden önceki satır: açıklama + ikon eşleşmesi (tek aday)
    const byName = tx({ id: 'pr2', type: 'income', icon: '🏦', amount: 1000, date: '2026-01-14', description: 'Kredi — borç girişi' })
    expect(debtBirthDate(legacy, [byName])).toBe('2026-01-14')
    expect(debtBirthDate(legacy, [])).toBe('2026-02-10')
    expect(debtBirthDate({ ...legacy, borrowDate: '2026-01-05' }, [linked])).toBe('2026-01-05')
    // Yürüyüş de aynı tarihi kullanır: 13 Ocak'ta borç vardı
    expect(buildDebtBurdenSeries([legacy], [linked], ['2026-01-11', '2026-01-13'])).toEqual([0, 1000])
  })

  it('borç ödemesi net değeri OYNATMAZ: nakit ve yükümlülük aynı tutarda düşer', () => {
    const debts = [debt({ id: 'd1', totalAmount: 1000, paidAmount: 300 })]
    const pay = tx({ id: 'p1', type: 'transfer', amount: 300, amountTry: 300, date: '2026-01-20', debtId: 'd1', accountId: 'a' })
    const account = { id: 'a', currency: 'TRY' as const, initialBalance: 5000 }
    const series = buildDebtBurdenSeries(debts, [pay], ['2026-01-15', '2026-01-25'])
    // 15 Oca: nakit 5000 (ödeme henüz yok) − borç 1000 = 4000
    // 25 Oca: nakit 4700 (ödeme çıktı)     − borç  700 = 4000
    const cashBefore = account.initialBalance
    const cashAfter  = account.initialBalance + computeTransactionEffect(account, [pay])
    expect(cashBefore - series[0]).toBe(cashAfter - series[1])
  })
})

/* Net varlık geri yürüyüşünün ortak kuralı (ana sayfa grafiği, Raporlar trendi,
   İstatistikler, Tahmin geçmişi). Borç ödemesi hedefsiz bir transferdir; hesap
   bakiyesini düşürdüğü için yürüyüş onu geri eklemek zorunda — eskiden transferler
   toptan atlanıyor, ödeme gününde sahte bir sıçrama oluşuyordu. */
describe('netWorthDelta / calcNetWorthDelta — net varlık yürüyüşü', () => {
  it('borç ödemesi (debtId, toAccountId yok) para çıkışıdır', () => {
    const pay = tx({ type: 'transfer', amount: 1000, amountTry: 1000, debtId: 'd1', accountId: 'a' })
    expect(netWorthDelta(pay)).toBe(-1000)
  })

  it('kendi hesapları arası transfer net sıfır; gelir +, gider −', () => {
    expect(netWorthDelta(tx({ type: 'transfer', amount: 500, toAccountId: 'b' }))).toBe(0)
    expect(netWorthDelta(tx({ type: 'income', amount: 200 }))).toBe(200)
    expect(netWorthDelta(tx({ type: 'expense', amount: 80 }))).toBe(-80)
  })

  it('tek hesap kapsamı: yalnız o hesabın bacağı sayılır', () => {
    const only = (id: string) => id === 'a'
    expect(netWorthDelta(tx({ type: 'transfer', amount: 500, accountId: 'a', toAccountId: 'b' }), only)).toBe(-500)
    expect(netWorthDelta(tx({ type: 'transfer', amount: 500, accountId: 'b', toAccountId: 'a' }), only)).toBe(500)
    expect(netWorthDelta(tx({ type: 'expense', amount: 80, accountId: 'b' }), only)).toBe(0)
  })

  it('denetim senaryosu: ödeme gününde net varlık sıçramaz', () => {
    // Vadesiz 10.000 → 5 Ara'da 1.000 kredi ödemesi → bugün 9.000; kalan kredi 5.000.
    const debts: Debt[] = [{
      id: 'd1', name: 'Kredi', type: 'bank_loan', direction: 'owe', totalAmount: 6000,
      paidAmount: 1000, startDate: '2026-11-01', isSettled: false, createdAt: '2026-11-01',
    }]
    const pay = tx({ type: 'transfer', amount: 1000, amountTry: 1000, date: '2026-12-05', debtId: 'd1', accountId: 'a' })
    const days = ['2026-12-04', '2026-12-05']
    const burden = buildDebtBurdenSeries(debts, [pay], days)
    const cashToday = 9000
    const cashOn4th = cashToday - calcNetWorthDelta([pay])     // 5 Ara'nın hareketi geri alınır
    expect(cashOn4th).toBe(10000)
    expect(cashOn4th - burden[0]).toBe(cashToday - burden[1])  // ikisi de 4.000 değil, 4.000 = 4.000
    expect(cashToday - burden[1]).toBe(4000)
  })

  it('kuruş-exact toplar', () => {
    const txs = [tx({ type: 'income', amount: 0.1 }), tx({ type: 'income', amount: 0.2 }), tx({ type: 'expense', amount: 0.3 })]
    expect(calcNetWorthDelta(txs)).toBe(0)
  })
})

/* Bütçe harcaması bir AKIŞ metriğidir → isFlowTx ile aynı kapsam. Onay bekleyen
   (approvalStatus:'pending') veya tarihi gelmemiş satırlar hiçbir bakiyeyi
   etkilemediği gibi bütçe çubuğunu da doldurmamalı. Eskiden calcBudgetSpent
   yalnız tür+tarih bakıyordu: iki bekleyen gider bütçeyi onay verilmeden
   'exceeded' yapabiliyordu. */
describe('calcBudgetSpent — approval gate (isFlowTx ile aynı kapsam)', () => {
  const budget = {
    id: 'b', categoryId: 'market', amount: 2000, period: 'monthly',
    month: 1, year: 2026, rollover: false, alertThreshold: 80,
  } as Budget
  const inMonth = (o: Partial<Transaction>) =>
    tx({ type: 'expense', categoryId: 'market', date: '2026-01-20', ...o })

  it('excludes a PENDING row awaiting approval', () => {
    const pending = inMonth({ amount: 1000, amountTry: 1000, approvalStatus: 'pending' })
    expect(isPosted(pending)).toBe(false)
    expect(calcBudgetSpent(budget, [pending], { month: 1, year: 2026 }, [])).toBe(0)
  })

  it('two pending rows can no longer mark a budget exceeded', () => {
    const e = enrichBudget(budget, [
      inMonth({ amount: 1000, amountTry: 1000, approvalStatus: 'pending' }),
      inMonth({ amount: 1000, amountTry: 1000, approvalStatus: 'pending' }),
    ], { month: 1, year: 2026 }, [])
    expect(e.spent).toBe(0)
    expect(e.status).toBe('ok')
  })

  it('counts an approved row and a legacy row with no approvalStatus', () => {
    const spent = calcBudgetSpent(budget, [
      inMonth({ amount: 300, amountTry: 300, approvalStatus: 'approved' }),
      inMonth({ amount: 200, amountTry: 200 }),                     // legacy → auto-post
      inMonth({ amount: -50, amountTry: -50 }),                     // iade netlenir
    ], { month: 1, year: 2026 }, [])
    expect(spent).toBe(450)
  })

  it('still excludes a future-dated row even once approved', () => {
    const future = inMonth({ amount: 500, amountTry: 500, date: '2099-01-05', approvalStatus: 'approved' })
    const b = { ...budget, month: 1, year: 2099 } as Budget
    expect(calcBudgetSpent(b, [future], { month: 1, year: 2099 }, [])).toBe(0)
  })
})

/* Çoklu kategori: bölünmüş bir işlem, bütçeye yalnızca O KATEGORİYE düşen payı
   kadar yazmalı. Eskiden bütçe tx.categoryId'ye bakıyordu; bölünmüş satırın
   tamamı baskın kategorinin bütçesine yazılır, diğer kategoriler hiç görmezdi. */
describe('calcBudgetSpent — kategori payları', () => {
  const budget = (categoryId: string) => ({
    id: 'b', categoryId, amount: 2000, period: 'monthly',
    month: 1, year: 2026, rollover: false, alertThreshold: 80,
  } as Budget)
  const split = tx({
    type: 'expense', date: '2026-01-20', amount: 1000, amountTry: 1000,
    categoryId: 'market',                       // baskın pay
    categorySplits: [
      { categoryId: 'market',   amount: 700 },
      { categoryId: 'temizlik', amount: 300 },
    ],
  })

  it('baskın kategorinin bütçesine yalnızca kendi payı yazılır', () => {
    expect(calcBudgetSpent(budget('market'), [split], { month: 1, year: 2026 }, [])).toBe(700)
  })

  it('ikincil kategorinin bütçesi de payını görür', () => {
    expect(calcBudgetSpent(budget('temizlik'), [split], { month: 1, year: 2026 }, [])).toBe(300)
  })

  it('paylar toplamı işlemin tamamını aşmaz', () => {
    const market   = calcBudgetSpent(budget('market'),   [split], { month: 1, year: 2026 }, [])
    const temizlik = calcBudgetSpent(budget('temizlik'), [split], { month: 1, year: 2026 }, [])
    expect(market + temizlik).toBe(1000)
  })

  it('onay bekleyen bölünmüş satır hiçbir bütçeye yazılmaz', () => {
    const pending = { ...split, approvalStatus: 'pending' as const }
    expect(calcBudgetSpent(budget('market'),   [pending], { month: 1, year: 2026 }, [])).toBe(0)
    expect(calcBudgetSpent(budget('temizlik'), [pending], { month: 1, year: 2026 }, [])).toBe(0)
  })
})

/* Kategori donut'u da paylara açılır: bölünmüş satır iki dilime dağılır ve
   toplam değişmez. */
describe('sumExpenseByKey — kategori payları', () => {
  it('bölünmüş satırı kategorilere dağıtır, toplamı korur', () => {
    const split = tx({
      type: 'expense', amount: 1000, amountTry: 1000, categoryId: 'a',
      categorySplits: [{ categoryId: 'a', amount: 600 }, { categoryId: 'b', amount: 400 }],
    })
    const map = sumExpenseByKey([split], t => t.categoryId ?? '__none__')
    expect(map.get('a')).toBe(600)
    expect(map.get('b')).toBe(400)
  })

  it('etikete göre gruplarken bölme toplamı değiştirmez', () => {
    const split = tx({
      type: 'expense', amount: 1000, amountTry: 1000, categoryId: 'a', tags: ['fiş'],
      categorySplits: [{ categoryId: 'a', amount: 600 }, { categoryId: 'b', amount: 400 }],
    })
    const map = sumExpenseByKey([split], t => t.tags?.[0] ?? '__none__')
    expect(map.get('fiş')).toBe(1000)
  })
})

/* Bir transferin HEDEF hesabı, kaynak kadar "o hesabın işlemi"dir —
   computeTransactionEffect iki bakiyeyi de oynatır. Hesap detayı, arama ve
   raporlar bu kuralı zaten paylaşıyordu; işlemler sayfasının hesap filtresi
   yalnız accountId'ye bakıp gelen transferleri gizliyordu. */
describe('txTouchesAccount — transferin iki bacağı da sayılır', () => {
  const transfer = tx({ type: 'transfer', amount: 500, accountId: 'A', toAccountId: 'B' })

  it('matches the source leg', () => expect(txTouchesAccount(transfer, 'A')).toBe(true))
  it('matches the target leg', () => expect(txTouchesAccount(transfer, 'B')).toBe(true))
  it('rejects an unrelated account', () => expect(txTouchesAccount(transfer, 'C')).toBe(false))

  it('a plain expense matches only its own account', () => {
    const spend = tx({ type: 'expense', amount: 100, accountId: 'A' })
    expect(txTouchesAccount(spend, 'A')).toBe(true)
    expect(txTouchesAccount(spend, 'B')).toBe(false)
  })

  it('agrees with computeTransactionEffect on which balances move', () => {
    const acct = (id: string) => ({ id, currency: 'TRY' as const })
    for (const id of ['A', 'B']) {
      expect(txTouchesAccount(transfer, id)).toBe(true)
      expect(computeTransactionEffect(acct(id), [transfer])).not.toBe(0)
    }
    expect(txTouchesAccount(transfer, 'C')).toBe(false)
    expect(computeTransactionEffect(acct('C'), [transfer])).toBe(0)
  })
})
