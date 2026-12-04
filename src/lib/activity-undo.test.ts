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

  it('geri alınan gruplar undoOf ile bulunur', () => {
    expect([...undoneBatches([e({ undoOf: 'b0' }), e({})])]).toEqual(['b0'])
  })
})
