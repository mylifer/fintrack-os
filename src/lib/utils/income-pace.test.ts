import { describe, expect, it } from 'vitest'
import type { RecurringTransaction, Transaction } from '@/types'
import { incomePace } from './income-pace'

let n = 0
const tx = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`, type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: 'a',
  description: 'Market', date, isInstallment: false, createdAt: `${date}T09:00:00Z`, updatedAt: '', ...extra,
} as Transaction)
const tpl = (name: string, amount: number, nextDueDate: string, extra: Partial<RecurringTransaction> = {}): RecurringTransaction => ({
  id: `r-${name}`, name, description: name, type: 'expense', amount, currency: 'TRY', accountId: 'a',
  frequency: 'monthly', startDate: nextDueDate, nextDueDate, isActive: true, createdAt: '', ...extra,
} as RecurringTransaction)
const pace = (transactions: Transaction[], todayStr: string, recurring: RecurringTransaction[] = [], settledIds?: Set<string>) =>
  incomePace({ transactions, recurring, todayStr, settledIds })

const salary = tx('2026-11-01', 10000, { type: 'income', description: 'Maaş' })
/** 15 gün × 400 = 6.000 */
const daily = Array.from({ length: 15 }, (_, i) => tx(`2026-11-${String(i + 1).padStart(2, '0')}`, 400))

describe('incomePace', () => {
  it('kira bir kez, günlük harcama kalan günlere uzatılarak sayılır', () => {
    // Kullanıcıyla konuşulan örnek: 10.000 gelir, 15. günde 8.000 (2.000'i kira) → 14.000
    const p = pace([salary, tx('2026-11-01', 2000, { description: 'Kira' }), ...daily], '2026-11-15')
    expect(p).toMatchObject({ day: 15, daysInMonth: 30, income: 10000, incomeIsAverage: false, spent: 8000, projected: 14000 })
    expect(p.actual).toHaveLength(16)
    expect(p.actual[1]).toBe(2400)
    expect(p.forecast).toHaveLength(16)
    expect(p.forecast[0]).toBe(8000)
    expect(p.dailyLimit).toBeCloseTo(133.33)
  })

  it('küçük tekrarlayan fatura hıza katılmaz; ay sonuna kalan dönemi bir kez eklenir', () => {
    const paid = pace([salary, tx('2026-11-05', 600, { description: 'Elektrik' }), ...daily], '2026-11-15', [tpl('Elektrik', 600, '2026-12-05')])
    expect(paid.projected).toBe(12600)
    const due = pace([salary, ...daily], '2026-11-15', [tpl('Elektrik', 600, '2026-11-20')])
    expect(due.projected).toBe(12600)
    expect(due.forecast[4]).toBe(7600)   // 19 Kasım
    expect(due.forecast[5]).toBe(8600)   // 20 Kasım: fatura
  })

  it('şablonun dönemini kapattığı bilinen ödeme (adı farklı) hıza katılmaz', () => {
    const pay = tx('2026-11-04', 500, { description: 'Site aidatı' })
    expect(pace([salary, pay, ...daily], '2026-11-15', [], new Set([pay.id])).projected).toBe(12500)
  })

  it('vadesi geçmiş ödenmemiş dönem ve onay bekleyen kayıt da ay sonuna girer', () => {
    const pending = tx('2026-11-25', 300, { approvalStatus: 'pending' })
    const p = pace([salary, ...daily, pending], '2026-11-15', [tpl('Elektrik', 600, '2026-11-10')])
    expect(p.spent).toBe(6000)
    expect(p.projected).toBe(12900)
  })

  it('taksitli alım ve iade: alım uzatılmaz, iade harcamayı düşürür', () => {
    const inst = tx('2026-11-03', 900, { installGroupId: 'g', isInstallment: true })
    expect(pace([salary, inst, ...daily], '2026-11-15').projected).toBe(12900)
    expect(pace([salary, tx('2026-11-09', -600), ...daily], '2026-11-15')).toMatchObject({ spent: 5400, projected: 10800 })
  })

  it('ilk haftada tahmin yok, durum var', () => {
    const p = pace([salary, ...daily.slice(0, 7)], '2026-11-07')
    expect(p).toMatchObject({ spent: 2800, projected: null, forecast: [] })
    expect(pace([salary, ...daily.slice(0, 8)], '2026-11-08').projected).toBe(12000)
  })

  it('ay bitmeden beklenen maaş gelire sayılır', () => {
    expect(pace(daily, '2026-11-15', [tpl('Maaş', 9000, '2026-11-28', { type: 'income' })])).toMatchObject({ income: 9000, incomeIsAverage: false })
  })

  it('maaş henüz gelmemiş ve şablonu yoksa son 3 ayın ortalaması kullanılır', () => {
    const past = [8, 9, 10].map(m => tx(`2026-${String(m).padStart(2, '0')}-28`, 9000 + m * 100, { type: 'income', description: 'Maaş' }))
    const interest = tx('2026-11-02', 50, { type: 'income', description: 'Faiz' })
    expect(pace([...past, interest, ...daily], '2026-11-15')).toMatchObject({ income: 9900, incomeIsAverage: true })
    expect(pace(daily, '2026-11-15')).toMatchObject({ income: 0, incomeIsAverage: false, dailyLimit: null })
  })

  it('transfer, kart ödemesi ve geçen ay sayılmaz; ayın son günü tahmin = harcanan', () => {
    const rest = [tx('2026-11-10', 5000, { type: 'transfer', toAccountId: 'k' }), tx('2026-10-31', 700)]
    const p = pace([salary, ...daily, ...rest], '2026-11-30')
    expect(p).toMatchObject({ spent: 6000, projected: 6000, dailyLimit: null })
  })

  it('yılın ilk ayında önceki yıla bakar', () => {
    const p = pace([tx('2025-12-28', 8000, { type: 'income' }), tx('2026-01-02', 100)], '2026-01-09')
    expect(p).toMatchObject({ income: 8000, incomeIsAverage: true, daysInMonth: 31 })
  })
})
