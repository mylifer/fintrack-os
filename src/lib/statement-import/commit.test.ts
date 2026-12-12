import { describe, it, expect } from 'vitest'
import { buildCommit, chosenIndex, commitEffect, selectedOption, sourceName, withRecommended } from './commit'
import { txIdFromSeed, type DraftTx, type PlanRow, type RowOption } from './classify'
import type { Transaction } from '@/types'

const draft: DraftTx = {
  type: 'expense', amount: 100, date: '2026-10-21', description: 'ATM', merchant: 'ATM',
  categoryId: 'c-nakit', idSeed: 'seed-1', editable: true,
} as DraftTx
const create: RowOption = { key: 'create', label: 'Gir', actions: [{ type: 'create', draft }] }
const skip: RowOption = { key: 'skip', label: 'Girme', actions: [] }
const row = (options: RowOption[]): PlanRow => ({
  key: 'l0', lines: [0], status: 'review', kind: 'unknown', date: '2026-10-21', amount: 100, bonus: null,
  title: 'ATM', raw: 'ATM', reason: '', options, recommended: null, defaultOption: null, sideEffects: [], stableKey: 's0',
} as PlanRow)
const commit = (r: PlanRow, choices: Record<string, string>) => buildCommit({
  rows: [r], choices, edits: {}, accountId: 'acc', existing: new Map(), people: [],
  nowIso: '2026-11-03T00:00:00Z', todayStr: '2026-11-03', newId: () => 'p',
})

describe('kararlar seçenek anahtarıyla saklanır', () => {
  it('seçenekler yeniden sıralansa da aynı karar uygulanır', () => {
    const r = row([skip, create])
    expect(chosenIndex(r, { l0: 'create' })).toBe(1)
    expect(selectedOption(r, { l0: 'create' })).toBe(1)
    expect(commit(r, { l0: 'create' }).createdTxIds).toHaveLength(1)
  })

  it('planda artık olmayan seçenek "karar verilmedi" sayılır (sessizce atlanmaz)', () => {
    const r = row([skip])
    expect(chosenIndex(r, { l0: 'create' })).toBeNull()
    expect(selectedOption(r, { l0: 'create' })).toBeNull()
    const res = commit(r, { l0: 'create' })
    expect(res.problems).toEqual([{ rowKey: 'l0', message: 'Karar verilmedi' }])
    expect(res.skippedKeys).toEqual([])
  })

  it('geçersiz varsayılan seçenek de karar sayılmaz', () => {
    const r = { ...row([create]), defaultOption: 3 }
    expect(commit(r, {}).problems).toEqual([{ rowKey: 'l0', message: 'Karar verilmedi' }])
  })
})

describe('önerilen kararlar baştan uygulanır', () => {
  it('kararı olmayan satıra önerilen yazılır ve otomatik işaretlenir', () => {
    const r = { ...row([create, skip]), recommended: 0 }
    const res = withRecommended([r], {})
    expect(res.choices).toEqual({ l0: 'create' })
    expect([...res.auto]).toEqual(['l0'])
    expect(commit(r, res.choices).createdTxIds).toHaveLength(1)
  })

  it('kullanıcının kararı ve satırın varsayılanı ezilmez', () => {
    const r = { ...row([create, skip]), recommended: 0 }
    expect(withRecommended([r], { l0: 'skip' })).toEqual({ choices: { l0: 'skip' }, auto: new Set() })
    expect(withRecommended([{ ...r, defaultOption: 1 }], {}).auto.size).toBe(0)
  })

  it('önerisi olmayan ya da geçersiz önerili satır karar bekler', () => {
    expect(withRecommended([row([create, skip])], {}).auto.size).toBe(0)
    expect(withRecommended([{ ...row([create]), recommended: -1 }], {}).auto.size).toBe(0)
    expect(withRecommended([{ ...row([create]), recommended: 0, status: 'new' } as PlanRow], {}).auto.size).toBe(0)
  })
})

describe('borca transfer', () => {
  const transfer: RowOption = { key: 'm-transfer', label: 'Transfer', actions: [{ type: 'create', draft: { ...draft, type: 'transfer', description: 'Borç', manual: true, transferMode: 'account' } }] }
  const run = (existing: Map<string, Transaction>) => buildCommit({
    rows: [row([transfer])], choices: { l0: 'm-transfer' }, edits: { l0: { transferMode: 'debt', debtId: 'debt-1' } },
    accountId: 'acc', existing, people: [], nowIso: '2026-11-03T00:00:00Z', todayStr: '2026-11-03', newId: () => 'p',
  })

  it('kayıt yazılınca borç ödemesi bir kez eklenir', () => {
    const res = run(new Map())
    expect(res.createdTxIds).toEqual([txIdFromSeed('seed-1')])
    expect(res.debtPayments).toEqual([{ debtId: 'debt-1', amount: 100 }])
  })

  it('kayıt kimliğinden zaten varsa (aynı satır yeniden onaylandı) borç ikinci kez ödenmez', () => {
    const id = txIdFromSeed('seed-1')
    const res = run(new Map([[id, { id } as Transaction]]))
    expect(res.createdTxIds).toEqual([])
    expect(res.debtPayments).toEqual([])
  })
})

describe('"Sistemden sil" kararı', () => {
  const del = (txIds: string[]): RowOption => ({ key: 'delete', label: 'Sistemden sil', actions: [{ type: 'delete', txIds }] })
  const tx = (p: Partial<Transaction>) => ({
    id: 'x1', type: 'expense', amount: 250, amountTry: 250, currency: 'TRY', date: '2026-10-21',
    accountId: 'acc', description: 'x', isInstallment: false, createdAt: '', updatedAt: '', ...p,
  } as Transaction)
  const run = (existing: Map<string, Transaction>) => buildCommit({
    rows: [row([del(['x1'])])], choices: { l0: 'delete' }, edits: {},
    accountId: 'acc', existing, people: [], nowIso: '2026-11-03T00:00:00Z', todayStr: '2026-11-03', newId: () => 'p',
  })

  it('borç ödemesi olan kayıt silinince ödeme de geri alınır (eksi tutar)', () => {
    const res = run(new Map([['x1', tx({ debtId: 'debt-1', type: 'transfer' })]]))
    expect(res.deletedTxIds).toEqual(['x1'])
    expect(res.debtPayments).toEqual([{ debtId: 'debt-1', amount: -250 }])
  })

  it('borca bağlı olmayan kayıtta borç yaması yazılmaz', () => {
    const res = run(new Map([['x1', tx({})]]))
    expect(res.deletedTxIds).toEqual(['x1'])
    expect(res.debtPayments).toEqual([])
  })
})

describe('commitEffect: onayın karta etkisi önce/sonra farkıdır', () => {
  const t = (id: string, p: Partial<Transaction> = {}) => ({ id, type: 'expense', amount: 100, amountTry: 100, currency: 'TRY', date: '2026-11-05', accountId: 'acc', description: 'x', isInstallment: false, createdAt: '', updatedAt: '', ...p } as Transaction)
  const old = t('old')
  const existing = new Map([[old.id, old]])

  it('yeni kayıt sayılır, silinen düşülür', () => {
    expect(commitEffect([{ kind: 'upsert', table: 'transactions', entity: t('new', { amount: 40 }) }], 'acc', existing)).toBe(40)
    expect(commitEffect([{ kind: 'patchMany', table: 'transactions', ids: ['old'], patch: { deleted_at: 'x' } }], 'acc', existing)).toBe(-100)
  })

  it('var olan kaydın yeniden yazılması ya da açıklama yaması etki yapmaz', () => {
    expect(commitEffect([{ kind: 'upsert', table: 'transactions', entity: { ...old, description: 'yeni' } as Transaction }], 'acc', existing)).toBe(0)
    expect(commitEffect([{ kind: 'patch', table: 'transactions', id: 'old', patch: { notes: 'not' } }], 'acc', existing)).toBe(0)
  })

  it('tutar ve tarih yaması sayılır', () => {
    expect(commitEffect([{ kind: 'patch', table: 'transactions', id: 'old', patch: { amount: 150, amountTry: 150 } }], 'acc', existing)).toBe(50)
    expect(commitEffect([{ kind: 'patch', table: 'transactions', id: 'old', patch: { amount: -100 } }], 'acc', existing)).toBe(-200)
    // Kesim tarihinden sonraya taşınan kayıt o günkü borçtan çıkar; öncesine çekilen girer
    expect(commitEffect([{ kind: 'patch', table: 'transactions', id: 'old', patch: { date: '2026-12-01' } }], 'acc', existing, '2026-11-20')).toBe(-100)
    const late = t('late', { date: '2026-12-01' })
    expect(commitEffect([{ kind: 'patch', table: 'transactions', id: 'late', patch: { date: '2026-11-10' } }], 'acc', new Map([[late.id, late]]), '2026-11-20')).toBe(100)
  })
})

describe('sourceName: ekstredeki asıl ad başlığın altında', () => {
  it('başlıktan farklıysa asıl ad döner', () => {
    expect(sourceName({ raw: ' AMAZON.COM.TR  ISTANBUL TR ', lines: [3] }, 'Amazon')).toBe('AMAZON.COM.TR  ISTANBUL TR')
    expect(sourceName({ raw: 'HEPSIBURADA.COM 4/6 TK', lines: [1, 2] }, 'Hepsiburada')).toBe('HEPSIBURADA.COM 4/6 TK')
  })
  it('büyük/küçük harf, Türkçe harf ve boşluk farkı aynı sayılır', () => {
    expect(sourceName({ raw: 'MİGROS  ŞİŞLİ', lines: [0] }, 'Migros Şişli')).toBeNull()
    expect(sourceName({ raw: 'ATM', lines: [0] }, 'ATM')).toBeNull()
  })
  it('ekstre satırı olmayan satırda ve boş adda gösterilmez', () => {
    expect(sourceName({ raw: 'Ekstrede karşılığı yok', lines: [] }, 'Market')).toBeNull()
    expect(sourceName({ raw: '  ', lines: [0] }, 'Market')).toBeNull()
  })
})

describe('satır düzenlemesinde çoklu kategori', () => {
  const run = (d: DraftTx, edit: Record<string, unknown>) => buildCommit({
    rows: [row([{ key: 'create', label: 'Gir', actions: [{ type: 'create', draft: d }] }])],
    choices: { l0: 'create' }, edits: { l0: edit }, accountId: 'acc', existing: new Map(), people: [],
    nowIso: '2026-11-03T00:00:00Z', todayStr: '2026-11-03', newId: () => 'p',
  })
  const written = (r: ReturnType<typeof buildCommit>) =>
    r.ops.flatMap(o => (o.kind === 'upsert' && o.table === 'transactions' ? [o.entity as Transaction] : []))

  it('paylar kayda yazılır, kategori en büyük payla damgalanır', () => {
    const r = run(draft, { categorySplits: [{ categoryId: 'a', amount: 30, pinned: true }, { categoryId: 'b', amount: 70 }] })
    const [tx] = written(r)
    expect(tx.categorySplits).toEqual([{ categoryId: 'a', amount: 30 }, { categoryId: 'b', amount: 70 }])
    expect(tx.categoryId).toBe('b')
    expect(r.problems).toEqual([])
  })

  it('iade (eksi tutar) paylarının işareti kayıtla aynı', () => {
    const [tx] = written(run({ ...draft, amount: -100 }, { categorySplits: [{ categoryId: 'a', amount: 40 }, { categoryId: 'b', amount: 60 }] }))
    expect(tx.categorySplits).toEqual([{ categoryId: 'a', amount: -40 }, { categoryId: 'b', amount: -60 }])
  })

  it('tutar sonradan düzeltildiyse paylar yeni tutara ölçeklenir', () => {
    const [tx] = written(run(draft, { amount: 200, categorySplits: [{ categoryId: 'a', amount: 50 }, { categoryId: 'b', amount: 50 }] }))
    expect(tx.categorySplits).toEqual([{ categoryId: 'a', amount: 100 }, { categoryId: 'b', amount: 100 }])
  })

  it('taksitli alımda paylar taksitlere kuruşu kuruşuna dağıtılır', () => {
    const inst = { ...draft, amount: 100, installments: { amounts: [33.34, 33.33, 33.33], dates: ['2026-10-21', '2026-11-21', '2026-12-21'] } }
    const txs = written(run(inst, { categorySplits: [{ categoryId: 'a', amount: 50 }, { categoryId: 'b', amount: 50 }] }))
    expect(txs).toHaveLength(3)
    for (const t of txs) expect(Math.round(t.categorySplits!.reduce((s, x) => s + x.amount, 0) * 100)).toBe(Math.round(t.amount * 100))
    const sumOf = (id: string) => Math.round(txs.reduce((s, t) => s + t.categorySplits!.find(x => x.categoryId === id)!.amount, 0) * 100)
    expect(sumOf('a')).toBe(5000)
    expect(sumOf('b')).toBe(5000)
  })

  it('kategorisi seçilmemiş pay onayı engeller', () => {
    const r = run(draft, { categorySplits: [{ categoryId: 'a', amount: 50 }, { categoryId: '', amount: 50 }] })
    expect(written(r)).toHaveLength(0)
    expect(r.problems[0].message).toMatch(/Kategori payları/)
  })

  it('bölme kaldırılınca (null) tek kategori yazılır', () => {
    const [tx] = written(run(draft, { categorySplits: null, categoryId: 'a' }))
    expect(tx.categorySplits).toBeUndefined()
    expect(tx.categoryId).toBe('a')
  })
})

describe('gelen transferin kaynağı başka çalışma alanında', () => {
  const incoming = { ...draft, type: 'transfer', amount: 500, description: 'Transfer', manual: true, idSeed: 'seed-in' } as DraftTx
  const run = (edit: Record<string, unknown>) => buildCommit({
    rows: [row([{ key: 'm', label: 'Transfer', actions: [{ type: 'create', draft: incoming }] }])],
    choices: { l0: 'm' }, edits: { l0: edit }, accountId: 'acc', existing: new Map(), people: [],
    nowIso: '2026-11-03T00:00:00Z', todayStr: '2026-11-03', newId: () => 'p', workspaceId: 'ws-ev',
  })
  const written = (r: ReturnType<typeof buildCommit>) =>
    r.ops.flatMap(o => (o.kind === 'upsert' && o.table === 'transactions' ? [o.entity as Transaction] : []))

  it('kaynak alanda çıkış, bu hesapta giriş; ortak bağla', () => {
    const r = run({ fromWs: { workspaceId: 'ws-is', accountId: 'acc-is' } })
    expect(r.problems).toEqual([])
    const [inc, out] = written(r)
    expect(inc).toMatchObject({ id: txIdFromSeed('seed-in'), type: 'income', amount: 500, accountId: 'acc', workspaceId: 'ws-ev', peerWorkspaceId: 'ws-is' })
    expect(out).toMatchObject({ type: 'expense', amount: 500, accountId: 'acc-is', workspaceId: 'ws-is', peerWorkspaceId: 'ws-ev' })
    expect(inc.workspaceTransferId).toBeTruthy()
    expect(out.workspaceTransferId).toBe(inc.workspaceTransferId)
    expect(r.createdTxIds).toHaveLength(2)
  })

  it('alan ya da hesap seçilmeden onay engellenir', () => {
    expect(run({ fromWs: { workspaceId: '' } }).problems[0].message).toMatch(/çalışma alanı/)
    expect(run({ fromWs: { workspaceId: 'ws-is' } }).problems[0].message).toMatch(/Kaynak hesap/)
  })

  it('bu alandaki hesaba dönülünce (null) sıradan transfer yazılır', () => {
    const [tx] = written(run({ fromWs: null, fromAccountId: 'acc-2' }))
    expect(tx).toMatchObject({ type: 'transfer', accountId: 'acc-2', toAccountId: 'acc' })
  })
})
