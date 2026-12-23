import { describe, expect, it } from 'vitest'
import type { ActivityLogEntry } from '@/types'
import { describeActivity, groupActivities, undoEffect, type ActivityNames } from './activity-view'

let n = 0
const e = (p: Partial<ActivityLogEntry>): ActivityLogEntry => ({
  id: `e${++n}`, at: '2026-12-19T10:43:00.000Z', entity: 'transactions', entityId: `t${n}`, action: 'create', source: 'form', changes: {}, ...p,
})
const tx = (o: Record<string, unknown>) => Object.fromEntries(Object.entries({ currency: 'TRY', ...o }).map(([k, v]) => [k, [null, v]])) as ActivityLogEntry['changes']
const NAMES: Record<string, string> = { ode: 'Odeabank Kart', gar: 'Garanti', mar: 'Market', aile: 'Aile' }
const names: ActivityNames = {
  row: () => undefined, name: id => NAMES[id], value: (_f, v) => (typeof v === 'string' ? NAMES[v] ?? v : String(v ?? '—')), fieldLabel: f => (f === 'categoryId' ? 'Kategori' : f),
}
const view = (rows: ActivityLogEntry[], i = 0, nm = names) => {
  const groups = groupActivities(rows, nm.row)
  return describeActivity(groups[i], new Map(groups.map(g => [g.key, g])), nm)
}
const importRows = () => [
  e({ batchId: 'b1', source: 'import', label: 'Migros', changes: tx({ accountId: 'ode', type: 'expense', amount: 1260.1 }) }),
  e({ batchId: 'b1', source: 'import', label: 'Shell', changes: tx({ accountId: 'ode', type: 'expense', amount: 579.9 }) }),
]
const stamp = (o: Partial<ActivityLogEntry> = {}) => e({
  at: '2026-12-19T10:44:10.000Z', batchId: 'b2', entity: 'accounts', entityId: 'ode', action: 'update', source: 'import',
  label: 'Odeabank Kart', changes: { reconciliations: [null, [{}]] }, ...o,
})

describe('işlem kaydı: gruplama', () => {
  it('ekstre ve hemen ardından gelen bakiye damgası tek eylemdir', () => {
    const groups = groupActivities([...importRows(), stamp()], names.row)
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('b1')
    expect(groups[0].entries).toHaveLength(3)
  })

  it('başka hesabın, geç atılan ya da geri alınmış damga ayrı kalır', () => {
    expect(groupActivities([...importRows(), stamp({ entityId: 'gar' })], names.row)).toHaveLength(2)
    expect(groupActivities([...importRows(), stamp({ at: '2026-12-19T12:00:00.000Z' })], names.row)).toHaveLength(2)
    expect(groupActivities([...importRows(), stamp(), e({ at: '2026-12-20T10:00:00.000Z', source: 'undo', undoOf: 'b2' })], names.row)).toHaveLength(3)
  })

  it('hesabın başka bir alanı değiştiyse ekstreye katılmaz', () => {
    expect(groupActivities([...importRows(), stamp({ changes: { reconciliations: [null, []], name: ['a', 'b'] } })], names.row)).toHaveLength(2)
  })

  it('gün yereldir: gece yarısından sonrası yeni güne yazılır', () => {
    const at = new Date(2026, 11, 13, 0, 30)
    expect(groupActivities([e({ at: at.toISOString() })], names.row)[0].day).toBe('2026-12-13')
  })
})

describe('işlem kaydı: anlatım', () => {
  it('ekstre: hangi hesap, ne kadar', () => {
    expect(view([...importRows(), stamp()])).toMatchObject({
      kind: 'import', accountId: 'ode', title: 'Odeabank Kart ekstresi yüklendi',
      sub: '2 işlem eklendi, bakiye bankayla tuttu', amount: { value: -1840, currency: 'TRY', signed: true },
    })
  })

  it('düzenleme: eski ve yeni değer; hesap kaydın şu anki hâlinden bulunur', () => {
    const nm = { ...names, row: () => ({ accountId: 'gar', type: 'expense', amount: 50, currency: 'TRY' }) }
    expect(view([e({ action: 'update', label: 'Ayşe Kaya', changes: { categoryId: ['mar', 'aile'] } })], 0, nm)).toMatchObject({
      kind: 'update', accountId: 'gar', title: 'Ayşe Kaya işlemi düzenlendi', sub: 'Kategori: Market → Aile', amount: { value: -50 },
    })
  })

  it('transfer: iki hesap, işaretsiz tutar', () => {
    expect(view([e({ label: 'Kart ödemesi', changes: tx({ accountId: 'gar', toAccountId: 'ode', type: 'transfer', amount: 100 }) })])).toMatchObject({
      title: 'Kart ödemesi işlemi eklendi', sub: 'Garanti → Odeabank Kart', amount: { value: 100, signed: false },
    })
  })

  it('toplu değişiklik ve işlem dışı kayıt', () => {
    expect(view(['A', 'B', 'C'].map(label => e({ batchId: 'x', action: 'update', label })))).toMatchObject({ title: '3 işlem düzenlendi', sub: 'A, B ve 1 tane daha', amount: null })
    expect(view([e({ entity: 'budgets', label: 'Market' })])).toMatchObject({ title: 'Market bütçesi eklendi', entity: 'budgets', accountId: null })
  })

  it('farklı para birimleri toplanmaz', () => {
    expect(view([
      e({ batchId: 'x', source: 'import', changes: tx({ accountId: 'ode', type: 'expense', amount: 1 }) }),
      e({ batchId: 'x', source: 'import', changes: tx({ accountId: 'ode', type: 'expense', amount: 1, currency: 'USD' }) }),
    ]).amount).toBeNull()
  })

  it('geri alma, neyi geri aldığını söyler', () => {
    const undo = e({ at: '2026-12-20T10:00:00.000Z', batchId: 'u', source: 'undo', undoOf: 'b1', action: 'delete' })
    expect(view([...importRows(), undo])).toMatchObject({ kind: 'undo', title: 'Geri alındı: Odeabank Kart ekstresi yüklendi', accountId: 'ode' })
  })

  it('geri alınca ne olacağı', () => {
    expect(undoEffect([...importRows(), stamp()])).toBe('2 işlem silinir, 1 kayıt önceki hâline döner. Geri almayı da sonradan geri alabilirsin.')
  })
})

describe('işlem kaydı: Ödeme Takibi', () => {
  const occ = (o: Record<string, unknown>, p: Partial<ActivityLogEntry> = {}) =>
    e({ entity: 'payment_occurrences', label: null, changes: tx({ currency: undefined, targetKind: 'card', targetId: 'ode', month: '2026-11', ...o }), ...p })

  it('hangi kart, hangi ay, ne oldu', () => {
    expect(view([occ({ status: 'skipped' })])).toMatchObject({
      title: 'Odeabank Kart Kasım 2026 ödemesi atlandı', accountId: 'ode', sub: null,
    })
    expect(view([occ({ status: 'paid', paidAmount: 500 })])).toMatchObject({
      title: 'Odeabank Kart Kasım 2026 ödemesi "ödendi" işaretlendi', sub: 'paidAmount: 500',
    })
  })

  it('düzenlemede kart ve ay kaydın şu anki hâlinden bulunur; silinmiş borç adsız kalmaz', () => {
    const nm = { ...names, row: () => ({ targetKind: 'debt', targetId: 'yok', month: '2026-10' }) }
    expect(view([occ({}, { action: 'update', changes: { status: ['paid', null] } })], 0, nm).title)
      .toBe('Silinmiş borç Ekim 2026 ödemesinin "ödendi" işareti kaldırıldı')
  })

  it('geri almanın para hareketi olmadığını söyler', () => {
    expect(undoEffect([occ({ status: 'skipped' })])).toContain('Hesaplarındaki para hareketlerine dokunulmaz')
    expect(undoEffect(importRows())).not.toContain('dokunulmaz')
  })

  it('bütçe kategorisiyle anılır', () => {
    expect(view([e({ entity: 'budgets', label: null, changes: tx({ categoryId: 'mar', amount: 5 }) })]).title).toBe('Market bütçesi eklendi')
  })
})
