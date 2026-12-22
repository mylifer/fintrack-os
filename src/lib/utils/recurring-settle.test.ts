import { describe, it, expect } from 'vitest'
import type { RecurringTransaction, Transaction } from '@/types'
import { settleRecurring } from './recurring-settle'
import { deterministicUuid } from './id'

let n = 0
const tx = (o: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, type: 'expense', amount: 5000, currency: 'TRY', date: '2026-12-11',
  accountId: 'a', description: '', isInstallment: false, createdAt: '', updatedAt: '', ...o,
})
const rec = (o: Partial<RecurringTransaction> = {}): RecurringTransaction => ({
  id: 'r1', name: 'Muhasebe ücreti', type: 'expense', amount: 5000, currency: 'TRY', accountId: 'a',
  description: 'Muhasebe ücreti', frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2026-10-05', isActive: true, createdAt: '', ...o,
})
const asOf = '2026-12-22'
const run = (r: RecurringTransaction[], t: Transaction[], day = asOf) => {
  const s = settleRecurring(r, t, day)
  return s.recurring.map(x => [x.nextDueDate, s.settled.get(x.id)?.periods ?? 0])
}

describe('settleRecurring', () => {
  it('iki ücrete denk tek ödeme en eski iki dönemi kapatır (ad farklı, hesap farklı olsa da)', () => {
    expect(run([rec()], [tx({ description: 'Muhasebe ödemesi', amount: 10000, accountId: 'b' })])).toEqual([['2026-12-05', 2]])
  })
  it('her ay ödenen tekrarlayanın bekleyeni kalmaz', () => {
    const t = ['2026-10-06', '2026-11-04', '2026-12-11'].map(date => tx({ date, description: 'MUHASEBE UCRETI 2026' }))
    expect(run([rec()], t)).toEqual([['2027-01-05', 3]])
  })
  it('geçen dönemin ödemesi sonraki döneme sayılmaz; birkaç gün erken ödeme sayılır', () => {
    const r = rec({ nextDueDate: '2027-01-05' })
    expect(run([r], [tx({ description: 'Muhasebe ücreti' })], '2027-01-06')).toEqual([['2027-01-05', 0]])
    expect(run([r], [tx({ description: 'Muhasebe ücreti', date: '2027-01-02' })], '2027-01-03')).toEqual([['2027-02-05', 1]])
  })
  it('ilgisiz ya da tutarı tutmayan ödeme sayılmaz', () => {
    expect(run([rec()], [tx({ description: 'Market alışverişi' })])).toEqual([['2026-10-05', 0]])
    expect(run([rec()], [tx({ description: 'Muhasebe ödemesi', amount: 7300 })])).toEqual([['2026-10-05', 0]])
    expect(run([rec()], [tx({ description: 'Kira ödemesi' })])).toEqual([['2026-10-05', 0]])
    expect(run([rec()], [tx({ description: 'Muhasebe ücreti', type: 'income' })])).toEqual([['2026-10-05', 0]])
    expect(run([rec()], [tx({ description: 'Muhasebe ücreti', date: '2026-12-30' })])).toEqual([['2026-10-05', 0]])
  })
  it('zamlı tek ödeme aynı hesapta sayılır; tutar takvimi dönem dönem okunur', () => {
    expect(run([rec({ nextDueDate: '2026-12-05' })], [tx({ description: 'Muhasebe ücreti', amount: 6000 })])).toEqual([['2027-01-05', 1]])
    const r = rec({ nextDueDate: '2026-11-05', amountChanges: [{ from: '2026-12', amount: 6500 }] })
    expect(run([r], [tx({ description: 'Muhasebe ücreti', amount: 11500 })])).toEqual([['2027-01-05', 2]])
  })
  it('bir ödeme iki şablona birden sayılmaz; güçlü eşleşme önce gelir', () => {
    const a = rec({ id: 'x', name: 'Muhasebe yazılımı', description: 'Muhasebe yazılımı', nextDueDate: '2026-12-05' })
    const b = rec({ id: 'y', nextDueDate: '2026-12-05' })
    expect(run([a, b], [tx({ description: 'Muhasebe ücreti' })])).toEqual([['2026-12-05', 0], ['2027-01-05', 1]])
  })
  it('onayla üretilmiş kayıt yalnız kendi dönemini kapatır', () => {
    const t = tx({ id: deterministicUuid('recur:r1:2026-12-05'), date: '2026-12-05', description: 'Muhasebe ücreti' })
    expect(run([rec({ nextDueDate: '2026-11-05' })], [t])).toEqual([['2026-11-05', 0]])
    expect(run([rec({ nextDueDate: '2026-12-05' })], [t])).toEqual([['2027-01-05', 0]])
  })
  it('duraklatılmış şablona dokunmaz, bitişi aşmaz', () => {
    const t = [tx({ description: 'Muhasebe ücreti', amount: 10000 })]
    expect(run([rec({ isActive: false })], t)).toEqual([['2026-10-05', 0]])
    expect(run([rec({ endDate: '2026-10-20' })], t)).toEqual([['2026-10-05', 0]])
  })
})
