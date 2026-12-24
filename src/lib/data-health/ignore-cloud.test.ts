import { describe, expect, it } from 'vitest'
import { LEGACY_AT, mergeDecisions } from './ignore-cloud'

const T1 = '2026-12-24T10:00:00.000Z', T2 = '2026-12-24T11:00:00+00:00'

describe('"Sorun değil" kararları: cihaz ↔ bulut', () => {
  it('başka cihazda gizlenen burada da gizlenir', () => {
    expect(mergeDecisions({}, [{ id: 'a', ignored: true, updatedAt: T1 }])).toEqual({ merged: { a: { on: true, at: T1 } }, push: [] })
  })
  it('en son karar kazanır, iki yönde de', () => {
    expect(mergeDecisions({ a: { on: true, at: T1 } }, [{ id: 'a', ignored: false, updatedAt: T2 }])).toEqual({ merged: { a: { on: false, at: T2 } }, push: [] })
    expect(mergeDecisions({ a: { on: false, at: T2 } }, [{ id: 'a', ignored: true, updatedAt: T1 }])).toEqual({ merged: { a: { on: false, at: T2 } }, push: ['a'] })
  })
  it('eşitlemeden önceki karar buluta gider ama buluttaki açık kararı ezmez', () => {
    const legacy = { on: true, at: LEGACY_AT }
    expect(mergeDecisions({ a: legacy, b: legacy }, [{ id: 'b', ignored: false, updatedAt: T1 }])).toEqual({ merged: { a: legacy, b: { on: false, at: T1 } }, push: ['a'] })
  })
  it('aynı karar yeniden gönderilmez; damga yazımı farklı olsa da', () => {
    expect(mergeDecisions({ a: { on: true, at: '2026-12-24T11:00:00.000Z' } }, [{ id: 'a', ignored: true, updatedAt: T2 }]).push).toEqual([])
  })
})
