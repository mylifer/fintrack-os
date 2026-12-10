import { describe, it, expect } from 'vitest'
import type { Transaction } from '@/types'
import { autoFixable, explainBankDiff, explainCardDiff, simulateOps, withoutDismissed, type DiffExplanation } from './diff-explain'
import type { StatementLine } from './statement'

const card = { id: 'card', type: 'credit_card' as const, initialBalance: 0, currency: 'TRY' as const }

let n = 0
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${++n}`, type: 'expense', amount: 0, currency: 'TRY', accountId: 'card',
  description: '', date: '2026-11-01', createdAt: '', updatedAt: '', ...p,
} as Transaction)

let li = 0
const line = (p: Partial<StatementLine>): StatementLine => ({
  index: li++, date: null, description: '', amount: 0, bonus: null, installment: null, foreign: null, kind: 'purchase', ...p,
})

const stmt = (lines: StatementLine[], previous: number, extra: Record<string, unknown> = {}) => {
  const debt = lines.reduce((s, l) => s + Math.round((l.amount ?? 0) * 100), Math.round(previous * 100)) / 100
  return {
    type: 'credit_card' as const, statementDate: '2026-12-14', prevStatementDate: '2026-11-14',
    summary: { previous, spending: 0, fees: 0, payments: 0, debt, minPayment: null },
    lines: [line({ kind: 'carry', amount: previous, description: 'Devir' }), ...lines], ...extra,
  }
}

/** Kesin düzeltmeleri uygular (testte store yerine) */
function applyAuto(txs: Transaction[], ex: DiffExplanation): Transaction[] {
  let out = txs
  for (const c of ex.causes) {
    if (!autoFixable(c)) continue
    if (c.fix!.type === 'patch') for (const p of c.fix!.patches) out = out.map(t => (t.id === p.txId ? { ...t, ...p.patch } : t))
    if (c.fix!.type === 'delete') { const ids = new Set(c.fix!.txIds); out = out.filter(t => !ids.has(t.id)) }
  }
  return out
}

describe('explainCardDiff — tasarımdaki örnek', () => {
  const lines = [
    line({ date: '2026-12-02', description: 'TRENDYOL', amount: -1483, kind: 'refund' }),
    line({ date: '2026-12-03', description: 'MIGROS', amount: 412.5 }),
    line({ date: '2026-09-16', description: 'MEDIAMARKT', amount: 750, installment: { index: 3, count: 6, total: 4500 } }),
    line({ date: null, description: 'FAIZ + BSMV', amount: 48.25, kind: 'fee' }),
    line({ date: '2026-12-05', description: 'A101', amount: 100 }),
  ]
  const g = (i: number, date: string) => tx({ description: 'MediaMarkt', merchant: 'MEDIAMARKT', amount: 750, date, isInstallment: true, installGroupId: 'mm', installIndex: i, installTotal: 6 })
  const txs = [
    tx({ amount: 9250, date: '2026-11-01', description: 'Eski' }),
    g(2, '2026-11-13'), g(3, '2026-12-16'), g(4, '2027-01-16'),
    tx({ description: 'Trendyol', merchant: 'TRENDYOL', amount: 1483, date: '2026-12-02' }),
    tx({ description: 'Migros', merchant: 'MIGROS', amount: 412.5, date: '2026-12-03', recipientId: 'p1' }),
    tx({ description: 'Migros', merchant: 'MIGROS', amount: 412.5, date: '2026-12-03', recipientId: 'p1' }),
    tx({ description: 'A101', merchant: 'A101', amount: 100, date: '2026-12-05' }),
  ]
  const st = stmt(lines, 10000)

  it('farkın tamamını dört nedene böler', () => {
    const ex = explainCardDiff(st, card, txs)!
    expect(ex.bank).toBe(9827.75)
    expect(ex.system).toBe(12408)
    expect(ex.total).toBe(2580.25)
    expect(ex.causes.map(c => [c.kind, c.impact, c.sure])).toEqual([
      ['sign', 2966, true],
      ['shift-in', -750, true],
      ['duplicate', 412.5, true],
      ['missing', -48.25, false],
    ])
    expect(ex.unexplained).toBe(0)
    expect(ex.causes[0].fixLabel).toBe('İadeye çevir')
    expect(ex.causes[0].fix).toEqual({ type: 'patch', patches: [{ txId: txs[4].id, patch: { amount: -1483 } }] })
  })

  it('"Bu değil" denen olası neden açıklanamayana geçer; kesin neden gizlenmez', () => {
    const ex = explainCardDiff(st, card, txs)!
    const missing = ex.causes.find(c => c.kind === 'missing')!
    const sign = ex.causes.find(c => c.kind === 'sign')!
    const out = withoutDismissed(ex, new Set([missing.id, sign.id]))
    expect(out.causes.map(c => c.kind)).toEqual(['sign', 'shift-in', 'duplicate'])
    expect(out.unexplained).toBe(-48.25)
    expect(out.total).toBe(ex.total)
    expect(withoutDismissed(ex, new Set())).toBe(ex)
  })

  it('kaymış taksit: o ve sonraki taksitler kesim tarihine çekilir', () => {
    const c = explainCardDiff(st, card, txs)!.causes.find(x => x.kind === 'shift-in')!
    expect(c.fix).toEqual({ type: 'patch', patches: [
      { txId: txs[2].id, patch: { date: '2026-12-14' } },
      { txId: txs[3].id, patch: { date: '2027-01-14' } },
    ] })
  })

  it('kesin düzeltmeler uygulanınca yalnız eksik satır kalır; eklenince fark 0', () => {
    const fixed = applyAuto(txs, explainCardDiff(st, card, txs)!)
    const ex = explainCardDiff(st, card, fixed)!
    expect(ex.total).toBe(-48.25)
    expect(ex.causes.map(c => c.kind)).toEqual(['missing'])
    const add = ex.causes[0].fix
    expect(add).toEqual({ type: 'add', prefill: { type: 'expense', amount: 48.25, description: 'FAIZ + BSMV', date: '2026-12-14' } })
    const done = explainCardDiff(st, card, [...fixed, tx({ amount: 48.25, date: '2026-12-14', description: 'Faiz' })])!
    expect(done.total).toBe(0)
    expect(done.causes).toEqual([])
  })
})

describe('explainCardDiff — önceki dönemler', () => {
  it('işareti karışık taksitli iade: bu dönemdeki taksit + önceki dönemdeki taksit', () => {
    const r = (i: number, amount: number, date: string) => tx({ description: 'Zara iade', merchant: 'ZARA', amount, date, isInstallment: true, installGroupId: 'z', installIndex: i, installTotal: 3 })
    const txs = [tx({ amount: 5000, date: '2026-10-01' }), r(1, -495, '2026-10-20'), r(2, 990, '2026-11-10'), r(3, 990, '2026-12-10')]
    const st = stmt([line({ date: '2026-10-20', description: 'ZARA', amount: -495, kind: 'refund', installment: { index: 3, count: 3, total: 1485 } })], 4010)
    const ex = explainCardDiff(st, card, txs)!
    expect(ex.total).toBe(2970)
    expect(ex.causes.map(c => [c.kind, c.impact])).toEqual([['sign', 1485], ['refund-group', 1485]])
    expect(ex.unexplained).toBe(0)
    expect(explainCardDiff(st, card, applyAuto(txs, ex))!.total).toBe(0)
  })

  it('açıklanamayan devir farkı tek satırda söylenir; ekstrede olmayan kayıt "Aç" ile', () => {
    const txs = [tx({ amount: 1020, date: '2026-11-01' }), tx({ description: 'Kahve', amount: 50, date: '2026-12-01' })]
    const ex = explainCardDiff(stmt([], 1000), card, txs)!
    expect(ex.total).toBe(70)
    expect(ex.causes.map(c => [c.kind, c.impact, c.fix?.type ?? null])).toEqual([['extra', 50, 'open'], ['previous', 20, null]])
    expect(ex.unexplained).toBe(0)
  })
})

describe('explainCardDiff — taksit dönem sınırı', () => {
  const g = (i: number, date: string) => tx({ description: 'Vatan', merchant: 'VATAN', amount: 300, date, isInstallment: true, installGroupId: 'v', installIndex: i, installTotal: 4 })

  it('bir dönemde iki taksit: sonraki ekstreye taşınır', () => {
    const txs = [tx({ amount: 1000, date: '2026-11-01' }), g(2, '2026-11-20'), g(3, '2026-12-13'), g(4, '2027-01-13')]
    const st = stmt([line({ date: '2026-10-20', description: 'VATAN', amount: 300, installment: { index: 2, count: 4, total: 1200 } })], 1000)
    const ex = explainCardDiff(st, card, txs)!
    expect(ex.causes.map(c => [c.kind, c.impact, c.fixLabel])).toEqual([['shift-out', 300, 'Sonraki ekstreye taşı']])
    expect(explainCardDiff(st, card, applyAuto(txs, ex))!.total).toBe(0)
  })

  it('banka önceki ekstreye yazmış taksit bu dönemde fazla sayılmaz', () => {
    // 2. taksit sistemde 15 Kas (bu dönem), banka 14 Kas ekstresine yazmış; 3. taksit bu ekstrede
    const txs = [tx({ amount: 700, date: '2026-11-01' }), g(2, '2026-11-15'), g(3, '2026-12-13')]
    const st = stmt([line({ date: '2026-10-20', description: 'VATAN', amount: 300, installment: { index: 3, count: 4, total: 1200 } })], 1000)
    const ex = explainCardDiff(st, card, txs)!
    expect(ex.total).toBe(0)
    expect(ex.causes).toEqual([])
  })
})

describe('explainCardDiff — dokunulmayanlar ve kapsam', () => {
  it('borca bağlı ikiz otomatik silinmez, "Aç" ile gösterilir', () => {
    const txs = [
      tx({ description: 'Bim', amount: 80, date: '2026-12-01' }),
      tx({ description: 'Bim', amount: 80, date: '2026-12-01', debtId: 'd1' }),
    ]
    const ex = explainCardDiff(stmt([line({ date: '2026-12-01', description: 'BIM', amount: 80 })], 0), card, txs)!
    expect(ex.causes).toHaveLength(1)
    expect(ex.causes[0].kind).toBe('duplicate')
    expect(ex.causes[0].fix?.type).toBe('open')
  })

  it('taksitli iade satırı, alım grubunun tek taksitini eksiye çevirmez (grup karışık işaretli olmasın)', () => {
    const g = (i: number, date: string) => tx({ description: 'Teknosa', merchant: 'TEKNOSA', amount: 100, date, isInstallment: true, installGroupId: 'G', installIndex: i, installTotal: 3 })
    const txs = [g(1, '2026-10-05'), g(2, '2026-11-20'), g(3, '2026-12-20')]
    const lines = [line({ date: '2026-11-20', description: 'TEKNOSA', amount: -100, installment: { index: 2, count: 3, total: 300 }, kind: 'refund' })]
    const ex = explainCardDiff(stmt(lines, 100), card, txs)!
    const sign = ex.causes.find(c => c.kind === 'sign')!
    expect(sign.fix).toEqual({ type: 'open', txId: txs[1].id })
    expect(sign.fixLabel).toBe('Aç')
    expect(autoFixable(sign)).toBe(false)
    // Toplu düzeltme grubun işaretlerini karıştırmaz
    expect(new Set(applyAuto(txs, ex).filter(t => t.installGroupId === 'G').map(t => Math.sign(t.amount))).size).toBe(1)
  })

  it('tek çekimde ters yönde iade hâlâ tek tıkla düzelir', () => {
    const t = tx({ description: 'Trendyol', merchant: 'TRENDYOL', amount: 250, date: '2026-12-02' })
    const ex = explainCardDiff(stmt([line({ date: '2026-12-02', description: 'TRENDYOL', amount: -250, kind: 'refund' })], 0), card, [t])!
    expect(ex.causes.find(c => c.kind === 'sign')?.fix).toEqual({ type: 'patch', patches: [{ txId: t.id, patch: { amount: -250 } }] })
  })

  it('kesilmemiş dönem, elle eşlenmiş döküm, kart olmayan hesap: açıklama yok', () => {
    expect(explainCardDiff(stmt([], 0, { provisional: true }), card, [])).toBeNull()
    expect(explainCardDiff(stmt([], 0, { mapped: { signature: 'x', hasBalance: false } }), card, [])).toBeNull()
    expect(explainCardDiff(stmt([], 0), { ...card, type: 'checking' as const }, [])).toBeNull()
  })
})

describe('explainBankDiff — vadesiz hesap dökümü', () => {
  const acc = { id: 'bank', type: 'checking' as const, initialBalance: 5000, currency: 'TRY' as const }
  const btx = (p: Partial<Transaction>) => tx({ accountId: 'bank', ...p })
  const dline = (p: Partial<StatementLine>) => line({ kind: (p.amount ?? 0) < 0 ? 'credit' : 'debit', ...p })
  const doc = (lines: StatementLine[], closing: number) => ({
    type: 'checking' as const, statementDate: '2026-11-30', prevStatementDate: null, summary: null, lines,
    account: { iban: '', owner: '', periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: 5000, closingBalance: closing },
  })

  it('bakiye yönünde: iki kez girilmiş, dökümde olmayan, eksik satır', () => {
    const lines = [
      dline({ date: '2026-11-05', description: 'MARKET', amount: 200 }),
      dline({ date: '2026-11-10', description: 'MAAS', amount: -10000 }),
      dline({ date: '2026-11-12', description: 'KIRA', amount: 7000 }),
      dline({ date: '2026-11-12', description: 'EFT UCRETI', amount: 5.5 }),
    ]
    const txs = [
      btx({ description: 'Market', amount: 200, date: '2026-11-05' }),
      btx({ description: 'Market', amount: 200, date: '2026-11-05' }),
      btx({ description: 'Maaş', type: 'income', amount: 10000, date: '2026-11-10' }),
      btx({ description: 'Kira', amount: 7000, date: '2026-11-12' }),
      btx({ description: 'Kahve', amount: 30, date: '2026-11-20' }),
    ]
    const ex = explainBankDiff(doc(lines, 7794.5), acc, txs)!
    expect(ex.kind).toBe('checking')
    expect([ex.bank, ex.system, ex.total]).toEqual([7794.5, 7570, -224.5])
    expect(ex.causes.map(c => [c.kind, c.impact, c.title])).toEqual([
      ['duplicate', -200, 'İki kez girilmiş'],
      ['extra', -30, 'Dökümde yok'],
      ['missing', 5.5, 'Eksik satır'],
    ])
    expect(ex.unexplained).toBe(0)
    expect(ex.causes[2].fix).toEqual({ type: 'add', prefill: { type: 'expense', amount: 5.5, description: 'EFT UCRETI', date: '2026-11-12' } })
    expect(ex.causes[2].text).toContain('Dökümde')
  })

  it('ters yönde kayıt otomatik çevrilmez (gider ↔ gelir), "Aç" ile', () => {
    const txs = [btx({ description: 'Iade', merchant: 'IADE', amount: 150, date: '2026-11-03' })]
    const ex = explainBankDiff(doc([dline({ date: '2026-11-03', description: 'IADE', amount: -150 })], 5150), acc, txs)!
    expect(ex.total).toBe(-300)
    expect(ex.causes.map(c => [c.kind, c.impact, c.fix?.type])).toEqual([['sign', -300, 'open']])
  })

  it('dökümde olmayan giriş eksik satır olarak gelir formuyla eklenir', () => {
    const ex = explainBankDiff(doc([dline({ date: '2026-11-09', description: 'FAIZ', amount: -12 })], 5012), acc, [])!
    expect(ex.causes[0].fix).toEqual({ type: 'add', prefill: { type: 'income', amount: 12, description: 'FAIZ', date: '2026-11-09' } })
  })

  it('bakiye sütunu olmayan elle eşlenmiş döküm ve kart hesabı: açıklama yok', () => {
    expect(explainBankDiff({ ...doc([], 5000), mapped: { signature: 'x', hasBalance: false } }, acc, [])).toBeNull()
    expect(explainBankDiff(doc([], 5000), card, [])).toBeNull()
  })
})

describe('simulateOps', () => {
  it('yeni kayıt eklenir, yama uygulanır, silinen düşmez ama işaretlenir', () => {
    const a = tx({ id: 'a', amount: 10 }), c = tx({ id: 'c', amount: 5 })
    const out = simulateOps([a, c], [
      { kind: 'upsert', table: 'transactions', entity: { ...tx({ id: 'b', amount: 7 }) } },
      { kind: 'patch', table: 'transactions', id: 'a', patch: { amount: -10 } },
      { kind: 'patchMany', table: 'transactions', ids: ['c'], patch: { deleted_at: 'x' } },
      { kind: 'upsert', table: 'people', entity: { id: 'p' } },
    ])
    expect(out.map(t => [t.id, t.amount, t.deleted_at ?? null])).toEqual([['a', -10, null], ['c', 5, 'x'], ['b', 7, null]])
  })
})
