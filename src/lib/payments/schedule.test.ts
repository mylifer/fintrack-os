import { describe, it, expect } from 'vitest'
import type { Account, Debt, PaymentOccurrence, PaymentPlan, Transaction } from '@/types'
import {
  buildSchedule, buildTargets, countPaymentAlerts, defaultDueDate, dueDateFor, estimateStatement, monthKeys, occurrenceIdFor, planIdFor,
  shiftMonth, statementWindow, summarizeRows,
} from './schedule'

/* ────────────────────────────────────────────────────────────────────────
   Ödeme takibi çizelgesi

   Kritik değişmezler: (1) kartta kullanıcının vermediği gün/tutar VARSAYILMAZ —
   ödeme günü girilmemiş kart satır üretmez, tutarı girilmemiş ay "tutar yok"
   olur; (2) ödeme penceresine düşen işlem o ayı ödendi sayar ama başka ayı
   saymaz; (3) takip başlangıcından önce yanlış "gecikti" alarmı çıkmaz;
   (4) borç kalan tutarı tükenince aylar biter.
──────────────────────────────────────────────────────────────────────── */

const TODAY = '2026-10-05'

function card(p: Partial<Account> = {}): Account {
  return {
    id: 'card1', name: 'Bonus', type: 'credit_card', currency: 'TRY', balance: -12_000, initialBalance: 0,
    color: '#10b981', isArchived: false, createdAt: '2026-01-01T00:00:00.000Z',
    creditLimit: 50_000, statementDay: 28, dueDay: 10, ...p,
  }
}

function debt(p: Partial<Debt> = {}): Debt {
  return {
    id: 'debt1', name: 'Araba Kredisi', type: 'bank_loan', direction: 'owe', totalAmount: 30_000,
    paidAmount: 0, startDate: '2026-09-15', monthlyPayment: 5_000, totalInstallments: 6,
    accountId: 'chk', isSettled: false, createdAt: '2026-09-01T00:00:00.000Z', ...p,
  }
}

function tx(p: Partial<Transaction> & Pick<Transaction, 'id' | 'date' | 'amount'>): Transaction {
  return {
    type: 'expense', currency: 'TRY', accountId: 'chk', description: 'x', isInstallment: false,
    createdAt: '2026-01-01', updatedAt: '2026-01-01', ...p,
  }
}

const cardPayment = (id: string, date: string, amount: number) =>
  tx({ id, date, amount, type: 'transfer', accountId: 'chk', toAccountId: 'card1' })

function occ(p: Partial<PaymentOccurrence> & Pick<PaymentOccurrence, 'targetKind' | 'targetId' | 'month'>): PaymentOccurrence {
  return { id: occurrenceIdFor(p.targetKind, p.targetId, p.month), createdAt: '2026-10-01', updatedAt: '2026-10-01', ...p }
}

function plan(p: Partial<PaymentPlan> & Pick<PaymentPlan, 'targetKind' | 'targetId'>): PaymentPlan {
  return { id: planIdFor(p.targetKind, p.targetId), isActive: true, createdAt: '2026-10-01', updatedAt: '2026-10-01', ...p }
}

/** Ödeme günü 10 olarak kurulmuş kart planı (kartın varsayılan kurulumu). */
const cardPlan = (p: Partial<PaymentPlan> = {}) => plan({ targetKind: 'card', targetId: 'card1', dayOfMonth: 10, ...p })

function schedule(opts: {
  accounts?: Account[]
  debts?: Debt[]
  plans?: PaymentPlan[]
  transactions?: Transaction[]
  occurrences?: PaymentOccurrence[]
  from: string
  to?: string
}) {
  const targets = buildTargets({ accounts: opts.accounts ?? [], debts: opts.debts ?? [], plans: opts.plans ?? [] })
  return buildSchedule({
    targets,
    occurrences: opts.occurrences ?? [],
    transactions: opts.transactions ?? [],
    from: opts.from,
    to: opts.to ?? opts.from,
    todayStr: TODAY,
  })
}

describe('ay yardımcıları', () => {
  it('yıl sınırında ay kaydırır', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-10', -13)).toBe('2025-09')
  })

  it('ay aralığını iki uç dahil üretir', () => {
    expect(monthKeys('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect(monthKeys('2026-11', '2026-10')).toEqual([])
  })

  it('vade gününü kısa aylarda ay sonuna sıkıştırır', () => {
    expect(dueDateFor('2026-02', 31)).toBe('2026-02-28')
    expect(dueDateFor('2028-02', 30)).toBe('2028-02-29')
    expect(dueDateFor('2026-09', 31)).toBe('2026-09-30')
    expect(dueDateFor('2026-10', 5)).toBe('2026-10-05')
  })
})

describe('buildTargets', () => {
  it('yalnız arşivlenmemiş kredi kartlarını ve ödenecek borçları alır', () => {
    const targets = buildTargets({
      accounts: [card(), card({ id: 'old', isArchived: true }), card({ id: 'chk', type: 'checking' })],
      debts: [debt(), debt({ id: 'lent', direction: 'owed' })],
      plans: [],
    })
    expect(targets.map(t => t.key)).toEqual(['card:card1', 'debt:debt1'])
  })

  it('kartta dueDay\'i KULLANMAZ: plan günü yoksa kurulum bekler, tutar boştur', () => {
    const [t] = buildTargets({ accounts: [card({ dueDay: 10 })], debts: [], plans: [] })
    expect(t.dayOfMonth).toBeNull()
    expect(t.needsSetup).toBe(true)
    expect(t.defaultAmount).toBeNull()
    expect(t.outstanding).toBe(12_000)
    expect(t.startMonth).toBe('2026-09') // TRACKING_EPOCH, kart daha eski
  })

  it('borçta tutar/hesap/gün/bitiş ayını borcun alanlarından türetir', () => {
    const [t] = buildTargets({ accounts: [], debts: [debt()], plans: [] })
    expect(t.defaultAmount).toBe(5_000)
    expect(t.defaultAmountSource).toBe('derived')
    expect(t.defaultFromAccountId).toBe('chk')
    expect(t.dayOfMonth).toBe(15)
    expect(t.needsSetup).toBe(false)
    expect(t.endMonth).toBe('2027-02')
  })

  /* Ödeme denetimi #7: kart 10 Aralık'ta eklenince 4 Aralık son ödemesi anında
     "Gecikti" oluyordu; ayrıca ay UTC damgasından okunuyordu. */
  it('kart takibi eklenme gününden sonraki ilk son ödemenin ayından başlar', () => {
    const late = card({ createdAt: '2026-12-10T07:00:00.000Z', statementDay: 24 })
    const [t] = buildTargets({ accounts: [late], debts: [], plans: [cardPlan({ dayOfMonth: 4 })] })
    expect(t.startMonth).toBe('2027-01')
    const rows = buildSchedule({ targets: [t], occurrences: [], transactions: [], from: '2026-12', to: '2027-01', todayStr: '2026-12-10' })
    expect(rows.map(r => [r.month, r.timing])).toEqual([['2027-01', 'later']])
  })

  it('eklendiği ayın son ödemesi henüz gelmediyse o aydan başlar', () => {
    const late = card({ createdAt: '2026-12-02T07:00:00.000Z', statementDay: 24 })
    const [t] = buildTargets({ accounts: [late], debts: [], plans: [cardPlan({ dayOfMonth: 4 })] })
    expect(t.startMonth).toBe('2026-12')
  })

  it('son ödemesi önceki takvim ayına düşen döngüde ayı doğru seçer (kesim 21 + 10)', () => {
    // "2027-01" döngüsünün son ödemesi 31 Aralık; 20 Aralık'ta eklenen kart onu takip eder
    const late = card({ createdAt: '2026-12-20T07:00:00.000Z', statementDay: 21, dueGapDays: 10 })
    const [t] = buildTargets({ accounts: [late], debts: [], plans: [cardPlan({ dayOfMonth: 31 })] })
    expect(t.startMonth).toBe('2027-01')
  })

  it('ödeme günü girilmemiş kartta eklendiği ay; eski kartta TRACKING_EPOCH', () => {
    const late = card({ createdAt: '2026-12-10T07:00:00.000Z' })
    expect(buildTargets({ accounts: [late], debts: [], plans: [] })[0].startMonth).toBe('2026-12')
    expect(buildTargets({ accounts: [card()], debts: [], plans: [cardPlan()] })[0].startMonth).toBe('2026-09')
  })

  it('eklenme ayı yerel güne göre okunur (UTC gece yarısı kayması yok)', () => {
    const prevTz = process.env.TZ
    process.env.TZ = 'Europe/Istanbul'
    try {
      // Yerel 1 Aralık 01:30 = UTC 30 Kasım 22:30
      const late = card({ createdAt: '2026-11-30T22:30:00.000Z' })
      expect(buildTargets({ accounts: [late], debts: [], plans: [] })[0].startMonth).toBe('2026-12')
      const [t] = buildTargets({ accounts: [late], debts: [], plans: [cardPlan({ dayOfMonth: 4 })] })
      expect(t.startMonth).toBe('2026-12')
    } finally {
      process.env.TZ = prevTz
    }
  })

  it('plan varsayılanları uygular', () => {
    const [t] = buildTargets({
      accounts: [card()],
      debts: [],
      plans: [cardPlan({ amount: 7_500, dayOfMonth: 3, fromAccountId: 'sav', startMonth: '2026-06', isActive: false })],
    })
    expect(t.defaultAmount).toBe(7_500)
    expect(t.defaultAmountSource).toBe('plan')
    expect(t.dayOfMonth).toBe(3)
    expect(t.needsSetup).toBe(false)
    expect(t.defaultFromAccountId).toBe('sav')
    expect(t.startMonth).toBe('2026-06')
    expect(t.isActive).toBe(false)
  })
})

describe('uygulamadaki kart harcamaları (kısayol)', () => {
  it('vadeden önceki son kesimde kapanan dönemi seçer', () => {
    expect(statementWindow({ statementDay: 28 }, '2026-10-10')).toEqual({ from: '2026-08-29', to: '2026-09-28' })
    expect(statementWindow({ statementDay: 5 }, '2026-10-10')).toEqual({ from: '2026-09-06', to: '2026-10-05' })
    expect(statementWindow({ statementDay: 31 }, '2026-10-10')).toEqual({ from: '2026-09-01', to: '2026-09-30' })
    expect(statementWindow({}, '2026-10-10')).toEqual({ from: '2026-09-01', to: '2026-09-30' })
  })

  it('dönem harcamasını toplar; karta yapılan ödemeyi ve dönem dışını saymaz', () => {
    const txs = [
      tx({ id: 'a', date: '2026-09-02', amount: 1_000, accountId: 'card1' }),
      tx({ id: 'b', date: '2026-09-20', amount: 200, accountId: 'card1', type: 'income' }),
      tx({ id: 'c', date: '2026-09-10', amount: 5_000, accountId: 'chk', type: 'transfer', toAccountId: 'card1' }),
      tx({ id: 'd', date: '2026-09-29', amount: 900, accountId: 'card1' }),
      tx({ id: 'e', date: '2026-09-15', amount: 300, accountId: 'card1', systemKind: 'reconciliation' }),
    ]
    expect(estimateStatement(card(), '2026-10-10', txs)).toBe(800)
  })

  it('karta gelir olarak işlenmiş "Kredi Kartı Ödemesi"ni harcamadan düşmez (buildCardStatements ile aynı)', () => {
    const txs = [
      tx({ id: 'a', date: '2026-09-02', amount: 1_000, accountId: 'card1' }),
      tx({ id: 'b', date: '2026-09-12', amount: 500, accountId: 'card1' }),
      // Önceki ekstrenin ödemesi kartın kendisine gelir olarak girilmiş
      tx({ id: 'p', date: '2026-09-08', amount: 1_200, accountId: 'card1', type: 'income', description: 'Kredi Kartı Ödemesi' }),
    ]
    expect(estimateStatement(card(), '2026-10-10', txs)).toBe(1_500)
  })

  it('onay bekleyen ve tarihi gelmemiş satırları saymaz (isPosted — buildCardStatements ile aynı)', () => {
    const txs = [
      tx({ id: 'a', date: '2026-09-02', amount: 1_000, accountId: 'card1' }),
      tx({ id: 'b', date: '2026-09-12', amount: 400, accountId: 'card1', approvalStatus: 'pending' }),
      tx({ id: 'c', date: '2026-09-20', amount: 700, accountId: 'card1' }),
    ]
    expect(estimateStatement(card(), '2026-10-10', txs, undefined, TODAY)).toBe(1_700)
    // Bugün dönem içindeyse sonraki tarihli satır henüz işlenmemiştir
    expect(estimateStatement(card(), '2026-10-10', txs, undefined, '2026-09-15')).toBe(1_000)
  })
})

describe('defaultDueDate', () => {
  it('kartta varsayılan tarih kart döngüsünden — tatil kaydırması dahil, satırla aynı', () => {
    // Kesim 15 + son ödeme 25 (fark 10); 25 Ekim 2026 Pazar → 26 Ekim
    const accounts = [card({ statementDay: 15 })]
    const plans = [cardPlan({ dayOfMonth: 25 })]
    const [target] = buildTargets({ accounts, debts: [], plans })
    const [row] = schedule({ accounts, plans, from: '2026-10' })
    expect(row.dueDate).toBe('2026-10-26')
    expect(defaultDueDate(target, '2026-10', 25)).toBe('2026-10-26')
  })

  it('aya özel son ödeme girilmiş olsa da varsayılanı verir', () => {
    const accounts = [card({ statementDay: 15 })]
    const plans = [cardPlan({ dayOfMonth: 25 })]
    const [target] = buildTargets({ accounts, debts: [], plans })
    const [row] = schedule({
      accounts, plans, from: '2026-10',
      occurrences: [occ({ targetKind: 'card', targetId: 'card1', month: '2026-10', dueDate: '2026-10-20' })],
    })
    expect(row.dueDate).toBe('2026-10-20')
    expect(defaultDueDate(target, '2026-10', 20)).toBe('2026-10-26')
  })

  it('borçta plandaki gün', () => {
    const [target] = buildTargets({ accounts: [], debts: [debt()], plans: [plan({ targetKind: 'debt', targetId: 'debt1', dayOfMonth: 31 })] })
    expect(defaultDueDate(target, '2026-09', 1)).toBe('2026-09-30')
  })
})

describe('buildSchedule — kart', () => {
  const charge = tx({ id: 'ch', date: '2026-09-05', amount: 3_000, accountId: 'card1' })

  it('ödeme günü girilmemiş kart hiç satır üretmez (gecikme/toplam yok)', () => {
    expect(schedule({ accounts: [card()], transactions: [charge], from: '2026-09', to: '2026-12' })).toEqual([])
  })

  it('günü girilmiş, tutarı girilmemiş kart "tutar yok" açık satır üretir — harcamalardan tahmin YAPMAZ', () => {
    const [row] = schedule({ accounts: [card()], plans: [cardPlan()], transactions: [charge], from: '2026-10' })
    // Son ödeme günü 10; 10 Ekim 2026 Cumartesi → bankalar gibi ilk iş günü 12 Ekim
    expect(row.dueDate).toBe('2026-10-12')
    expect(row.amount).toBeNull()
    expect(row.amountSource).toBeNull()
    expect(row.state).toBe('open')
    expect(row.timing).toBe('soon')
    expect(row.daysLeft).toBe(7)
    expect(row.remaining).toBe(0)
    expect(row.occurrence).toBeNull()
  })

  it('pencereye düşen karta transferi ödendi sayar', () => {
    const [row] = schedule({ accounts: [card()], plans: [cardPlan()], transactions: [charge, cardPayment('p1', '2026-10-03', 3_000)], from: '2026-10' })
    expect(row.state).toBe('paid')
    expect(row.paidVia).toBe('detected')
    expect(row.transactionIds).toEqual(['p1'])
    expect(row.timing).toBe('done')
  })

  it('girilen tutardan eksik ödemeyi kısmi sayar ve kalanı hesaplar', () => {
    const [row] = schedule({ accounts: [card()], plans: [cardPlan({ amount: 3_000 })], transactions: [cardPayment('p1', '2026-10-01', 1_000)], from: '2026-10' })
    expect(row.state).toBe('partial')
    expect(row.remaining).toBe(2_000)
  })

  it('ödemeyi yalnız kendi penceresindeki aya yazar', () => {
    // Eylül penceresi (17 Ağu, 17 Eyl]; 16 Eylül'deki ödeme Ekim'i ödemez.
    const rows = schedule({
      accounts: [card()],
      plans: [cardPlan({ amount: 2_000 })],
      transactions: [cardPayment('p1', '2026-09-16', 2_000)],
      from: '2026-09',
      to: '2026-10',
    })
    expect(rows.map(r => [r.month, r.state])).toEqual([['2026-09', 'paid'], ['2026-10', 'open']])
  })

  it('onay bekleyen ileri tarihli transferi ödeme saymaz', () => {
    const pending = { ...cardPayment('p1', '2026-10-08', 3_000), approvalStatus: 'pending' as const }
    const [row] = schedule({ accounts: [card()], plans: [cardPlan({ amount: 3_000 })], transactions: [pending], from: '2026-10' })
    expect(row.state).toBe('open')
  })

  it('elle bağlanmış işlem başka ayda tespit edilmez', () => {
    const rows = schedule({
      accounts: [card()],
      plans: [cardPlan({ amount: 2_000 })],
      transactions: [cardPayment('p1', '2026-11-12', 2_000)],
      occurrences: [occ({ targetKind: 'card', targetId: 'card1', month: '2026-10', status: 'paid', paidAmount: 2_000, transactionId: 'p1' })],
      from: '2026-10',
      to: '2026-11',
    })
    expect(rows.find(r => r.month === '2026-10')?.paidVia).toBe('manual')
    expect(rows.find(r => r.month === '2026-11')?.state).toBe('open')
  })

  it('ay kaydı tutarı, tarihi ve hesabı o ay için ezer', () => {
    const [row] = schedule({
      accounts: [card()],
      plans: [cardPlan()],
      occurrences: [occ({ targetKind: 'card', targetId: 'card1', month: '2026-10', amount: 4_500, dueDate: '2026-10-20', fromAccountId: 'sav' })],
      from: '2026-10',
    })
    expect(row.amount).toBe(4_500)
    expect(row.amountSource).toBe('custom')
    expect(row.dueDate).toBe('2026-10-20')
    expect(row.fromAccountId).toBe('sav')
    expect(row.custom).toEqual({ amount: true, dueDate: true, fromAccount: true })
    expect(row.remaining).toBe(4_500)
    expect(row.timing).toBe('later')
  })

  it('atlanan ay kalan ve gecikme üretmez', () => {
    const [row] = schedule({
      accounts: [card()],
      plans: [cardPlan({ amount: 3_000 })],
      occurrences: [occ({ targetKind: 'card', targetId: 'card1', month: '2026-10', status: 'skipped' })],
      from: '2026-10',
    })
    expect(row.state).toBe('skipped')
    expect(row.remaining).toBe(0)
    expect(row.timing).toBe('done')
  })

  it('geçmiş vadeli ödenmemiş ayı gecikmiş sayar', () => {
    const [row] = schedule({ accounts: [card()], plans: [cardPlan({ amount: 1_500 })], from: '2026-09' })
    expect(row.dueDate).toBe('2026-09-10')
    expect(row.timing).toBe('overdue')
    expect(row.daysLeft).toBe(-25)
  })

  it('takip başlangıcından önce açık satır üretmez, ödenmişi geçmiş olarak gösterir', () => {
    const p = cardPlan({ amount: 1_000 })
    expect(schedule({ accounts: [card()], plans: [p], from: '2026-07' })).toEqual([])
    const [row] = schedule({ accounts: [card()], plans: [p], transactions: [cardPayment('old', '2026-07-09', 1_000)], from: '2026-07' })
    expect(row.state).toBe('paid')
    expect(row.outOfRange).toBe(true)
  })

  it('kullanıcının 0 girdiği ay "borç yok" satırı olur', () => {
    const [row] = schedule({
      accounts: [card()],
      plans: [cardPlan()],
      occurrences: [occ({ targetKind: 'card', targetId: 'card1', month: '2026-10', amount: 0 })],
      from: '2026-10',
    })
    expect(row.amount).toBe(0)
    expect(row.state).toBe('clear')
    expect(row.timing).toBe('done')
  })

  it('takipten çıkarılmış hedef satır üretmez', () => {
    expect(schedule({ accounts: [card()], plans: [cardPlan({ isActive: false })], from: '2026-10' })).toEqual([])
  })
})

describe('buildSchedule — borç', () => {
  it('kalan tutar tükenince aylar biter, son ay küçülür', () => {
    // 28.000 TL, 6 × 5.000 → son taksit 3.000
    const rows = schedule({
      debts: [debt({ totalAmount: 28_000, paidAmount: 5_000 })],
      transactions: [tx({ id: 'p', date: '2026-09-14', amount: 5_000, type: 'transfer', debtId: 'debt1' })],
      from: '2026-09', to: '2027-04',
    })
    expect(rows.map(r => [r.month, r.amount])).toEqual([
      ['2026-09', 5_000],
      ['2026-10', 5_000],
      ['2026-11', 5_000],
      ['2026-12', 5_000],
      ['2027-01', 5_000],
      ['2027-02', 3_000],
    ])
  })

  it('fazla ödeme sonraki aya sayılır (son ay küçülmez, kısmi kalan doğru)', () => {
    // Eskiden 8.000'in 3.000'i hiçbir aya geçmiyor, son taksit 2.000 görünüyordu
    const rows = schedule({
      debts: [debt({ paidAmount: 8_000 })],
      transactions: [tx({ id: 'p', date: '2026-09-14', amount: 8_000, type: 'transfer', debtId: 'debt1' })],
      from: '2026-09', to: '2027-04',
    })
    expect(rows.map(r => [r.month, r.state, r.paidAmount, r.remaining])).toEqual([
      ['2026-09', 'paid', 5_000, 0],
      ['2026-10', 'partial', 3_000, 2_000],
      ['2026-11', 'open', 0, 5_000],
      ['2026-12', 'open', 0, 5_000],
      ['2027-01', 'open', 0, 5_000],
      ['2027-02', 'open', 0, 5_000],
    ])
    expect(rows[1].transactionIds).toEqual(['p'])
  })

  it('borç eklenirken girilen ödenmiş tutar en eski ayları kapatır (gecikti görünmez)', () => {
    const rows = schedule({ debts: [debt({ paidAmount: 18_000, paidInstallments: 0 })], from: '2026-09', to: '2027-02' })
    expect(rows.map(r => [r.month, r.state, r.paidVia, r.remaining])).toEqual([
      ['2026-12', 'partial', 'prior', 2_000],
      ['2027-01', 'open', null, 5_000],
      ['2027-02', 'open', null, 5_000],
    ])
    expect(rows.filter(r => r.timing === 'overdue')).toHaveLength(0)
  })

  it('takip başlangıcından önceki taksitler önce düşülür', () => {
    // İlk taksit 2026-06, takip 2026-09'da başlar: 06-08 (3 × 5.000) zaten ödenmiş sayılır
    const rows = schedule({
      debts: [debt({ startDate: '2026-06-15', totalInstallments: 6, paidAmount: 20_000 })],
      from: '2026-09', to: '2026-11',
    })
    expect(rows.map(r => [r.month, r.state])).toEqual([['2026-10', 'open'], ['2026-11', 'open']])
  })

  it('debtId\'li işlemi o ayın ödemesi sayar', () => {
    const rows = schedule({
      debts: [debt({ paidAmount: 5_000 })],
      transactions: [tx({ id: 'dp', date: '2026-09-14', amount: 5_000, type: 'transfer', debtId: 'debt1' })],
      from: '2026-09',
      to: '2026-10',
    })
    expect(rows.map(r => [r.month, r.state])).toEqual([['2026-09', 'paid'], ['2026-10', 'open']])
    expect(rows[1].amount).toBe(5_000)
  })

  it('kapanmış borç açık satır üretmez', () => {
    expect(schedule({ debts: [debt({ paidAmount: 30_000, isSettled: true })], from: '2026-10', to: '2026-12' })).toEqual([])
  })

  it('taksit sayısı bitince satır üretmez', () => {
    const rows = schedule({ debts: [debt({ totalInstallments: 2, totalAmount: 100_000 })], from: '2026-09', to: '2026-12' })
    expect(rows.map(r => r.month)).toEqual(['2026-09', '2026-10'])
  })

  it('aylık tutarı olmayan borç "tutar yok" satırı üretir', () => {
    const [row] = schedule({ debts: [debt({ monthlyPayment: undefined, totalInstallments: undefined })], from: '2026-10' })
    expect(row.amount).toBeNull()
    expect(row.state).toBe('open')
  })
})

/* ── Borç ödemeleri en eskiden başlayarak dağıtılır — ödeme denetimi #3 ─────
   Eskiden her ay yalnız kendi penceresindeki ödemeyi görüyordu: geç, erken ya
   da fazla ödeme komşu aya geçmiyor, kalıcı yanlış "Gecikti" kalıyordu.
──────────────────────────────────────────────────────────────────────── */
describe('buildSchedule — borç ödemesi dağıtımı (#3)', () => {
  const pay = (id: string, date: string, amount: number) => tx({ id, date, amount, type: 'transfer', debtId: 'debt1' })

  it('geciken Eylül taksiti Ekim\'de Ekim\'le birlikte ödenince iki ay da ödendi', () => {
    const rows = schedule({ debts: [debt({ paidAmount: 10_000 })], transactions: [pay('p1', '2026-10-05', 10_000)], from: '2026-09', to: '2026-11' })
    expect(rows.map(r => [r.month, r.state, r.timing])).toEqual([
      ['2026-09', 'paid', 'done'],
      ['2026-10', 'paid', 'done'],
      ['2026-11', 'open', 'later'],
    ])
    expect(rows[0]).toMatchObject({ paidVia: 'detected', transactionIds: ['p1'], paidDate: '2026-10-05' })
  })

  it('Ekim\'de erken ödenen Kasım taksiti Kasım\'ı ödendi yapar', () => {
    const rows = schedule({
      debts: [debt({ paidAmount: 15_000 })],
      transactions: [pay('p0', '2026-09-15', 5_000), pay('p1', '2026-10-03', 10_000)],
      from: '2026-09', to: '2026-12',
    })
    expect(rows.map(r => [r.month, r.state])).toEqual([
      ['2026-09', 'paid'], ['2026-10', 'paid'], ['2026-11', 'paid'], ['2026-12', 'open'],
    ])
  })

  it('sonuç görünen aralıktan bağımsızdır', () => {
    const opts = { debts: [debt({ paidAmount: 12_000 })], transactions: [pay('p1', '2026-10-01', 12_000)] }
    const narrow = schedule({ ...opts, from: '2026-11', to: '2026-11' })
    const wide = schedule({ ...opts, from: '2026-09', to: '2027-02' }).filter(r => r.month === '2026-11')
    expect(narrow.map(r => [r.state, r.paidAmount])).toEqual([['partial', 2_000]])
    expect(wide.map(r => [r.state, r.paidAmount])).toEqual([['partial', 2_000]])
  })

  it('"Öde" ile kalanı ödenen kısmi ayın içine sayılan tutar başka aya ikinci kez sayılmaz', () => {
    // 5 Ekim'de 7.000 ödendi (Eylül 5.000 + Ekim 2.000); Ekim'in kalan 3.000'i "Öde" ile ödendi
    const octPaid = occ({
      targetKind: 'debt', targetId: 'debt1', month: '2026-10', status: 'paid',
      amount: 5_000, paidAmount: 5_000, paidDate: '2026-10-05', transactionId: 'p2',
    })
    const rows = schedule({
      debts: [debt({ paidAmount: 10_000 })],
      transactions: [pay('p1', '2026-10-05', 7_000), pay('p2', '2026-10-05', 3_000)],
      occurrences: [octPaid],
      from: '2026-09', to: '2026-11',
    })
    expect(rows.map(r => [r.month, r.state, r.paidAmount])).toEqual([
      ['2026-09', 'paid', 5_000],
      ['2026-10', 'paid', 5_000],
      ['2026-11', 'open', 0],
    ])
  })

  it('işlemsiz "ödendi" işareti sonraki ayın ödemesini yutmaz', () => {
    const sepMarked = occ({ targetKind: 'debt', targetId: 'debt1', month: '2026-09', status: 'paid', paidAmount: 5_000 })
    const rows = schedule({
      debts: [debt({ paidAmount: 5_000 })],
      transactions: [pay('p1', '2026-10-04', 5_000)],
      occurrences: [sepMarked],
      from: '2026-09', to: '2026-11',
    })
    expect(rows.map(r => [r.month, r.state, r.paidVia])).toEqual([
      ['2026-09', 'paid', 'manual'],
      ['2026-10', 'paid', 'detected'],
      ['2026-11', 'open', null],
    ])
  })

  it('takip başlangıcından önceki pencerelere düşen ödemeler yeni aylara sayılmaz', () => {
    // İlk taksit Haziran, takip Eylül'de başlar; Haziran–Eylül hepsi zamanında ödendi
    const rows = schedule({
      debts: [debt({ startDate: '2026-06-15', paidAmount: 20_000 })],
      transactions: [
        pay('jun', '2026-06-15', 5_000), pay('jul', '2026-07-15', 5_000),
        pay('aug', '2026-08-15', 5_000), pay('sep', '2026-09-15', 5_000),
      ],
      from: '2026-09', to: '2026-11',
    })
    expect(rows.map(r => [r.month, r.state, r.transactionIds])).toEqual([
      ['2026-09', 'paid', ['sep']],
      ['2026-10', 'open', []],
      ['2026-11', 'open', []],
    ])
  })
})

/* ── Bağlı ödeme işlemi silinince — ödeme denetimi #2 ──────────────────────
   "Öde" ile ödenen ayın işlemi İşlemler'den silinince borcun ödenen tutarı
   geri alınıyor ama ay "Ödendi" kalıyordu: gecikme uyarısı çıkmıyor, bir
   taksit hiçbir aya düşmüyordu.
──────────────────────────────────────────────────────────────────────── */
describe('buildSchedule — bağlı işlem silinmiş (#2)', () => {
  const paidSep = occ({
    targetKind: 'debt', targetId: 'debt1', month: '2026-09', status: 'paid',
    amount: 5_000, paidAmount: 5_000, paidDate: '2026-09-15', transactionId: 'p-sep',
  })

  it('işlem silinmişse ay ödenmemiş sayılır ve gecikir; plan toplamı kalan borca eşit', () => {
    const rows = schedule({ debts: [debt({ paidAmount: 0 })], occurrences: [paidSep], from: '2026-09', to: '2027-03' })
    expect(rows[0]).toMatchObject({ month: '2026-09', state: 'open', timing: 'overdue', remaining: 5_000, paidVia: null })
    expect(rows.reduce((s, r) => s + r.remaining, 0)).toBe(30_000)
  })

  it('işlem duruyorsa ay ödendi kalır', () => {
    const rows = schedule({
      debts: [debt({ paidAmount: 5_000 })],
      occurrences: [paidSep],
      transactions: [tx({ id: 'p-sep', date: '2026-09-15', amount: 5_000, type: 'transfer', debtId: 'debt1' })],
      from: '2026-09',
    })
    expect(rows[0]).toMatchObject({ state: 'paid', paidVia: 'manual', transactionIds: ['p-sep'] })
  })

  it('işlemsiz "ödendi" işareti olduğu gibi kalır', () => {
    const marked = occ({ targetKind: 'debt', targetId: 'debt1', month: '2026-09', status: 'paid', paidAmount: 5_000 })
    const [row] = schedule({ debts: [debt()], occurrences: [marked], from: '2026-09' })
    expect(row).toMatchObject({ state: 'paid', paidVia: 'manual' })
  })

  it('kartta da silinmiş ödeme işlemi ayı açık bırakır', () => {
    const paid = occ({ targetKind: 'card', targetId: 'card1', month: '2026-09', status: 'paid', amount: 4_000, paidAmount: 4_000, transactionId: 'gone' })
    const [row] = schedule({ accounts: [card()], plans: [cardPlan({ amount: 4_000 })], occurrences: [paid], from: '2026-09' })
    expect(row).toMatchObject({ state: 'open', timing: 'overdue', remaining: 4_000 })
  })
})

/* ── Rozet — ödeme denetimi #8 ───────────────────────────────────────────
   Kesim 21 + fark 10: "Ocak" döngüsünün son ödemesi 31 Aralık. Rozet yalnız
   bugünün ayına kadar baktığı için 31 Aralık'ta bu ödemeyi saymıyordu.
──────────────────────────────────────────────────────────────────────── */
describe('countPaymentAlerts (#8)', () => {
  const c = card({ statementDay: 21, dueGapDays: 10, createdAt: '2026-11-25T09:00:00.000Z' })
  const targets = buildTargets({ accounts: [c], debts: [], plans: [cardPlan({ dayOfMonth: 31, amount: 5_000 })] })

  it('son ödemesi bugün olan gelecek ay döngüsünü sayar', () => {
    // Aralık döngüsü (1 Aralık) gecikmiş + Ocak döngüsü (31 Aralık) bugün
    expect(countPaymentAlerts({ targets, occurrences: [], transactions: [], todayStr: '2026-12-31' })).toBe(2)
  })

  it('gelecek ayın henüz vadesi gelmemiş satırı sayılmaz', () => {
    expect(countPaymentAlerts({ targets, occurrences: [], transactions: [], todayStr: '2026-12-30' })).toBe(1)
  })

  it('hedef yoksa 0', () => {
    expect(countPaymentAlerts({ targets: [], occurrences: [], transactions: [], todayStr: '2026-12-31' })).toBe(0)
  })
})

describe('summarizeRows', () => {
  it('ödenen, kalan, gecikmiş ve sıradakini toplar; tutarı girilmemişi ayrı sayar', () => {
    const rows = schedule({
      accounts: [card(), card({ id: 'card2', name: 'Axess' }), card({ id: 'card3', name: 'World' })],
      // Borç Ekim'de başlar: tek ödeme (2 Ekim) Ekim taksitine sayılır
      debts: [debt({ startDate: '2026-10-15' })],
      plans: [
        plan({ targetKind: 'card', targetId: 'card1', amount: 2_000, dayOfMonth: 1 }),
        plan({ targetKind: 'card', targetId: 'card2', amount: 1_000, dayOfMonth: 20 }),
        plan({ targetKind: 'card', targetId: 'card3', dayOfMonth: 25 }),
      ],
      transactions: [tx({ id: 'dp', date: '2026-10-02', amount: 5_000, type: 'transfer', debtId: 'debt1' })],
      from: '2026-10',
    })
    const s = summarizeRows(rows)
    expect(s.count).toBe(4)
    expect(s.totalTry).toBe(8_000)
    expect(s.paidTry).toBe(5_000)
    expect(s.remainingTry).toBe(3_000)
    expect(s.overdueCount).toBe(1)   // card1 — 1 Ekim
    expect(s.overdueTry).toBe(2_000)
    expect(s.unknownCount).toBe(1)   // card3 — tutar girilmedi
    expect(s.next?.target.id).toBe('card2')
  })
})
