import { describe, it, expect } from 'vitest'
import { txIdFromSeed, type DraftTx, type PlanRow, type RowOption } from './classify'
import { buildHistoryCommit, changedRows, skippedAsOf, touchingChoiceCount, transactionsAsOf, type CommittedBaseline } from './history'
import type { RowEdit } from './commit'
import type { Transaction } from '@/types'

const draft = (seed: string, extra: Partial<DraftTx> = {}): DraftTx => ({
  type: 'expense', amount: 100, date: '2026-10-21', description: 'ATM', merchant: 'ATM',
  categoryId: 'c-nakit', idSeed: seed, editable: true, ...extra,
} as DraftTx)
const row = (key: string, seed: string, status: PlanRow['status'] = 'review'): PlanRow => {
  const create: RowOption = { key: 'create', label: 'Gir', actions: [{ type: 'create', draft: draft(seed) }] }
  const income: RowOption = { key: 'income', label: 'Gelir olarak gir', actions: [{ type: 'create', draft: draft(seed, { type: 'income' }) }] }
  const skip: RowOption = { key: 'skip', label: 'Girme', actions: [] }
  return {
    key, lines: [0], status, kind: 'unknown', date: '2026-10-21', amount: 100, bonus: null,
    title: 'ATM', raw: 'ATM', reason: '', options: [create, income, skip], recommended: null,
    defaultOption: status === 'new' ? 0 : null, sideEffects: [], stableKey: `s-${key}`,
  } as PlanRow
}
const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id, type: 'expense', amount: 100, amountTry: 100, currency: 'TRY', date: '2026-10-21', accountId: 'acc',
  description: 'ATM', isInstallment: false, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z', ...extra,
} as Transaction)

const base = (choices: Record<string, string>, ownTxIds: string[] = []): CommittedBaseline => ({
  ownTxIds: new Set(ownTxIds), committedAt: '2026-11-01T10:00:00Z', choices, edits: {},
})

const commit = (rows: PlanRow[], choices: Record<string, string>, b: CommittedBaseline, existing: Transaction[], liveMatches = new Map<string, string[]>()) =>
  buildHistoryCommit({
    rows, choices, edits: {}, accountId: 'acc', existing: new Map(existing.map(t => [t.id, t])), people: [],
    nowIso: '2026-11-16T00:00:00Z', todayStr: '2026-11-16', newId: () => 'p', base: b, liveMatches,
  })

describe('yüklenmiş ekstre: onay anındaki kayıtlar', () => {
  it('bu ekstrenin girdikleri ve onaydan sonra girilenler eşleşmeye katılmaz', () => {
    const txs = [tx('own'), tx('older', { createdAt: '2026-10-01T00:00:00Z' }), tx('later', { createdAt: '2026-11-10T00:00:00Z' })]
    expect(transactionsAsOf(txs, base({}, ['own'])).map(t => t.id)).toEqual(['older'])
  })

  it('"girme" hafızasından yalnız bu ekstrede karar verilen satırlar düşer', () => {
    const rows = [row('L0', 'a'), row('L1', 'b')]
    expect([...skippedAsOf(new Set(['s-L0', 's-L1', 'başka']), rows, { L0: 'skip' })].sort()).toEqual(['başka', 's-L1'])
  })

  it('değişen satırlar: karar ya da düzenleme farklı olanlar', () => {
    const rows = [row('L0', 'a'), row('L1', 'b'), row('L2', 'c', 'new')]
    const b = base({ L0: 'skip', L1: 'create' })
    expect(changedRows(rows, { L0: 'skip', L1: 'create' }, {}, b)).toEqual([])
    expect(changedRows(rows, { L0: 'create', L1: 'create' }, {}, b).map(r => r.key)).toEqual(['L0'])
    expect(changedRows(rows, { L0: 'skip', L1: 'create' }, { L1: { description: 'x' } }, b).map(r => r.key)).toEqual(['L1'])
    // Otomatik satırda varsayılan ile aynı seçim değişiklik sayılmaz
    expect(changedRows(rows, { L0: 'skip', L1: 'create', L2: 'create' }, {}, b)).toEqual([])
  })
})

describe('yüklenmiş ekstrede kararı değiştirip kaydetmek', () => {
  const idA = txIdFromSeed('a')
  const idB = txIdFromSeed('b')

  it('hiçbir şey değişmediyse hiçbir şey yazılmaz (sonradan düzenlenen kayda dokunulmaz)', () => {
    const rows = [row('L0', 'a'), row('L1', 'b')]
    const res = commit(rows, { L0: 'skip', L1: 'create' }, base({ L0: 'skip', L1: 'create' }, [idB]), [tx(idB, { description: 'elle düzeltildi' })])
    expect(res.ops).toEqual([])
    expect(res.changed).toBe(0)
  })

  it('"Girme" → "Gir": yalnız o satır girilir, hafızadan çıkar', () => {
    const rows = [row('L0', 'a'), row('L1', 'b')]
    const res = commit(rows, { L0: 'create', L1: 'create' }, base({ L0: 'skip', L1: 'create' }, [idB]), [tx(idB)])
    expect(res.createdTxIds).toEqual([idA])
    expect(res.unskippedKeys).toEqual(['s-L0'])
    expect(res.problems).toEqual([])
  })

  it('"Gir" → "Girme": bu ekstrenin girdiği kayıt silinir, geri almada geri gelir', () => {
    const rows = [row('L0', 'a')]
    const res = commit(rows, { L0: 'skip' }, base({ L0: 'create' }, [idA]), [tx(idA)])
    expect(res.deletedTxIds).toEqual([idA])
    expect(res.skippedKeys).toEqual(['s-L0'])
    expect(res.ops).toContainEqual({ kind: 'patchMany', table: 'transactions', ids: [idA], patch: { deleted_at: '2026-11-16T00:00:00Z' } })
    expect(res.undo).toContainEqual({ kind: 'patchMany', table: 'transactions', ids: [idA], patch: { deleted_at: null } })
  })

  it('gider → gelir: aynı kayıt yeniden yazılır (yalnız değişen alan), ilk giriş zamanı korunur, geri alma eski hali koyar', () => {
    const rows = [row('L0', 'a')]
    const old = tx(idA)
    const res = commit(rows, { L0: 'income' }, base({ L0: 'create' }, [idA]), [old])
    expect(res.createdTxIds).toEqual([])
    expect(res.rewrittenTxIds).toEqual([idA])
    expect(res.ops.some(o => o.kind === 'upsert')).toBe(false)
    expect(res.ops).toContainEqual({ kind: 'patch', table: 'transactions', id: idA, patch: { type: 'income' } })
    expect(res.undo).toContainEqual({ kind: 'patch', table: 'transactions', id: idA, patch: { type: 'expense' } })
    expect(res.undo.some(o => o.kind === 'patchMany' && o.ids.includes(idA))).toBe(false)
  })

  it('not eklenince kayıtta sonradan yapılan düzenlemeler (pay, kategori, fiş, tutar) korunur', () => {
    const rows = [row('L0', 'a')]
    const edited = tx(idA, {
      categoryId: 'c-ev', amount: 120, amountTry: 120,
      categorySplits: [{ categoryId: 'c-ev', amount: 70 }, { categoryId: 'c-nakit', amount: 50 }],
      receipt: { path: 'u/r.jpg', name: 'r.jpg', type: 'image/jpeg', size: 1 },
    })
    const res = buildHistoryCommit({
      rows, choices: { L0: 'create' }, edits: { L0: { notes: 'haftalık' } }, accountId: 'acc',
      existing: new Map([[idA, edited]]), people: [], nowIso: '2026-11-16T00:00:00Z', todayStr: '2026-11-16', newId: () => 'p',
      base: base({ L0: 'create' }, [idA]), liveMatches: new Map(),
    })
    expect(res.problems).toEqual([])
    expect(res.ops).toEqual([{ kind: 'patch', table: 'transactions', id: idA, patch: { notes: 'haftalık' } }])
    expect(res.undo).toContainEqual({ kind: 'patch', table: 'transactions', id: idA, patch: { notes: null } })
  })

  it('sonradan kategorilere bölünmüş kaydın türü buradan değişmez (paylar bozulmasın)', () => {
    const rows = [row('L0', 'a')]
    const split = tx(idA, { categorySplits: [{ categoryId: 'c-ev', amount: 60 }, { categoryId: 'c-nakit', amount: 40 }] })
    const res = commit(rows, { L0: 'income' }, base({ L0: 'create' }, [idA]), [split])
    expect(res.problems.map(p => p.rowKey)).toEqual(['L0'])
    expect(res.ops).toEqual([])
  })

  it('düzenleme kayda bir şey değiştirmiyorsa yazılmaz', () => {
    const rows = [row('L0', 'a')]
    const res = buildHistoryCommit({
      rows, choices: { L0: 'create' }, edits: { L0: { categoryAuto: true } }, accountId: 'acc',
      existing: new Map([[idA, tx(idA)]]), people: [], nowIso: '2026-11-16T00:00:00Z', todayStr: '2026-11-16', newId: () => 'p',
      base: base({ L0: 'create' }, [idA]), liveMatches: new Map(),
    })
    expect(res.ops).toEqual([])
    expect(res.rewrittenTxIds).toEqual([])
  })

  it('sonradan başka bir kayıtla girilmiş satır yeniden girilmez (mükerrer)', () => {
    const rows = [row('L0', 'a')]
    const res = commit(rows, { L0: 'create' }, base({ L0: 'skip' }), [tx('elle')], new Map([['s-L0', ['elle']]]))
    expect(res.problems.map(p => p.rowKey)).toEqual(['L0'])
  })
})

describe('yüklenmiş ekstrede borç ödemesi satırı', () => {
  const idA = txIdFromSeed('a')
  // "Transfer → borç": hedef borç onay ekranında seçilir (elle transfer)
  const debtRow = (): PlanRow => {
    const r = row('L0', 'a')
    const d = draft('a', { type: 'transfer', amount: 1000, description: 'Borç ödemesi', categoryId: undefined, manual: true, transferMode: 'account' })
    return { ...r, options: [{ key: 'm-transfer', label: 'Transfer', actions: [{ type: 'create', draft: d }] }, ...r.options] }
  }
  const paid = (debtId = 'debt-1') => tx(idA, { type: 'transfer', debtId, description: 'Borç ödemesi', amount: 1000, amountTry: 1000 })
  const debtEdit = (debtId: string, extra: RowEdit = {}): Record<string, RowEdit> => ({ L0: { transferMode: 'debt', debtId, ...extra } })
  const run = (choices: Record<string, string>, edits: Record<string, RowEdit>, existing: Transaction[]) => buildHistoryCommit({
    rows: [debtRow()], choices, edits, accountId: 'acc', existing: new Map(existing.map(t => [t.id, t])), people: [],
    nowIso: '2026-11-16T00:00:00Z', todayStr: '2026-11-16', newId: () => 'p',
    base: { ownTxIds: new Set([idA]), committedAt: '2026-11-01T10:00:00Z', choices: { L0: 'm-transfer' }, edits: debtEdit('debt-1') },
    liveMatches: new Map(),
  })

  it('yalnız not değişince borç ikinci kez ödenmez', () => {
    const res = run({ L0: 'm-transfer' }, debtEdit('debt-1', { notes: 'Mehmet’e' }), [paid()])
    expect(res.problems).toEqual([])
    expect(res.ops).toEqual([{ kind: 'patch', table: 'transactions', id: idA, patch: { notes: 'Mehmet’e' } }])
    expect(res.debtPayments).toEqual([])
  })

  it('"Girme"ye çevrilince transfer silinir ve borçtan düşülen tutar geri alınır', () => {
    const res = run({ L0: 'skip' }, {}, [paid()])
    expect(res.deletedTxIds).toEqual([idA])
    expect(res.debtPayments).toEqual([{ debtId: 'debt-1', amount: -1000 }])
  })

  it('başka borca çevrilince eskisinden geri alınır, yenisine ödenir', () => {
    const res = run({ L0: 'm-transfer' }, debtEdit('debt-2'), [paid()])
    expect(res.debtPayments).toEqual([{ debtId: 'debt-1', amount: -1000 }, { debtId: 'debt-2', amount: 1000 }])
  })

  it('kayıt sonradan silinmişse (ödemesi zaten geri alınmış) borç ikinci kez geri alınmaz', () => {
    const res = run({ L0: 'skip' }, {}, [])
    expect(res.debtPayments).toEqual([])
  })

  it('"Girme" → borca transfer: ödeme bir kez yazılır', () => {
    const res = buildHistoryCommit({
      rows: [debtRow()], choices: { L0: 'm-transfer' }, edits: debtEdit('debt-1'), accountId: 'acc', existing: new Map(), people: [],
      nowIso: '2026-11-16T00:00:00Z', todayStr: '2026-11-16', newId: () => 'p',
      base: { ownTxIds: new Set(), committedAt: '2026-11-01T10:00:00Z', choices: { L0: 'skip' }, edits: {} }, liveMatches: new Map(),
    })
    expect(res.createdTxIds).toEqual([idA])
    expect(res.debtPayments).toEqual([{ debtId: 'debt-1', amount: 1000 }])
  })
})

describe('geri almada geri gelmeyen kararlar', () => {
  it('var olan kaydı silen ya da değiştiren kararlar sayılır', () => {
    expect(touchingChoiceCount({ L0: 'create', L1: 'skip', L2: 'cancel-group', L3: 'delete', L4: 'refund-whole', L5: 'fix', L6: 'same' })).toBe(5)
    expect(touchingChoiceCount({})).toBe(0)
  })
})
