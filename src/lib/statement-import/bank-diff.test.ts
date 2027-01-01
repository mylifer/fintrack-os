import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { bankDiff, statementStamp } from './bank-diff'

const card = { id: 'card', type: 'credit_card' as const, initialBalance: 0, currency: 'TRY' as const }
const bank = { id: 'bank', type: 'checking' as const, initialBalance: 1000, currency: 'TRY' as const }

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), type: 'expense', amount: 0, currency: 'TRY', accountId: 'card',
  description: '', date: '2026-11-01', createdAt: '', updatedAt: '', ...p,
} as Transaction)

const cardStmt = (debt: number, extra: Partial<{ provisional: boolean; mapped: { signature: string; hasBalance: boolean } }> = {}) => ({
  type: 'credit_card' as const, statementDate: '2026-11-20', account: undefined,
  summary: { previous: 0, spending: debt, fees: 0, payments: 0, debt, minPayment: null }, ...extra,
})

describe('bankDiff — kart', () => {
  // 3 taksitli 3.000 ₺ alım: yalnız kesim tarihine kadarki taksit borçtadır
  const txs = [
    tx({ amount: 500, date: '2026-11-03' }),
    tx({ amount: 1000, date: '2026-11-10', installGroupId: 'g', isInstallment: true }),
    tx({ amount: 1000, date: '2026-12-10', installGroupId: 'g', isInstallment: true }),
    tx({ amount: 1000, date: '2027-01-10', installGroupId: 'g', isInstallment: true }),
  ]

  it('kesim tarihindeki borç bankanın dönem borcuyla birebir: fark 0', () => {
    expect(bankDiff(cardStmt(1500), card, txs, 0)).toEqual({ kind: 'card', date: '2026-11-20', before: 1500, after: 1500, bank: 1500, diff: 0, openingFuture: 0 })
  })

  it('eksik faiz satırı: banka 3,25 ₺ fazla borç diyor', () => {
    expect(bankDiff(cardStmt(1503.25), card, txs, 0)?.diff).toBe(3.25)
  })

  it('onayın etkisi sistemdeki borca eklenir', () => {
    const d = bankDiff(cardStmt(1800), card, txs, 300)!
    expect(d.before).toBe(1500)
    expect(d.after).toBe(1800)
    expect(d.diff).toBe(0)
  })

  it('işareti bozuk taksitli iade (borç gibi girilmiş) farkı gösterir', () => {
    const broken = [...txs, tx({ amount: 990, date: '2026-11-15', type: 'expense' })] // iade olması gerekirdi
    expect(bankDiff(cardStmt(1500 - 990), card, broken, 0)?.diff).toBe(-1980)
  })

  it('kesilmemiş dönem, elle eşlenen döküm, kart olmayan hesap: kıyas yok', () => {
    expect(bankDiff(cardStmt(1500, { provisional: true }), card, txs, 0)).toBeNull()
    expect(bankDiff(cardStmt(1500, { mapped: { signature: 'x', hasBalance: true } }), card, txs, 0)).toBeNull()
    expect(bankDiff(cardStmt(1500), bank, txs, 0)).toBeNull()
    expect(bankDiff(cardStmt(1500), { ...card, currency: 'USD' }, txs, 0)).toBeNull()
  })
})

describe('bankDiff — vadesiz', () => {
  const stmt = (closing: number, mapped?: { signature: string; hasBalance: boolean }) => ({
    type: 'checking' as const, statementDate: '2026-11-30', summary: null, mapped,
    account: { iban: '', owner: '', periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: 1000, closingBalance: closing },
  })
  const txs = [
    tx({ accountId: 'bank', amount: 200, date: '2026-11-05' }),
    tx({ accountId: 'bank', amount: 50, date: '2026-12-02' }), // dönem sonrası
  ]

  it('dönem sonu bakiyesi ve onaydan sonraki hali', () => {
    expect(bankDiff(stmt(700), bank, txs, 100)).toEqual({ kind: 'checking', date: '2026-11-30', before: 800, after: 700, bank: 700, diff: 0, openingFuture: 0 })
    expect(bankDiff(stmt(750), bank, txs, 100)?.diff).toBe(50)
  })

  it('bakiye sütunu okunmayan elle eşlenmiş dökümde kıyas yok', () => {
    expect(bankDiff(stmt(700, { signature: 'x', hasBalance: false }), bank, txs, 0)).toBeNull()
  })
})

describe('statementStamp — otomatik mutabakat', () => {
  const at = '2026-12-20T10:00:00.000Z'
  it('fark sıfırsa damga; kartta bakiye borcun eksisi', () => {
    expect(statementStamp({ kind: 'card', date: '2026-12-10', before: 0, after: 4250.5, bank: 4250.5, diff: 0 }, at))
      .toEqual({ at, through: '2026-12-10', balance: -4250.5, diff: 0 })
    expect(statementStamp({ kind: 'checking', date: '2026-11-30', before: 0, after: 1200, bank: 1200, diff: 0 }, at))
      .toEqual({ at, through: '2026-11-30', balance: 1200, diff: 0 })
  })
  it('fark varsa ya da kıyas yapılamıyorsa damga yok', () => {
    expect(statementStamp({ kind: 'card', date: '2026-12-10', before: 0, after: 100, bank: 100.01, diff: 0.01 }, at)).toBeNull()
    expect(statementStamp(null, at)).toBeNull()
  })
})
