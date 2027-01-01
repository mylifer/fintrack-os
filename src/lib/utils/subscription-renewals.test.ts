import { describe, it, expect, beforeAll } from 'vitest'
import type { PriceData, RecurringTransaction, Transaction } from '@/types'
import { setBaseRates } from './fx'
import { groupSubscriptions } from './subscriptions'
import { addMonthsAnchored, nextRenewals, subscriptionCalendarMonth, untilLabel, upcomingRenewals } from './subscription-renewals'

/* iOS SubscriptionRenewalsTests.swift ile AYNI girdiler; biri değişirse öteki de. */

beforeAll(() => {
  setBaseRates({ usdTry: 34.5, eurTry: 37, gbpTry: 43, goldGramTry: 2800, updatedAt: 0 } as PriceData)
})

const TODAY = '2026-12-25'
let n = 0
function tx(date: string, description = 'Netflix', amount = 200, over: Partial<Transaction> = {}): Transaction {
  return {
    id: `t${n++}`, type: 'expense', amount, currency: 'TRY', date, accountId: 'a', description,
    tags: ['abonelik'], isInstallment: false, createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`, ...over,
  }
}
function rec(over: Partial<RecurringTransaction> = {}): RecurringTransaction {
  return {
    id: 'r', name: 'Netflix', type: 'expense', amount: 230, currency: 'TRY', accountId: 'a', description: 'Netflix',
    frequency: 'monthly', startDate: '2026-01-10', nextDueDate: '2027-01-10', isActive: true, createdAt: '', ...over,
  }
}
const dates = (txs: Transaction[], to: string, r: RecurringTransaction[] = []) =>
  upcomingRenewals(groupSubscriptions(txs), r, TODAY, to).map(i => i.date)

describe('abonelik yenilemeleri', () => {
  it('kısa ayda ay sonuna kırpar, sonra asıl güne döner', () => {
    expect(addMonthsAnchored('2027-01-31', 1, 31)).toBe('2027-02-28')
    expect(addMonthsAnchored('2027-02-28', 1, 31)).toBe('2027-03-31')
    expect(addMonthsAnchored('2027-01-15', -1, 15)).toBe('2026-12-15')
  })

  it('gün farkı takvim gününe göredir', () => {
    expect(['2026-12-25', '2026-12-26', '2026-12-30', '2026-12-22'].map(d => untilLabel(d, TODAY)))
      .toEqual(['bugün', 'yarın', '5 gün sonra', '3 gün önce'])
  })

  it('aylık ödeme her ay aynı gün yenilenir', () => {
    expect(dates([tx('2026-11-12'), tx('2026-12-12')], '2027-02-28')).toEqual(['2027-01-12', '2027-02-12'])
  })

  it('tek ödeme aylık sayılır', () => {
    expect(dates([tx('2026-12-20')], '2027-01-31')).toEqual(['2027-01-20'])
  })

  it('yıllık abonelik yılda bir görünür', () => {
    expect(dates([tx('2025-01-08'), tx('2026-01-08')], '2027-12-31')).toEqual(['2027-01-08'])
  })

  it('ara verip dönülen aylık abonelik üç aylık sanılmaz', () => {
    // Eylül ortasında bırakılmış, aralıkta yeniden alınmış
    expect(dates([tx('2026-09-08', 'Cursor', 1000), tx('2026-09-16', 'Cursor', 2500), tx('2026-12-05', 'Cursor', 2600)], '2027-01-31'))
      .toEqual(['2027-01-05'])
    expect(dates([tx('2026-09-08'), tx('2026-12-05')], '2027-01-31')).toEqual(['2027-01-05'])
    expect(dates([tx('2025-12-10'), tx('2026-01-10'), tx('2026-12-10')], '2027-01-31')).toEqual(['2027-01-10'])
  })

  it('üç aylık dönem iki kez üst üste görülünce kabul edilir', () => {
    expect(dates([tx('2026-06-20'), tx('2026-09-20'), tx('2026-12-20')], '2027-06-30')).toEqual(['2027-03-20', '2027-06-20'])
  })

  it('yıllık ücret, aynı markanın küçük aylık ücretine karışmaz', () => {
    const txs = [tx('2025-12-20', 'APPLE.COM/BILL', 1000), tx('2026-11-03', 'APPLE.COM/BILL', 40),
      tx('2026-12-03', 'APPLE.COM/BILL', 40), tx('2026-12-20', 'APPLE.COM/BILL', 1200)]
    expect(dates(txs, '2027-01-31')).toEqual(['2027-01-03'])
  })

  it('31 çeken aydan sonra 31 korunur', () => {
    expect(dates([tx('2026-10-31'), tx('2026-11-30')], '2027-01-31')).toEqual(['2026-12-31', '2027-01-31'])
  })

  it('aynı markanın iki ayrı ödemesi iki yenileme olur', () => {
    const txs = [
      tx('2026-11-03', 'APPLE.COM/BILL', 40), tx('2026-12-03', 'APPLE.COM/BILL', 40),
      tx('2026-11-18', 'APPLE.COM/BILL', 60), tx('2026-12-18', 'APPLE.COM/BILL', 60),
    ]
    expect(dates(txs, '2027-01-31')).toEqual(['2027-01-03', '2027-01-18'])
  })

  it('gün birkaç gün kaysa da yalnız son ödeme uzar', () => {
    expect(dates([tx('2026-11-10'), tx('2026-12-13')], '2027-01-31')).toEqual(['2027-01-13'])
  })

  it('bitmiş abonelik, iade ve taksit yenilenmez', () => {
    expect(dates([tx('2026-09-01'), tx('2026-10-01')], '2027-03-31')).toEqual([])
    expect(dates([tx('2026-12-10', 'Netflix', -200)], '2027-03-31')).toEqual([])
    expect(dates([tx('2026-12-10', 'Netflix', 200, { isInstallment: true })], '2027-03-31')).toEqual([])
  })

  it('ekstresi henüz yüklenmemiş ödeme sürüyor sayılır', () => {
    expect(dates([tx('2026-11-05')], '2027-01-31')).toEqual(['2027-01-05'])
  })

  it('aktif şablon varsa tarih ve tutar ondandır, tahmin eklenmez', () => {
    const groups = groupSubscriptions([tx('2026-12-12')])
    const items = upcomingRenewals(groups, [rec()], TODAY, '2027-02-28')
    expect(items.map(i => [i.date, i.amount, i.kind])).toEqual([
      ['2027-01-10', 230, 'planned'], ['2027-02-10', 230, 'planned'],
    ])
    expect(upcomingRenewals(groups, [rec({ isActive: false })], TODAY, '2027-01-31').map(i => i.kind)).toEqual(['estimate'])
  })

  it('takvim: ödenen + bekleyen; ileri tarihli kayıt bir kez görünür', () => {
    const groups = groupSubscriptions([tx('2026-12-12'), tx('2026-12-28', 'Spotify', 60)])
    const m = (month: string) => subscriptionCalendarMonth(groups, [], month, TODAY).map(i => [i.name, i.date, i.kind])
    expect(m('2026-12')).toEqual([['Netflix', '2026-12-12', 'paid'], ['Spotify', '2026-12-28', 'planned']])
    expect(m('2027-01')).toEqual([['Netflix', '2027-01-12', 'estimate'], ['Spotify', '2027-01-28', 'estimate']])
    const next = nextRenewals(groups, [], TODAY)
    expect(next.get('brand:netflix')?.date).toBe('2027-01-12')
    expect(next.get('brand:spotify')?.date).toBe('2026-12-28')
  })
})
