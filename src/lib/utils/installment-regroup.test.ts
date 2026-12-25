import { describe, it, expect } from 'vitest'
import type { Account, RecurringTransaction, Transaction } from '@/types'
import { findInstallmentRegroups } from './installment-regroup'

const CARD = 'card-1'
const CHECKING = 'acc-2'

const accounts: Pick<Account, 'id' | 'name' | 'type'>[] = [
  { id: CARD, name: 'Odeabank Private', type: 'credit_card' },
  { id: CHECKING, name: 'Vadesiz', type: 'checking' },
]

let n = 0
const tx = (p: Partial<Transaction> & Pick<Transaction, 'amount' | 'date'>): Transaction => ({
  id: `t${++n}`, type: 'expense', currency: 'TRY', accountId: CARD,
  description: 'Maltepe Universal Hayvan Hastanesi', merchant: 'VET HAST UNIVERSAL FATIISTANBUL',
  isInstallment: false, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', ...p,
})

const scan = (txs: Transaction[], rec: Pick<RecurringTransaction, 'accountId' | 'amount' | 'description' | 'isActive' | 'frequency'>[] = []) =>
  findInstallmentRegroups(txs, accounts, rec)

describe('taksitleri geri gruplama taraması', () => {
  it('aynı kartta aynı tutarda bir ay arayla gelen iki harcamayı aday sayar', () => {
    const a = tx({ amount: 1382.5, date: '2026-11-07' })
    const b = tx({ amount: 1382.5, date: '2026-12-07' })
    const { candidates } = scan([a, b])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({ amount: 1382.5, total: 2765, accountName: 'Odeabank Private' })
    expect(candidates[0].txs.map(t => t.date)).toEqual(['2026-11-07', '2026-12-07'])
  })

  it('beş taksitlik zinciri tek grup yapar ve toplamı doğru hesaplar', () => {
    const txs = ['2026-08-09', '2026-09-09', '2026-10-09', '2026-11-09', '2026-12-09'].map(d => tx({ amount: 750, date: d }))
    const { candidates } = scan(txs)
    expect(candidates).toHaveLength(1)
    expect(candidates[0].txs).toHaveLength(5)
    expect(candidates[0].total).toBe(3750)
  })

  it('gün birkaç gün kaysa da zincir kopmaz, çok kayarsa kopar', () => {
    expect(scan([tx({ amount: 100, date: '2026-11-07' }), tx({ amount: 100, date: '2026-12-11' })]).candidates).toHaveLength(1)
    expect(scan([tx({ amount: 100, date: '2026-11-07' }), tx({ amount: 100, date: '2026-12-15' })]).candidates).toHaveLength(0)
  })

  it('tek başına kalan harcama aday değil', () => {
    expect(scan([tx({ amount: 500, date: '2026-11-07' })]).candidates).toEqual([])
  })

  it('aynı ay içindeki iki harcama (taksit değil) aday değil', () => {
    expect(scan([tx({ amount: 500, date: '2026-11-07' }), tx({ amount: 500, date: '2026-11-09' })]).candidates).toEqual([])
  })

  it('farklı tutar, farklı işyeri ve farklı kart ayrı tutulur', () => {
    const base = tx({ amount: 1000, date: '2026-11-07' })
    const otherAmount = tx({ amount: 1001, date: '2026-12-07' })
    const otherMerchant = tx({ amount: 1000, date: '2026-12-07', merchant: 'BASKA YER', description: 'Başka Yer' })
    expect(scan([base, otherAmount, otherMerchant]).candidates).toEqual([])
  })

  it('vadesiz hesap taranmaz, yalnız kredi kartları', () => {
    const txs = [tx({ amount: 300, date: '2026-11-07', accountId: CHECKING }), tx({ amount: 300, date: '2026-12-07', accountId: CHECKING })]
    expect(scan(txs).candidates).toEqual([])
  })

  it('zaten taksitli olan kayda dokunmaz', () => {
    const txs = [
      tx({ amount: 300, date: '2026-11-07', isInstallment: true, installIndex: 1, installTotal: 2, installGroupId: 'g' }),
      tx({ amount: 300, date: '2026-12-07', isInstallment: true, installIndex: 2, installTotal: 2, installGroupId: 'g' }),
    ]
    expect(scan(txs).candidates).toEqual([])
  })

  it('iade ve silinmiş kayıt aday değil', () => {
    const txs = [
      tx({ amount: -300, date: '2026-11-07' }), tx({ amount: -300, date: '2026-12-07' }),
      tx({ amount: 300, date: '2026-11-07', deleted_at: '2026-12-01T00:00:00Z' }), tx({ amount: 300, date: '2026-12-07' }),
    ]
    expect(scan(txs).candidates).toEqual([])
  })

  it('borca, iadeye bağlı ve çoklu kategorili kayıtlar "elle kontrol et" listesine düşer', () => {
    const txs = [
      tx({ amount: 300, date: '2026-11-07', debtId: 'd1' }),
      tx({ amount: 400, date: '2026-11-07', refundOfId: 'r1', description: 'İadeli' }),
      tx({ amount: 500, date: '2026-11-07', description: 'Bölünmüş', categorySplits: [{ categoryId: 'c1', amount: 500 }] }),
    ]
    const { candidates, manual } = scan(txs)
    expect(candidates).toEqual([])
    expect(manual.map(m => m.why)).toEqual(['borca bağlı', 'bir iadeye bağlı', 'çoklu kategori payı var'])
  })

  it('aylık etkin abonelik şablonu varsa o desen taksit sanılmaz', () => {
    const txs = [tx({ amount: 179.99, date: '2026-11-08', merchant: 'Google One', description: 'Google One' }),
                 tx({ amount: 179.99, date: '2026-12-08', merchant: 'Google One', description: 'Google One' })]
    const rec = [{ accountId: CARD, amount: 179.99, description: 'Google One', isActive: true, frequency: 'monthly' as const }]
    expect(scan(txs, rec).candidates).toEqual([])
    // Şablon kapalıysa koruma düşer
    expect(scan(txs, [{ ...rec[0], isActive: false }]).candidates).toHaveLength(1)
  })

  it('araya giren boşluk zinciri ikiye böler, ikisi de aday olur', () => {
    const txs = ['2026-01-10', '2026-02-10', '2026-07-10', '2026-08-10'].map(d => tx({ amount: 250, date: d }))
    const { candidates } = scan(txs)
    expect(candidates).toHaveLength(2)
    expect(candidates.map(c => c.txs.length)).toEqual([2, 2])
    // Yeniden eskiye sıralı
    expect(candidates[0].txs[0].date).toBe('2026-07-10')
  })

  it('kredi kartı yoksa tarama boş döner', () => {
    expect(findInstallmentRegroups([tx({ amount: 1, date: '2026-11-07' })], [], []))
      .toEqual({ candidates: [], manual: [], scope: { cards: 0, rows: 0 } })
  })

  it('aday çıkmasa da taranan kart ve harcama sayısı bildirilir', () => {
    const out = scan([tx({ amount: 100, date: '2026-11-07' }), tx({ amount: 250, date: '2026-12-07' })])
    expect(out.candidates).toEqual([])
    expect(out.scope).toEqual({ cards: 1, rows: 2 })
  })

  describe('abonelik korumaları (19 Ara 2026: 10 abonelik taksit sanıldı)', () => {
    const monthly = (count: number, p: Partial<Transaction> = {}) =>
      Array.from({ length: count }, (_, i) => {
        const m = i % 12, y = 2025 + Math.floor(i / 12)
        return tx({ amount: 229.99, date: `${y}-${String(m + 1).padStart(2, '0')}-05`, merchant: 'SPORSALONU', description: 'Spor Salonu', ...p })
      })

    it('işyerinin bir harcaması "abonelik" etiketliyse hiç önerilmez', () => {
      const txs = monthly(3)
      txs[2] = { ...txs[2], tags: ['abonelik'] }
      expect(scan(txs).candidates).toEqual([])
      expect(scan(monthly(3)).candidates).toHaveLength(1)
    })

    it('aylık tekrarlayan şablon, tutar farklı olsa da (zam) korur', () => {
      const rec = [{ accountId: CARD, amount: 199.99, description: 'SPORSALONU', isActive: true, frequency: 'monthly' as const }]
      expect(scan(monthly(3), rec).candidates).toEqual([])
    })

    it('bilinen abonelik markası önerilmez, genel marka (Amazon) önerilir', () => {
      expect(scan(monthly(3, { merchant: 'NETFLIX.COM', description: 'Netflix' })).candidates).toEqual([])
      expect(scan(monthly(3, { merchant: 'AMAZON MARKETPLACE', description: 'Amazon' })).candidates).toHaveLength(1)
    })

    it('12 aydan uzun aylık zincir abonelik sayılır', () => {
      expect(scan(monthly(12)).candidates).toHaveLength(1)
      expect(scan(monthly(13)).candidates).toEqual([])
    })

    it('"Taksit değil" denmiş kart + işyeri önerilmez', () => {
      const [c] = scan(monthly(3)).candidates
      expect(c.ignoreKey).toBe(`${CARD}|${c.ignoreKey.split('|')[1]}`)
      expect(findInstallmentRegroups(monthly(3), accounts, [], { ignored: new Set([c.ignoreKey]) }).candidates).toEqual([])
    })
  })
})
