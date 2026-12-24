import { describe, it, expect } from 'vitest'
import { scanDataHealth, findingId } from './scan'
import type { Account, Debt, Transaction } from '@/types'

let seq = 0
function tx(over: Partial<Transaction> = {}): Transaction {
  seq += 1
  return {
    id: `t-${seq}`,
    type: 'expense',
    amount: 100,
    currency: 'TRY',
    date: '2026-01-15',
    accountId: 'kart',
    description: `İşlem ${seq}`,
    isInstallment: false,
    createdAt: '2026-01-15T00:00:00.000Z',
    updatedAt: '2026-01-15T00:00:00.000Z',
    ...over,
  }
}

const accounts = [{ id: 'kart', name: 'Akbank Kart', type: 'credit_card', currency: 'TRY' }] as unknown as Account[]

function group(amounts: number[], groupId: string): Transaction[] {
  return amounts.map((amount, i) => tx({
    amount, description: 'Teknosa', isInstallment: true, installGroupId: groupId,
    installIndex: i + 1, installTotal: amounts.length, date: `2026-0${i + 1}-15`,
  }))
}

describe('scanDataHealth', () => {
  it('temiz veride bulgu yok', () => {
    const transactions = [...group([400, 400, 400], 'g1'), tx({ description: 'Migros', amount: 412.5 })]
    expect(scanDataHealth({ transactions, accounts, recurring: [], debts: [] })).toEqual([])
  })

  it('sapan taksit ve borç ödemesi kaymasını kararlı anahtarlarla bildirir', () => {
    const debts = [{ id: 'd1', name: 'Kredi', totalAmount: 1000, paidAmount: 0, isSettled: false }] as unknown as Debt[]
    const transactions = [
      ...group([400, 1400, 400], 'g2'),
      tx({ description: 'Kredi taksiti', amount: 200, debtId: 'd1', accountId: 'vadesiz' }),
    ]
    const ids = scanDataHealth({ transactions, accounts, recurring: [], debts }).map(findingId)
    expect(ids).toContain('taksit-tutar:g2|amount')
    expect(ids).toContain('borc:d1')
    // İkinci tarama aynı kimlikleri verir: gizleme tercihi kalıcı olabilir
    expect(scanDataHealth({ transactions, accounts, recurring: [], debts }).map(findingId)).toEqual(ids)
  })

  it('aynı günde aynı işyerinden iki kez düşen harcamayı mükerrer sayar', () => {
    const a = tx({ description: 'Migros', merchant: 'Migros', amount: 412.5, date: '2026-12-14' })
    const b = tx({ description: 'Migros', merchant: 'Migros', amount: 412.5, date: '2026-12-14' })
    const checks = scanDataHealth({ transactions: [a, b], accounts, recurring: [], debts: [] }).map(f => f.check)
    expect(checks).toContain('mukerrer')
  })

  it('"sorun değil" denmiş bulgu sayılmaz, diğerleri kalır', () => {
    const debts = [{ id: 'd1', name: 'Kredi', totalAmount: 1000, paidAmount: 0, isSettled: false }] as unknown as Debt[]
    const transactions = [
      ...group([400, 1400, 400], 'g3'),
      tx({ description: 'Kredi taksiti', amount: 200, debtId: 'd1', accountId: 'vadesiz' }),
    ]
    const ids = scanDataHealth({ transactions, accounts, recurring: [], debts, ignored: new Set(['taksit-tutar:g3|amount']) }).map(findingId)
    expect(ids).not.toContain('taksit-tutar:g3|amount')
    expect(ids).toContain('borc:d1')
  })

  it('son ekstreyle tutmayan borç bulgudur; "sorun değil" tutar değişene dek susar', () => {
    const statements = [{ id: 's', accountId: 'kart', committedAt: '2026-02-01T00:00:00Z', statement: { type: 'credit_card', statementDate: '2026-01-31', summary: { debt: 700 }, lines: [] } }] as never
    const scan = (amount: number, ignored?: string) => scanDataHealth({
      transactions: [tx({ amount })], accounts, recurring: [], debts: [], statements, ignored: new Set(ignored ? [ignored] : []),
    }).map(findingId)
    expect(scan(700)).toEqual([])
    expect(scan(600)).toEqual(['banka:kart|10000'])
    expect(scan(600, 'banka:kart|10000')).toEqual([])
    expect(scan(500, 'banka:kart|10000')).toEqual(['banka:kart|20000'])
  })
})
