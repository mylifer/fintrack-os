import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { documentFileError, documentPath, documentTypeOf, sha256Hex, statementDocMeta } from './account-documents'
import type { ParsedStatement, StatementLine } from '@/lib/statement-import/statement'

const line = (index: number, date: string | null, amount: number | null): StatementLine => ({
  index, date, description: `satır ${index}`, amount, bonus: null, installment: null, foreign: null, kind: 'purchase',
})

const card: ParsedStatement = {
  bank: 'garanti', bankLabel: 'Garanti BBVA', type: 'credit_card', currency: 'TRY', cards: ['1234'],
  statementDate: '2026-11-20', dueDate: '2026-11-30', prevStatementDate: '2026-10-20', nextStatementDate: null, nextDueDate: null,
  summary: { previous: 1000, spending: 300.3, fees: 0, payments: -1000, debt: 300.3, minPayment: 120 },
  lines: [line(0, '2026-10-25', 100.1), line(1, '2026-11-02', 200.2), line(2, null, null), line(3, '2026-11-05', -1000)],
  check: { ok: true, computed: 300.3, expected: 300.3, diff: 0, issues: [] },
}

describe('documentTypeOf / documentFileError', () => {
  it('türü önce uzantıdan alır (Windows CSV\'yi Excel diye bildiriyor)', () => {
    expect(documentTypeOf({ name: 'dokum.CSV', type: 'application/vnd.ms-excel' })).toBe('text/csv')
    expect(documentTypeOf({ name: 'ekstre.pdf', type: '' })).toBe('application/pdf')
    expect(documentTypeOf({ name: 'adsız', type: 'image/png' })).toBe('image/png')
    expect(documentTypeOf({ name: 'virus.exe', type: 'application/octet-stream' })).toBeNull()
  })

  it('boyut ve tür sınırları', () => {
    expect(documentFileError({ name: 'a.pdf', type: 'application/pdf', size: 1000 })).toBeNull()
    expect(documentFileError({ name: 'a.pdf', type: 'application/pdf', size: 21 * 1024 * 1024 })).toMatch(/20 MB/)
    expect(documentFileError({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toMatch(/boş/)
    expect(documentFileError({ name: 'a.zip', type: 'application/zip', size: 10 })).toMatch(/PDF/)
  })

  it('yol kullanıcı klasöründe, uzantı türden', () => {
    expect(documentPath('u1', 'd1', 'application/pdf')).toBe('u1/d1.pdf')
    expect(documentPath('u1', 'd1', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('u1/d1.xlsx')
  })
})

describe('sha256Hex', () => {
  it('bilinen özet', async () => {
    const buf = new TextEncoder().encode('abc').buffer as ArrayBuffer
    expect(await sha256Hex(buf)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('statementDocMeta', () => {
  it('kart ekstresi: dönem, bankanın rakamları ve kuruşla toplanan satır toplamı', () => {
    const m = statementDocMeta(card)
    expect(m.kind).toBe('statement')
    expect(m.bank).toBe('garanti')
    expect(m.statementDate).toBe('2026-11-20')
    expect(m.periodStart).toBe('2026-10-20')
    expect(m.periodEnd).toBe('2026-11-20')
    expect(m.summary).toMatchObject({
      bankLabel: 'Garanti BBVA', cards: ['1234'], dueDate: '2026-11-30',
      previous: 1000, debt: 300.3, minPayment: 120, payments: -1000,
      checkOk: true, checkDiff: 0, lineCount: 4, lineTotal: -699.7,
    })
  })

  it('dönem içi liste: tür period, tutarlılık kontrolü yazılmaz, dönem satır tarihlerinden', () => {
    const m = statementDocMeta({ ...card, provisional: true, prevStatementDate: null, statementDate: '', summary: null })
    expect(m.kind).toBe('period')
    expect(m.periodStart).toBe('2026-10-25')
    expect(m.periodEnd).toBe('2026-11-05')
    expect(m.statementDate).toBe('2026-11-05')
    expect(m.summary?.checkOk).toBeUndefined()
  })

  it('vadesiz döküm: IBAN ve dönem başı/sonu bakiyesi', () => {
    const m = statementDocMeta({
      ...card, type: 'checking', cards: [], summary: null,
      account: { iban: 'TR00', owner: 'X', periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: 500, closingBalance: 750.5 },
    })
    expect(m.kind).toBe('account')
    expect(m.periodStart).toBe('2026-11-01')
    expect(m.periodEnd).toBe('2026-11-30')
    expect(m.summary).toMatchObject({ iban: 'TR00', openingBalance: 500, closingBalance: 750.5 })
  })

  it('elle eşlenen döküm: toplam kontrolü yapılamadığı için tutarlılık yazılmaz', () => {
    const m = statementDocMeta({ ...card, mapped: { signature: 'x', hasBalance: true } })
    expect(m.summary?.checkOk).toBeUndefined()
  })
})
