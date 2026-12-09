import { describe, it, expect } from 'vitest'
import { bulkCategoryScope, categoryTargets, decisionTargets, recipientTargets, selectedDraft } from './bulk'
import type { DraftTx, PlanRow, RowOption } from './classify'

const draft = (over: Partial<DraftTx> = {}): DraftTx => ({
  type: 'expense', amount: 100, date: '2026-12-01', description: 'X', idSeed: 's', editable: true, ...over,
} as DraftTx)
const opt = (key: string, d?: DraftTx): RowOption => ({ key, label: key, actions: d ? [{ type: 'create', draft: d }] : [] })
let n = 0
const row = (options: RowOption[], over: Partial<PlanRow> = {}): PlanRow => ({
  key: `l${n++}`, lines: [0], status: 'review', kind: 'purchase', date: '2026-12-01', amount: 100, bonus: null,
  title: 'X', raw: 'X', reason: '', options, recommended: null, defaultOption: null, sideEffects: [], stableKey: 's',
  ...over,
} as PlanRow)

const gider = opt('create', draft())
const gelir = opt('income', draft({ type: 'income' }))
const transfer = opt('m-transfer', draft({ type: 'transfer' }))
const kilitli = opt('create', draft({ editable: false }))
const girme = opt('skip')

describe('toplu karar', () => {
  it('Gider: seçili zaten giderse kalır, değilse önerilen ya da ilk gider seçeneği', () => {
    const a = row([girme, gider], { recommended: 1 })
    const b = row([gelir, opt('m-expense', draft()), girme])
    const c = row([gelir, girme], { defaultOption: 0 })
    const t = decisionTargets([a, b, c], {}, 'expense')
    expect(t.apply.map(x => [x.row.key, x.index])).toEqual([[a.key, 1], [b.key, 1]])
    expect(t.skip).toEqual([c])
  })
  it('Girme yalnız "skip" seçeneği olan satırda', () => {
    const a = row([gider, girme]), b = row([gider])
    const t = decisionTargets([a, b], {}, 'skip')
    expect(t.apply.map(x => x.index)).toEqual([1])
    expect(t.skip).toEqual([b])
  })
  it('kullanıcının seçimi (anahtarla) dikkate alınır', () => {
    const a = row([gider, gelir], { recommended: 0 })
    expect(decisionTargets([a], { [a.key]: 'income' }, 'income').apply[0].index).toBe(1)
  })
})

describe('toplu kategori ve alıcı', () => {
  it('kategori yalnız düzenlenebilir ve aynı türde kayda yazılır', () => {
    const g = row([gider], { defaultOption: 0 })
    const i = row([gelir], { defaultOption: 0 })
    const tr = row([transfer], { defaultOption: 0 })
    const k = row([kilitli], { defaultOption: 0 })
    const s = row([girme], { defaultOption: 0 })
    const u = row([gider, girme])                       // karar yok
    const t = categoryTargets([g, i, tr, k, s, u], {}, 'expense')
    expect(t.apply).toEqual([g])
    expect(t.skip).toHaveLength(5)
    expect(categoryTargets([g, i], {}, 'income').apply).toEqual([i])
  })
  it('alıcı gider ve gelire yazılır, transfer/kilitli/girme atlanır', () => {
    const g = row([gider], { defaultOption: 0 })
    const i = row([gelir], { defaultOption: 0 })
    const tr = row([transfer], { defaultOption: 0 })
    const s = row([girme], { defaultOption: 0 })
    const t = recipientTargets([g, i, tr, s], {})
    expect(t.apply).toEqual([g, i])
    expect(t.skip).toEqual([tr, s])
  })
  it('kategori türü çoğunluğa göre; uygun satır yoksa null', () => {
    const g = row([gider], { defaultOption: 0 })
    const i = row([gelir], { defaultOption: 0 })
    const i2 = row([gelir], { defaultOption: 0 })
    expect(bulkCategoryScope([g, i, i2], {})).toBe('income')
    expect(bulkCategoryScope([g, i], {})).toBe('expense')
    expect(bulkCategoryScope([row([girme], { defaultOption: 0 })], {})).toBeNull()
  })
  it('selectedDraft: birden çok kayıt oluşturan kararda taslak yok', () => {
    const iki = row([{ key: 'both', label: 'İkisi', actions: [{ type: 'create', draft: draft() }, { type: 'create', draft: draft() }] }], { defaultOption: 0 })
    expect(selectedDraft(iki, {})).toBeUndefined()
  })
})
