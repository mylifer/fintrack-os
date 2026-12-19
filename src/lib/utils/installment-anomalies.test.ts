import { describe, it, expect } from 'vitest'
import { findInstallmentAnomalies } from './installment-anomalies'
import { splitInstallments, splitMoney } from './money'
import type { Transaction } from '@/types'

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
    description: 'Teknosa',
    isInstallment: false,
    createdAt: '2026-01-15T00:00:00.000Z',
    updatedAt: '2026-01-15T00:00:00.000Z',
    ...over,
  }
}

/** Verilen tutarlarla tam bir taksit grubu (1…n). */
function group(amounts: number[], groupId = 'g', over: Partial<Transaction> = {}): Transaction[] {
  return amounts.map((amount, i) => tx({
    amount, isInstallment: true, installGroupId: groupId, installIndex: i + 1, installTotal: amounts.length,
    date: `2026-${String(i + 1).padStart(2, '0')}-15`, ...over,
  }))
}

describe('findInstallmentAnomalies', () => {
  it('banka kuralıyla bölünmüş grup temizdir (kalan ilk taksitte)', () => {
    expect(findInstallmentAnomalies(group(splitInstallments(12000.1, 6)))).toEqual([])
  })

  it('eski kuralla (kuruşlar ilk taksitlere) bölünmüş grup da temizdir', () => {
    expect(findInstallmentAnomalies(group(splitMoney(15412.99, 9)))).toEqual([])
  })

  it('iade grubu (negatif tutarlar) aynı kuralla denetlenir ve temizdir', () => {
    expect(findInstallmentAnomalies(group([-400, -400, -400]))).toEqual([])
  })

  it('sapan taksit tutarını bulur', () => {
    const [a] = findInstallmentAnomalies(group([400, 1400, 400]))
    expect(a.kind).toBe('amount')
    expect(a.detail).toContain('2. taksit')
    expect(a.description).toBe('Teknosa')
  })

  it('taksit sayısı kadar kuruştan büyük farkı sapma sayar', () => {
    // 3 taksit: en çok 2 kuruş kalan olabilir; 3 kuruş fark sapmadır
    expect(findInstallmentAnomalies(group([400.02, 400, 400]))).toEqual([])
    expect(findInstallmentAnomalies(group([400.03, 400, 400]))[0]?.kind).toBe('amount')
  })

  it('eksik taksiti bulur', () => {
    const rows = group([500, 500, 500, 500]).filter(t => t.installIndex !== 3)
    const [a] = findInstallmentAnomalies(rows)
    expect(a.kind).toBe('missing')
    expect(a.detail).toContain('3. taksit eksik')
  })

  it('iki kez girilmiş taksiti bulur', () => {
    const rows = group([500, 500, 500])
    rows.push(tx({ ...rows[1], id: 'kopya' }))
    const [a] = findInstallmentAnomalies(rows)
    expect(a.kind).toBe('duplicate')
    expect(a.detail).toContain('2. taksit')
  })

  it('taksit sayısı tutmayan satırları bulur', () => {
    const rows = group([500, 500, 500])
    rows[2] = { ...rows[2], installTotal: 6 }
    expect(findInstallmentAnomalies(rows)[0]?.kind).toBe('count')
  })

  it('işareti karışık grubu atlar (iade işareti onarımının konusu)', () => {
    expect(findInstallmentAnomalies(group([-400, 400, 400]))).toEqual([])
  })

  it('silinmiş satırları saymaz', () => {
    const rows = group([500, 500, 500])
    rows.push(tx({ ...rows[0], id: 'silinmis', amount: 9000, deleted_at: '2026-02-01T00:00:00Z' }))
    expect(findInstallmentAnomalies(rows)).toEqual([])
  })

  it('her grubu ayrı değerlendirir', () => {
    const out = findInstallmentAnomalies([...group([300, 300], 'a'), ...group([300, 900], 'b')])
    expect(out.map(a => a.groupId)).toEqual(['b'])
  })
})
