import { describe, it, expect } from 'vitest'
import { addMonths, format, parseISO } from 'date-fns'
import type { Account, Transaction } from '@/types'
import { findDuplicateTransactions, dupDeltaByCurrency } from './duplicate-transactions'

const CARD = 'kt'
const CASH = 'nakit'
const accounts: Pick<Account, 'id' | 'name'>[] = [
  { id: CARD, name: 'Kuveyt Türk' },
  { id: CASH, name: 'Nakit' },
]

let n = 0
const tx = (p: Partial<Transaction> & Pick<Transaction, 'amount' | 'date'>): Transaction => ({
  id: `t${++n}`, type: 'expense', currency: 'TRY', accountId: CARD,
  description: 'Duru Veteriner', isInstallment: false,
  createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', ...p,
})

/** 5 taksitli alım: ilk taksit `from`, sonrakiler birer ay sonra */
const grup = (gid: string, aylik: number, from: string, desc = 'Duru Veteriner') =>
  Array.from({ length: 5 }, (_, i) => tx({
    amount: aylik, date: format(addMonths(parseISO(from), i), 'yyyy-MM-dd'),
    description: desc, isInstallment: true, installGroupId: gid, installIndex: i + 1, installTotal: 5,
  }))

const scan = (txs: Transaction[]) => findDuplicateTransactions(txs, accounts)

describe('mükerrer harcama taraması', () => {
  it('aynı gün, aynı hesap, aynı işyeri ve aynı tutardaki ikinci satırı aday sayar', () => {
    const a = tx({ amount: 750, date: '2026-11-09', createdAt: '2026-11-09T10:00:00Z' })
    const b = tx({ amount: 750, date: '2026-11-09', createdAt: '2026-11-10T10:00:00Z' })
    const { buckets } = scan([a, b])
    expect(buckets).toHaveLength(1)
    expect(buckets[0].dups.map(d => d.tx.id)).toEqual([b.id])   // önce eklenen kalır
    expect(buckets[0].dups[0].reason).toBe('same')
    expect(buckets[0].keep.map(t => t.id)).toEqual([a.id])
  })

  it('tek satır, farklı gün ve farklı hesap mükerrer sayılmaz', () => {
    const farkliGun = [tx({ amount: 750, date: '2026-11-09' }), tx({ amount: 750, date: '2026-11-10' })]
    const farkliHesap = [tx({ amount: 750, date: '2026-11-09' }), tx({ amount: 750, date: '2026-11-09', accountId: CASH })]
    expect(scan([tx({ amount: 750, date: '2026-11-09' })]).buckets).toHaveLength(0)
    expect(scan(farkliGun).buckets).toHaveLength(0)
    expect(scan(farkliHesap).buckets).toHaveLength(0)
  })

  it('taksit grubunun toplamı kadar tek çekim satırını aday sayar, taksitlere dokunmaz', () => {
    const taksitler = grup('g850', 850, '2026-11-16')          // 5 × 850 = 4250
    const ozet = tx({ amount: 4250, date: '2026-11-09' })       // grubun toplamı, 7 gün öncesinde
    const { buckets } = scan([...taksitler, ozet])
    expect(buckets).toHaveLength(1)
    expect(buckets[0].dups.map(d => d.tx.id)).toEqual([ozet.id])
    expect(buckets[0].dups[0].reason).toBe('group-total')
  })

  it('taksit satırı hiçbir koşulda silme adayı olmaz', () => {
    const taksitler = grup('g850', 850, '2026-11-16')
    // Taksitle birebir aynı gün ve tutarda ikinci bir taksit satırı (başka grup)
    const digerGrup = grup('g850b', 850, '2026-11-16')
    const { buckets } = scan([...taksitler, ...digerGrup])
    expect(buckets.flatMap(b => b.dups)).toHaveLength(0)
  })

  it('özet satırı grubun tarih aralığının dışındaysa aday değil', () => {
    const taksitler = grup('g850', 850, '2026-11-16')
    const cokErken = tx({ amount: 4250, date: '2026-11-01' })   // 15 gün önce
    expect(scan([...taksitler, cokErken]).buckets).toHaveLength(0)
  })

  it('iade, sıfır tutar, gelir ve mutabakat hayaleti taranmaz', () => {
    const rows = [
      tx({ amount: -750, date: '2026-11-09' }), tx({ amount: -750, date: '2026-11-09' }),
      tx({ amount: 0, date: '2026-11-09' }), tx({ amount: 0, date: '2026-11-09' }),
      tx({ amount: 750, date: '2026-11-09', type: 'income' }), tx({ amount: 750, date: '2026-11-09', type: 'income' }),
      tx({ amount: 900, date: '2026-11-09', systemKind: 'reconciliation' }),
      tx({ amount: 900, date: '2026-11-09', systemKind: 'reconciliation' }),
    ]
    expect(scan(rows).buckets).toHaveLength(0)
  })

  it('borca bağlı ve çoklu kategorili kayıtlar silinmez, elle kontrol listesine düşer', () => {
    const borc = tx({ amount: 750, date: '2026-11-09', debtId: 'd1' })
    const pay = tx({ amount: 750, date: '2026-11-09', categorySplits: [{ categoryId: 'c1', amount: 750 }] })
    const sade = tx({ amount: 750, date: '2026-11-09' })
    const { buckets, manual } = scan([borc, pay, sade])
    expect(buckets.flatMap(b => b.dups)).toHaveLength(0)   // sade tek başına kaldı
    expect(manual.map(m => m.why).sort()).toEqual(['borca bağlı', 'çoklu kategori payı var'])
  })

  it('silinecek tutar para birimine göre toplanır', () => {
    const rows = [tx({ amount: 4250, date: '2026-11-09' }), tx({ amount: 20, date: '2026-11-09', currency: 'USD' })]
    expect(dupDeltaByCurrency(rows)).toEqual([{ currency: 'TRY', amount: 4250 }, { currency: 'USD', amount: 20 }])
  })

  it('Kuveyt Türk vakası: taksit planı dururken girilmiş özet satırları yakalanır', () => {
    // 16.11 alımları taksitleriyle duruyor; ayrıca 09.11'e toplamları girilmiş
    const taksitler = [
      ...grup('g850', 850, '2026-11-16'),   // 4250
      ...grup('g500', 500, '2026-11-16'),   // 2500
    ]
    const fazladan = [
      tx({ amount: 4250, date: '2026-11-09' }),
      tx({ amount: 2500, date: '2026-11-09' }),
    ]
    const { buckets } = scan([...taksitler, ...fazladan])
    const dups = buckets.flatMap(b => b.dups)
    expect(dups.map(d => d.tx.amount).sort((a, b) => a - b)).toEqual([2500, 4250])
    expect(dupDeltaByCurrency(dups.map(d => d.tx))).toEqual([{ currency: 'TRY', amount: 6750 }])
  })
})
