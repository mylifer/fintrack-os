import { describe, it, expect } from 'vitest'
import { planUndo, undoneBatches } from './activity-undo'
import type { ActivityLogEntry } from '@/types'

const AT = '2026-12-04T10:00:00.000Z'
const e = (over: Partial<ActivityLogEntry>): ActivityLogEntry => ({
  id: Math.random().toString(36), at: AT, entity: 'accounts', entityId: 'a1', action: 'update',
  changes: {}, batchId: 'b1', rowUpdatedAt: 'u1', ...over,
})
const cur = (rows: Record<string, Record<string, unknown>>) => new Map(Object.entries(rows))

describe('planUndo', () => {
  it('oluşturmayı geri almak kaydı siler', () => {
    const plan = planUndo([e({ action: 'create', changes: { name: [null, 'X'] } })], cur({ 'accounts:a1': { updatedAt: 'u1', name: 'X' } }), AT)
    expect(plan.ops).toEqual([{ table: 'accounts', id: 'a1', patch: { deleted_at: AT } }])
    expect(plan.conflicts).toEqual([])
  })

  it('düzenlemeyi geri almak alanları eski değerine döndürür', () => {
    const plan = planUndo([e({ changes: { name: ['Eski', 'Yeni'], initialBalance: [100, 200] } })],
      cur({ 'accounts:a1': { updatedAt: 'u1', name: 'Yeni', initialBalance: 200 } }), AT)
    expect(plan.ops[0].patch).toEqual({ name: 'Eski', initialBalance: 100 })
  })

  it('silmeyi geri almak kaydı geri getirir', () => {
    const plan = planUndo([e({ action: 'delete', changes: { deleted_at: [null, AT] } })],
      cur({ 'accounts:a1': { updatedAt: 'u1', deleted_at: AT } }), AT)
    expect(plan.ops[0].patch).toEqual({ deleted_at: null })
  })

  it('sonradan değişen kayıt çakışma olarak bildirilir', () => {
    const plan = planUndo([e({ label: 'Garanti', changes: { name: ['A', 'B'] } })],
      cur({ 'accounts:a1': { updatedAt: 'u2', name: 'C' } }), AT)
    expect(plan.conflicts).toEqual(['Garanti'])
    expect(plan.ops[0].patch).toEqual({ name: 'A' })
  })

  it('damga biçimi farkı (Z / +00:00) çakışma sayılmaz (iPhone kaydı)', () => {
    const plan = planUndo([e({ changes: { name: ['A', 'B'] }, rowUpdatedAt: '2026-12-01T10:00:00.000Z' })],
      cur({ 'accounts:a1': { updatedAt: '2026-12-01T10:00:00+00:00', name: 'B' } }), AT)
    expect(plan.conflicts).toEqual([])
  })

  it('aynı grupta zincirlenen değişiklikte en baştaki değere döner', () => {
    const plan = planUndo([
      e({ changes: { name: ['B', 'C'] }, rowUpdatedAt: 'u2' }),
      e({ changes: { name: ['A', 'B'] }, rowUpdatedAt: 'u1' }),
    ], cur({ 'accounts:a1': { updatedAt: 'u2', name: 'C' } }), AT)
    expect(plan.ops[0].patch).toEqual({ name: 'A' })
    expect(plan.conflicts).toEqual([])
  })

  it('kırpılmış değer içeren grup geri alınmaz; olmayan kayıt atlanır', () => {
    expect(planUndo([e({ partial: true })], cur({}), AT).blocked).toBeTruthy()
    const plan = planUndo([e({ changes: { name: ['A', 'B'] } })], cur({}), AT)
    expect(plan.ops).toEqual([])
    expect(plan.skipped).toBe(1)
  })

  it('başka alandaki kayda dokunan satır geri alınmaz (paylaşılan alandan uydurma kayıt)', () => {
    const forged = e({ workspaceId: 'ws-aile', changes: { workspaceId: ['ws-aile', 'ws-kisisel'], name: ['X', 'Kasa'] } })
    for (const workspaceId of ['ws-kisisel', null, undefined]) {
      const plan = planUndo([forged], cur({ 'accounts:a1': { updatedAt: 'u1', name: 'Kasa', workspaceId } }), AT)
      expect(plan.ops).toEqual([])
      expect(plan.blocked).toContain('başka bir çalışma alanında')
    }
    // Uydurma "oluşturma" kaydı kişisel kaydı silemez; aynı gruptaki gerçek satır da onu geçiremez
    const plan = planUndo([
      e({ workspaceId: 'ws-kisisel', changes: { name: ['A', 'Kasa'] } }),
      e({ workspaceId: 'ws-aile', action: 'create' }),
    ], cur({ 'accounts:a1': { updatedAt: 'u1', name: 'Kasa', workspaceId: 'ws-kisisel' } }), AT)
    expect(plan.blocked).toBeTruthy()
  })

  it('aynı alandaki kayıt ve alanı yazılmamış eski kayıt eskisi gibi geri alınır', () => {
    const row = { updatedAt: 'u1', name: 'B' }
    const change = { name: ['A', 'B'] as [unknown, unknown] }
    expect(planUndo([e({ workspaceId: 'ws1', changes: change })], cur({ 'accounts:a1': { ...row, workspaceId: 'ws1' } }), AT).ops[0].patch).toEqual({ name: 'A' })
    expect(planUndo([e({ workspaceId: null, changes: change })], cur({ 'accounts:a1': { ...row, workspaceId: 'ws1' } }), AT).ops[0].patch).toEqual({ name: 'A' })
  })

  it('kimlik, sahiplik ve sürüm damgası geri yazılmaz', () => {
    const plan = planUndo([e({ changes: { id: ['a9', 'a1'], user_id: ['u9', 'u1'], updatedAt: ['z', 'u1'], name: ['A', 'B'] } })],
      cur({ 'accounts:a1': { id: 'a1', updatedAt: 'u1', user_id: 'u1', name: 'B' } }), AT)
    expect(plan.ops).toEqual([{ table: 'accounts', id: 'a1', patch: { name: 'A' } }])
  })

  it('geri alınan gruplar undoOf ile bulunur', () => {
    expect([...undoneBatches([e({ undoOf: 'b0' }), e({})])]).toEqual(['b0'])
  })
})

describe('planUndo — borca bağlı işlem (veri denetimi #5)', () => {
  it('borç yaması aynı grupta değilse (eski kayıt) geri alınmaz, elle kontrol istenir', () => {
    const plan = planUndo(
      [e({ entity: 'transactions', entityId: 't1', action: 'create', label: 'Kredi ödemesi', rowUpdatedAt: 'u1' })],
      cur({ 'transactions:t1': { id: 't1', debtId: 'd1', updatedAt: 'u1' } }), AT,
    )
    expect(plan.ops).toEqual([])
    expect(plan.blocked).toMatch(/Elle kontrol et/)
    expect(plan.blocked).toMatch(/Kredi ödemesi/)
  })
  it('borç değişikliği aynı gruptaysa işlem ve borç birlikte geri alınır', () => {
    const plan = planUndo([
      e({ entity: 'transactions', entityId: 't1', action: 'create', label: 'Kredi ödemesi', rowUpdatedAt: 'u1' }),
      e({ entity: 'debts', entityId: 'd1', action: 'update', changes: { paidAmount: [0, 200] }, rowUpdatedAt: 'v1' }),
    ], cur({
      'transactions:t1': { id: 't1', debtId: 'd1', updatedAt: 'u1' },
      'debts:d1': { id: 'd1', paidAmount: 200, updatedAt: 'v1' },
    }), AT)
    expect(plan.blocked).toBeNull()
    expect(plan.ops).toEqual([
      { table: 'transactions', id: 't1', patch: { deleted_at: AT } },
      { table: 'debts', id: 'd1', patch: { paidAmount: 0 } },
    ])
  })
  it('borcu değiştirilmiş düzenleme: eski ya da yeni borç grupta yoksa engellenir', () => {
    const plan = planUndo([
      e({ entity: 'transactions', entityId: 't1', changes: { debtId: ['d0', 'd1'] }, rowUpdatedAt: 'u1' }),
      e({ entity: 'debts', entityId: 'd1', changes: { paidAmount: [0, 200] }, rowUpdatedAt: 'v1' }),
    ], cur({
      'transactions:t1': { id: 't1', debtId: 'd1', updatedAt: 'u1' },
      'debts:d1': { id: 'd1', paidAmount: 200, updatedAt: 'v1' },
    }), AT)
    expect(plan.blocked).not.toBeNull()
  })
})
