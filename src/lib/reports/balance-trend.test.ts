import { describe, it, expect, beforeAll, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { addMonths, format } from 'date-fns'
import type { Account, Transaction, PriceData } from '@/types'
import { buildTrendData } from './balance-trend'
import { setBaseRates } from '@/lib/utils/fx'

const day = (months: number) => format(addMonths(new Date(), months), 'yyyy-MM-dd')

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 0, currency: 'TRY', date: day(0),
  accountId: 'cc', description: '', isInstallment: false, createdAt: '', updatedAt: '', ...o,
})

beforeAll(() => {
  setBaseRates({ usdTry: 34.5, eurTry: 37, gbpTry: 43, goldGramTry: 0, updatedAt: 0 } as PriceData)
})

/* Raporlar "Net Varlık Trendi": seri, kredi kartının vadesi gelmemiş
   taksitlerini de borç sayar (kullanıcı talebi, 15 Ara 2026) ve son nokta
   dashboard'daki Net Varlık kartıyla aynı değeri verir.

   Kurulum: 50.000 ₺ banka + 12.000 ₺ / 6 taksit, 2 ay önce başlamış.
   3 taksit işlendi (bakiye −6.000), 3'ü gelecek (6.000). */
describe('buildTrendData — taksitler dahil net varlık', () => {
  const bank = { id: 'bank', type: 'checking', currency: 'TRY', initialBalance: 50000, balance: 50000 } as Account
  const card = { id: 'cc', type: 'credit_card', currency: 'TRY', creditLimit: 60000, initialBalance: 0, balance: -6000 } as Account
  const txs = Array.from({ length: 6 }, (_, i) => tx({
    id: `i${i}`, amount: 2000, amountTry: 2000, date: day(i - 2),
    isInstallment: true, installTotal: 6, installIndex: i + 1, installGroupId: 'G',
  }))
  const build = () => buildTrendData(
    [bank, card], txs, { from: day(-3), to: day(0) }, 'all', null, [], {}, [],
  )

  it('son nokta = 50.000 − 12.000 (ham bakiyeyle 44.000 çıkardı)', () => {
    const pts = build()
    expect(pts.at(-1)!.balance).toBe(38000)
  })

  it('taksit vadesi gelen günlerde sahte düşüş yok: satın almadan sonrası düz', () => {
    const pts = build()
    // Alışverişten sonraki noktaların hepsi aynı: taksitin vadesi geldiği gün
    // bakiye ve taksit yükü aynı tutarda azalır, net değişmez. Alışverişten
    // önceki noktalar 50.000'de durur (yükümlülük henüz doğmamıştı).
    expect(new Set(pts.map(p => p.balance))).toEqual(new Set([50000, 38000]))
    // Değer bir kez düşer ve bir daha oynamaz
    const changes = pts.filter((p, i) => i > 0 && p.balance !== pts[i - 1].balance)
    expect(changes).toHaveLength(1)
    expect(changes[0].balance).toBe(38000)
  })

  it('satın almadan önce net varlık 50.000 (taksit yükü henüz doğmamıştı)', () => {
    const pts = build()
    expect(pts[0].balance).toBe(50000)
  })
})
