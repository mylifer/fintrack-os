import { describe, it, expect } from 'vitest'
import type { Category, Person, Transaction } from '@/types'
import type { BatchOp } from '@/lib/sync/engine'
import type { ParsedStatement, StatementLine } from './statement'
import { addMonthsIso, bankInstallmentAmounts, buildImportPlan, type PlanInput } from './classify'
import { buildCommit, remapByStableKey, rowTitle } from './commit'
import { merchantKey, prettyMerchant } from './merchant'

const ACC = 'card-1'
const BANK = 'bank-1'

let n = 0
function line(p: Partial<StatementLine> & { description: string; amount: number | null }): StatementLine {
  return { index: n++, date: '2026-10-10', bonus: null, installment: null, foreign: null, kind: p.amount === null ? 'bonus' : p.amount < 0 ? 'refund' : 'purchase', ...p }
}

function statement(lines: StatementLine[]): ParsedStatement {
  lines.forEach((l, i) => { l.index = i })
  const sum = lines.reduce((s, l) => s + Math.round((l.amount ?? 0) * 100), 0) / 100
  return {
    bank: 'garanti', bankLabel: 'Garanti BBVA', type: 'credit_card', currency: 'TRY', cards: ['9010'],
    statementDate: '2026-10-30', dueDate: '2026-11-09', prevStatementDate: '2026-09-28', nextStatementDate: null, nextDueDate: null,
    summary: null, lines, check: { ok: true, computed: sum, expected: sum, diff: 0, issues: [] },
  }
}

const tx = (p: Partial<Transaction> & Pick<Transaction, 'id' | 'amount' | 'date'>): Transaction => ({
  type: 'expense', currency: 'TRY', accountId: ACC, description: 'x', isInstallment: false,
  createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-01T00:00:00Z', ...p,
})

const people: Person[] = [
  { id: 'p-ys', name: 'Yemeksepeti', role: 'recipient', createdAt: '' },
  { id: 'p-itc', name: 'iTC', role: 'recipient', createdAt: '' },
  { id: 'p-ikea', name: 'IKEA', role: 'recipient', createdAt: '' },
  { id: 'p-bank', name: 'Garanti Bankası', role: 'recipient', createdAt: '' },
]
const cat = (id: string, name: string): Category => ({ id, name, icon: '', color: '', scope: 'expense', isSystem: false, sortOrder: 0 })
const categories: Category[] = [cat('c-food', 'Yemek'), cat('c-hgs', 'HGS'), cat('c-ev', 'Ev'), cat('c-bank', 'Banka Giderleri')]

function plan(lines: StatementLine[], txs: Transaction[], extra: Partial<PlanInput> = {}) {
  return buildImportPlan({
    statement: statement(lines),
    account: { id: ACC, name: 'Garanti', currency: 'TRY', createdAt: '2026-07-15T00:00:00Z', type: 'credit_card' },
    accounts: [{ id: ACC, name: 'Garanti', type: 'credit_card', isArchived: false }, { id: BANK, name: 'Vadesiz', type: 'checking', isArchived: false }],
    transactions: [tx({ id: 'opening-marker', amount: 1, date: '2026-07-15', description: 'ilk' }), ...txs],
    people, categories, todayStr: '2026-11-01', ...extra,
  })
}

/** Kararlar testte seçenek indeksiyle verilir; buildCommit seçenek anahtarı bekler */
function commit(p: ReturnType<typeof plan>, txs: Transaction[], choices: Record<string, number> = {}, edits = {}) {
  let id = 0
  const keys = Object.fromEntries(Object.entries(choices).map(([k, i]) => [k, p.rows.find(r => r.key === k)!.options[i].key]))
  return buildCommit({
    rows: p.rows, choices: keys, edits, accountId: ACC, existing: new Map(txs.map(t => [t.id, t])), people,
    nowIso: '2026-11-01T10:00:00.000Z', todayStr: '2026-11-01', newId: () => `new-${++id}`,
  })
}

/** Silinen kayıtlar mezar taşıyla yazılır (patchMany · deleted_at) */
const tombstoned = (ops: BatchOp[]) => ops.flatMap(o =>
  o.kind === 'patchMany' && (o as unknown as { patch: { deleted_at?: string } }).patch.deleted_at
    ? (o as unknown as { ids: string[] }).ids : [])

const created = (ops: BatchOp[]) => ops.filter(o => o.kind === 'upsert' && o.table === 'transactions').map(o => (o as unknown as { entity: Transaction }).entity)

describe('yardımcılar', () => {
  it('bankanın taksit bölüşümü: kalan ilk taksitte, toplam korunur', () => {
    expect(bankInstallmentAmounts(1099.91, 3, 366.65)).toEqual([366.65, 366.63, 366.63])
    expect(bankInstallmentAmounts(11357.85, 6, 1893)).toEqual([1893, 1892.97, 1892.97, 1892.97, 1892.97, 1892.97])
  })
  it('ay ekleme kısa ayda ay sonuna sıkışır', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsIso('2026-09-16', -1)).toBe('2026-08-16')
  })
  it('işyeri adı ve okunur ad', () => {
    expect(merchantKey('IYZICO   *AMAZON.COM.T(2/3)')).toBe('iyzico *amazon.com.t')
    expect(prettyMerchant('PAYTR ODEME /AROASTINGLAB')).toBe('Aroastinglab')
    expect(prettyMerchant('WWW.İDEFİX.COM')).toBe('İdefix')
    expect(prettyMerchant('IYZICO/RUSTANDRICH.COM.TR')).toBe('Rustandrich')
    expect(prettyMerchant('PAYTR /THECHAMP')).toBe('Thechamp')
    expect(prettyMerchant('MONEYPAY/MIGROSONE ISTANBUL TR')).toBe('Migrosone')
  })
})

describe('eşleştirme', () => {
  it('aynı tutar aynı gün → zaten var; bekleyen kayıt onaylanır, işyeri adı öğrenilir', () => {
    const t = tx({ id: 't1', amount: 500, date: '2026-10-10', approvalStatus: 'pending', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' })
    const p = plan([line({ description: 'HGS-34ABC', amount: 500 })], [t])
    const r = p.rows[0]
    expect(r.status).toBe('exists')
    expect(r.sideEffects).toEqual([{ type: 'patch', txId: 't1', patch: { approvalStatus: 'approved', merchant: 'HGS-34ABC' } }])
  })

  it('elle girilmiş kayıt 2 gün farklı → kendiliğinden eşleşmez, sorulur; "aynı kayıt" tarihi ekstredeki güne çeker', () => {
    const t = tx({ id: 't1', amount: 500, date: '2026-10-12', approvalStatus: 'pending', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' })
    const r = plan([line({ description: 'HGS-34ABC', amount: 500 })], [t]).rows[0]
    expect([r.status, r.kind, r.match?.txIds, r.recommended, r.defaultOption]).toEqual(['review', 'possible-dup', ['t1'], 0, null])
    // 'delete': eşleşen sistem kaydı her satırda silinebilir (7. adım)
    expect(r.options.map(o => o.key)).toEqual(['keep', 'create', 'delete'])
    expect(r.options[0].actions).toEqual([{ type: 'patch', txId: 't1', patch: { approvalStatus: 'approved', merchant: 'HGS-34ABC', date: '2026-10-10' } }])
    // Onay ve işyeri öğrenimi yalnız "aynı kayıt" seçilirse
    expect(r.sideEffects).toEqual([])
  })

  it('elle girilmiş kayıt 8 gün farklı → sorulur ama "ayrı harcama" önerilir', () => {
    const t = tx({ id: 't1', amount: 527, date: '2026-10-02', description: 'Uber Eats' })
    const r = plan([line({ description: 'UBER EATS YEMEK', amount: 527 })], [t]).rows[0]
    expect([r.kind, r.options[r.recommended!].key]).toEqual(['possible-dup', 'create'])
  })

  it('bu hesabın ekstresinden girilmiş kayıt 1 gün farklı → ayrı harcama, sorulmaz', () => {
    const t = tx({ id: 'imp1', amount: 125, date: '2026-10-09', merchant: 'EMAAR AVM', description: 'Emaar' })
    const r = plan([line({ description: 'EMAAR AVM', amount: 125 })], [t], { importedTxIds: new Set(['imp1']) }).rows[0]
    expect(r.kind).not.toBe('possible-dup')
    expect(r.status).not.toBe('exists')
    expect(r.match).toBeUndefined()
  })

  it('bu hesabın ekstresinden girilmiş kayıt aynı gün → zaten var', () => {
    const t = tx({ id: 'imp1', amount: 125, date: '2026-10-10', merchant: 'EMAAR AVM', description: 'Emaar' })
    const r = plan([line({ description: 'EMAAR AVM', amount: 125 })], [t], { importedTxIds: new Set(['imp1']) }).rows[0]
    expect([r.status, r.match?.txIds]).toEqual(['exists', ['imp1']])
  })

  it('öğrenilmiş işyeri: alıcı ve kategori geçmişten gelir', () => {
    const hist = [
      tx({ id: 'h1', amount: 500, date: '2026-08-01', merchant: 'HGS-34ABC', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' }),
      tx({ id: 'h2', amount: 1355, date: '2026-08-05', merchant: 'HGS-34ABC', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' }),
    ]
    const r = plan([line({ description: 'HGS-34ABC', amount: 700, date: '2026-10-25' })], hist).rows[0]
    expect(r.status).toBe('new')
    expect([r.recipientId, r.categoryId, r.categoryGuess, r.title]).toEqual(['p-itc', 'c-hgs', false, 'HGS'])
  })

  it('alıcı adı işyeri metninde geçiyorsa o alıcı önerilir', () => {
    const hist = [tx({ id: 'h1', amount: 300, date: '2026-08-01', recipientId: 'p-ys', categoryId: 'c-food', description: 'Dürümle' })]
    const r = plan([line({ description: 'IYZICO/YEMEKSEPETİ.COM', amount: 450 })], hist).rows[0]
    expect([r.status, r.recipientId, r.categoryId]).toEqual(['new', 'p-ys', 'c-food'])
  })

  describe('kartı veren şirket aynı zamanda işyeri (Getir kartı faizleri "Getir" alıcısında)', () => {
    const getir: Person = { id: 'p-getir', name: 'Getir', role: 'recipient', createdAt: '' }
    const fees = ['Alışveriş Faizi', 'BSMV', 'KKDF', 'Gecikme Faizi', 'BSMV', 'KKDF'].map((d, i) =>
      tx({ id: `f${i}`, amount: 4, date: '2026-09-01', description: d, recipientId: 'p-getir', categoryId: 'c-bank' }))
    const market = tx({ id: 'm1', amount: 834, date: '2026-07-16', description: 'Getir', recipientId: 'p-getir', categoryId: 'c-food' })

    it('alımın kategorisi alıcının banka masraflarından öğrenilmez', () => {
      const r = plan([line({ description: 'PAYCELL/GETIR PERAKE', amount: 357.64, date: '2026-09-30' })], [...fees, market], { people: [...people, getir] }).rows[0]
      expect([r.recipientId, r.categoryId]).toEqual(['p-getir', 'c-food'])
    })

    it('bağımsız iade de Banka Giderleri kategorisine düşmez', () => {
      const p = plan([line({ description: 'PAYCELL/GETIR PERAKE', amount: -46.65, date: '2026-10-01' })], [...fees, market], { people: [...people, getir] })
      const r = p.rows[0]
      expect(r.kind).toBe('refund')
      const standalone = r.options.find(o => o.key === 'standalone')!
      const draft = (standalone.actions[0] as { draft: { categoryId?: string; amount: number } }).draft
      expect([draft.amount, draft.categoryId]).toEqual([-46.65, 'c-food'])
    })

    it('işyeri geçmişindeki yanlış Banka Giderleri kaydı öneri olmaz', () => {
      const wrong = tx({ id: 'w1', amount: 469.47, date: '2026-09-30', merchant: 'PAYCELL/GETIR PERAKE', description: 'Getir', recipientId: 'p-getir', categoryId: 'c-bank' })
      const r = plan([line({ description: 'PAYCELL/GETIR PERAKE', amount: 120, date: '2026-10-19' })], [...fees, market, wrong], { people: [...people, getir] }).rows[0]
      expect(r.recipientId).toBe('p-getir')
      expect(r.categoryId).not.toBe('c-bank')
    })
  })

  it('bilinmeyen işyeri: yeni alıcı kararı istenir, kategori yoksa yazılamaz', () => {
    const p = plan([line({ description: 'İDDAALI BÜFE TEKEL', amount: 600 })], [])
    const r = p.rows[0]
    expect([r.status, r.kind, r.newRecipient]).toEqual(['review', 'unknown', true])
    expect(commit(p, []).problems).toEqual([{ rowKey: r.key, message: 'Karar verilmedi' }])
    expect(commit(p, [], { [r.key]: 0 }).problems[0].message).toBe('Kategori seçilmedi')
    const ok = commit(p, [], { [r.key]: 0 }, { [r.key]: { categoryId: 'c-food' } })
    expect(ok.problems).toEqual([])
    expect(ok.createdPeople.map(x => x.name)).toEqual(['İddaali Büfe Tekel'])
    expect(created(ok.ops)[0].recipientId).toBe('new-1')
  })

  it('iki ödeme satırı tek transferle eşleşir', () => {
    const t = tx({ id: 'pay', type: 'transfer', accountId: BANK, toAccountId: ACC, amount: 175130.15, date: '2026-10-11' })
    const p = plan([
      line({ description: 'ÖDEMENİZ İÇİN TEŞEKKÜR EDERİZ', amount: -75130.15, kind: 'payment' }),
      line({ description: 'ÖDEMENİZ İÇİN TEŞEKKÜR EDERİZ', amount: -100000, kind: 'payment' }),
    ], [t])
    expect(p.rows.map(r => r.status)).toEqual(['exists', 'exists'])
  })

  it('gelir tarafı eşleşmeyen ödeme karar ister, kaynak hesaptan transfer önerir', () => {
    const old = tx({ id: 'old', type: 'transfer', accountId: BANK, toAccountId: ACC, amount: 100, date: '2026-08-01' })
    const p = plan([line({ description: 'ÖDEMENİZ İÇİN TEŞEKKÜR EDERİZ', amount: -5000, kind: 'payment' })], [old])
    const r = p.rows[0]
    expect([r.status, r.recommended]).toEqual(['review', null])
    const c = commit(p, [old], { [r.key]: 1 })
    expect(created(c.ops)[0]).toMatchObject({ type: 'transfer', accountId: BANK, toAccountId: ACC, amount: 5000 })
  })
})

describe('taksitler', () => {
  const inst = (k: number, date: string, amount: number) =>
    line({ description: 'IKEA-ÜMRANIYE MAĞAZA', amount, date, installment: { index: k, count: 3, total: 1099.91 } })

  it('yeni taksitli alım bankanın tutarlarıyla tüm taksitleri oluşturur; sonraki ay kimlikten bulunur', () => {
    const hist = [tx({ id: 'h', amount: 10, date: '2026-08-01', merchant: 'KOÇTAŞ-ÜMRANİYE MAĞAZA', recipientId: 'p-ikea', categoryId: 'c-ev', description: 'IKEA' })]
    const p1 = plan([inst(1, '2026-10-11', 366.65)], hist)
    expect([p1.rows[0].status, p1.rows[0].kind]).toEqual(['new', 'installment-new'])
    const c1 = commit(p1, hist)
    const rows = created(c1.ops)
    expect(rows.map(r => [r.amount, r.date, r.installIndex])).toEqual([[366.65, '2026-10-11', 1], [366.63, '2026-11-11', 2], [366.63, '2026-12-11', 3]])
    expect(new Set(rows.map(r => r.installGroupId)).size).toBe(1)

    // Sonraki ekstre: 2. taksit (satır tarihi alım + 1 ay)
    const p2 = plan([inst(2, '2026-11-11', 366.63)], [...hist, ...rows])
    expect([p2.rows[0].status, p2.rows[0].reason]).toEqual(['exists', expect.stringContaining('daha önce içe aktarılmış')])
  })

  it('hesap açılışından önceki alımın taksiti açılış bakiyesindedir', () => {
    const r = plan([inst(5, '2026-08-14', 1455.82)], []).rows[0]
    expect([r.status, r.kind]).toEqual(['exists', 'opening'])
  })

  it('tek seferde girilmiş taksitli alım tanınır', () => {
    const lump = tx({ id: 'lump', amount: 1099.91, date: '2026-09-11', description: 'Toplu' })
    const r = plan([inst(2, '2026-10-11', 366.63)], [lump]).rows[0]
    expect([r.status, r.kind, r.match?.txIds]).toEqual(['exists', 'lump', ['lump']])
  })

  it('elle girilmiş taksit kuruş farkıyla eşleşir', () => {
    const t = tx({ id: 'm2', amount: 366.64, date: '2026-10-11', isInstallment: true, installIndex: 2, installTotal: 3, installGroupId: 'g' })
    const r = plan([inst(2, '2026-10-11', 366.63)], [t]).rows[0]
    expect([r.status, r.note]).toEqual(['exists', '0,01 ₺ kuruş farkı'])
  })

  it('iptal edilen taksitli alım: sistemdeki grup silinmek üzere önerilir', () => {
    const group = [1, 2, 3].map(k => tx({ id: `g${k}`, amount: 550, date: addMonthsIso('2026-09-28', k - 1), isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'G' }))
    const total = { index: 0, count: 3, total: 1650 }
    const p = plan([
      line({ description: 'BEYMEN', amount: -550, date: '2026-09-28', installment: { ...total, index: 1 } }),
      line({ description: 'BEYMEN', amount: 550, date: '2026-10-28', installment: { ...total, index: 2 } }),
      line({ description: 'BEYMEN', amount: -550, date: '2026-10-28', installment: { ...total, index: 2 } }),
    ], group)
    const cancel = p.rows.find(r => r.kind === 'cancel')!
    expect(cancel.recommended).toBe(0)
    expect(cancel.options[0].actions).toEqual([{ type: 'delete', txIds: ['g1', 'g2', 'g3'] }])
    const c = commit(p, group, { [cancel.key]: 0 })
    expect(c.deletedTxIds.sort()).toEqual(['g1', 'g2', 'g3'])
    expect(c.undo).toContainEqual({ kind: 'patchMany', table: 'transactions', ids: expect.arrayContaining(['g1', 'g2', 'g3']), patch: { deleted_at: null } })
  })

  it('kategorilere bölünmüş taksit grubu kendiliğinden silinmeye önerilmez, elle kontrol istenir', () => {
    const group = [1, 2, 3].map(k => tx({ id: `s${k}`, amount: 550, date: addMonthsIso('2026-09-28', k - 1), isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'S',
      categorySplits: [{ categoryId: 'c-ev', amount: 300 }, { categoryId: 'c-food', amount: 250 }] }))
    const total = { index: 0, count: 3, total: 1650 }
    const p = plan([
      line({ description: 'BEYMEN', amount: -550, date: '2026-09-28', installment: { ...total, index: 1 } }),
      line({ description: 'BEYMEN', amount: 550, date: '2026-10-28', installment: { ...total, index: 2 } }),
      line({ description: 'BEYMEN', amount: -550, date: '2026-10-28', installment: { ...total, index: 2 } }),
    ], group)
    const cancel = p.rows.find(r => r.kind === 'cancel')!
    expect(cancel.options.some(o => o.actions.some(a => a.type === 'delete'))).toBe(false)
    expect(cancel.recommended).toBeNull()
    expect(cancel.issue).toContain('elle kontrol et')
    expect(cancel.reason).toContain('kategorilere bölünmüş')
  })

  it('iadesi düşülmüş net giriş: alım ve iade dizisi sistemdeki gruba bağlanır', () => {
    const group = [1, 2, 3].map(k => tx({ id: `n${k}`, amount: 700, date: addMonthsIso('2026-08-23', k - 1), isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'N' }))
    const p = plan([
      line({ description: 'AMAZON', amount: 1400, date: '2026-09-23', installment: { index: 2, count: 3, total: 4200 } }),
      line({ description: 'AMAZON', amount: -700, date: '2026-09-23', installment: { index: 2, count: 3, total: 2100 } }),
    ], group)
    expect(p.rows.map(r => [r.status, r.match?.txIds])).toEqual([['exists', ['n2']], ['exists', ['n2']]])
  })

  it('aynı işyerinden ayrı taksitli alım, başka alımın grubuna "net" diye bağlanmaz', () => {
    // Sistemde 27 Kas'ta 3 × 774,44 Amazon alımı var; dönem içinde 2. taksiti de
    // görünüyor (aynı grup). 30 Kas'taki 3 × 949,68 Amazon alımı ayrı bir alımdır.
    const group = [1, 2, 3].map(k => tx({ id: `a${k}`, amount: 774.44, date: addMonthsIso('2026-09-27', k - 1), merchant: 'IYZICO *AMAZON.COM.T', isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'A' }))
    const p = plan([
      line({ description: 'IYZICO *AMAZON.COM.T', amount: 949.68, date: '2026-09-30', installment: { index: 1, count: 3, total: 2849.04 } }),
      line({ description: 'IYZICO *AMAZON.COM.T', amount: 774.44, date: '2026-10-27', installment: { index: 2, count: 3, total: 2323.32 } }),
    ], group)
    const newBuy = p.rows.find(r => r.lines.includes(0))!
    expect([newBuy.kind, newBuy.match, newBuy.options[newBuy.recommended!].key]).toEqual(['installment-new', undefined, 'create-new'])
    expect(p.rows.find(r => r.lines.includes(1))?.match?.txIds).toEqual(['a2'])
  })
})

describe('iade, net sıfır, ters kontrol', () => {
  it('aynı tutarlı ama başka işyerinin kaydı "olası mükerrer" sayılmaz', () => {
    const other = tx({ id: 'e', amount: 125, date: '2026-10-01', merchant: 'ERENKÖY EKMEK', description: 'Erenköy Ekmek' })
    const p = plan([line({ description: 'EMAAR AVM', amount: 125, date: '2026-10-08' })], [other])
    const r = p.rows[0]
    expect(r.kind).not.toBe('possible-dup')
    expect(r.match).toBeUndefined()
    expect(r.options.some(o => o.actions.some(a => a.type === 'create'))).toBe(true)
  })

  it('aynı tutarlı, işyeri bilinmeyen (elle girilmiş) kayıt hâlâ "olası mükerrer" sorulur', () => {
    const manual = tx({ id: 'm', amount: 125, date: '2026-10-01', description: 'Ekmek' })
    const p = plan([line({ description: 'EMAAR AVM', amount: 125, date: '2026-10-08' })], [manual])
    expect([p.rows[0].kind, p.rows[0].match?.txIds]).toEqual(['possible-dup', ['m']])
  })

  it('aynı işyerinin yazım farkı (aynı marka) mükerrer olarak sorulur', () => {
    const t = tx({ id: 'k', amount: 125, date: '2026-10-01', merchant: 'MIGROS 4512 KADIKOY' })
    const p = plan([line({ description: 'MIGROS SANAL MARKET', amount: 125, date: '2026-10-08' })], [t])
    expect([p.rows[0].kind, p.rows[0].match?.txIds]).toEqual(['possible-dup', ['k']])
  })

  it('aynı tutarda çekim + iade: ikisini de girmemek önerilir', () => {
    const p = plan([
      line({ description: 'LinkedIn Pre', amount: 2108.33, date: '2026-10-01' }),
      line({ description: 'LinkedIn Pre', amount: -2108.33, date: '2026-10-02' }),
    ], [])
    expect(p.rows).toHaveLength(1)
    expect([p.rows[0].kind, p.rows[0].recommended, p.rows[0].lines]).toEqual(['net-zero', 0, [0, 1]])
  })

  it('iade, aynı tutardaki alıma bağlanmayı önerir', () => {
    const orig = tx({ id: 'o', amount: 335, date: '2026-10-01', merchant: 'AMAZON', recipientId: 'p-ikea', categoryId: 'c-ev', description: 'Kedi kumu', tags: ['Ev'] })
    const p = plan([line({ description: 'AMAZON', amount: -335, date: '2026-10-20' })], [orig])
    const r = p.rows[0]
    expect([r.kind, r.issue]).toEqual(['refund', 'İade — asıl alım bulundu'])
    const made = created(commit(p, [orig], { [r.key]: 0 }).ops)[0]
    expect(made).toMatchObject({ amount: -335, refundOfId: 'o', description: '[İade] Kedi kumu', tags: ['Ev', 'İade'] })
  })

  describe('geç işlenen iade (elle girilmiş, onay bekliyor)', () => {
    const refundLine = () => line({ description: 'TRENDYOL IADE', amount: -219.9, date: '2026-10-20' })
    const pendingRefund = (date: string) => tx({ id: 'r1', amount: -219.9, date, approvalStatus: 'pending', description: '[İade] Trendyol', tags: ['İade'] })
    const patchOps = (ops: BatchOp[]) => ops.filter(o => o.kind === 'patch' && o.table === 'transactions') as unknown as { id: string; patch: Record<string, unknown> }[]

    it('12 gün önce girilmiş iade → olası mükerrer; "atla" önerilir, onaylanınca kayıt onaylanır, yeni kayıt oluşmaz', () => {
      const t = pendingRefund('2026-10-08')
      const p = plan([refundLine()], [t])
      const r = p.rows.find(x => x.lines.includes(0))!
      expect([r.status, r.kind, r.issue, r.match?.txIds]).toEqual(['review', 'possible-dup', 'Olası mükerrer iade', ['r1']])
      expect(r.options[r.recommended!].key).toBe('keep')
      expect(r.reason).toContain('12 gün')
      expect(r.reason).toContain('onay bekliyor')
      expect(r.sideEffects).toEqual([])
      const c = commit(p, [t], { [r.key]: r.recommended! })
      expect(created(c.ops)).toEqual([])
      expect(r.options[0].label).toBe('Aynı kayıt (tarihi 20 Eki olsun)')
      expect(r.reason).toContain('20 Eki olarak düzeltilir')
      // Onay, işyeri ve tarih tek yamada; geri alma tarihi ve onayı eski haline döndürür
      expect(patchOps(c.ops).filter(o => o.id === 'r1')).toHaveLength(1)
      expect(patchOps(c.ops).find(o => o.id === 'r1')?.patch).toEqual({
        approvalStatus: 'approved', approvedAt: '2026-11-01T10:00:00.000Z', merchant: 'TRENDYOL IADE', date: '2026-10-20',
      })
      expect(patchOps(c.undo).find(o => o.id === 'r1')?.patch).toMatchObject({ approvalStatus: 'pending', date: '2026-10-08', merchant: null })
      expect(c.problems).toEqual([])
    })

    it('"aynı kayıt" seçildikten sonra ekstre yeniden yüklenirse satır doğrudan "zaten var" olur', () => {
      const t = pendingRefund('2026-10-08')
      const p = plan([refundLine()], [t])
      const r = p.rows.find(x => x.lines.includes(0))!
      const c = commit(p, [t], { [r.key]: r.recommended! })
      const after = { ...t, ...patchOps(c.ops).find(o => o.id === 'r1')!.patch } as Transaction
      expect([after.approvalStatus, after.date, after.merchant]).toEqual(['approved', '2026-10-20', 'TRENDYOL IADE'])
      const again = plan([refundLine()], [after])
      const r2 = again.rows.find(x => x.lines.includes(0))!
      expect([r2.status, r2.kind, r2.match?.txIds]).toEqual(['exists', 'refund', ['r1']])
      expect(created(commit(again, [after]).ops)).toEqual([])
    })

    it('"yine de gir": yeni iade oluşur, bekleyen kayıt onaylanmaz', () => {
      const t = pendingRefund('2026-10-08')
      const p = plan([refundLine()], [t])
      const r = p.rows.find(x => x.lines.includes(0))!
      const c = commit(p, [t], { [r.key]: r.options.findIndex(o => o.key === 'standalone') }, { [r.key]: { categoryId: 'c-ev' } })
      expect(c.problems).toEqual([])
      const made = created(c.ops)
      expect(made).toHaveLength(1)
      expect(made[0]).toMatchObject({ type: 'expense', amount: -219.9 })
      expect(patchOps(c.ops).filter(o => o.id === 'r1')).toEqual([])
    })

    it('aynı gündeki iade doğrudan "zaten var" olur ve onaylanır', () => {
      const t = pendingRefund('2026-10-20')
      const r = plan([refundLine()], [t]).rows.find(x => x.lines.includes(0))!
      expect([r.status, r.kind, r.match?.txIds]).toEqual(['exists', 'refund', ['r1']])
      expect(r.sideEffects).toEqual([{ type: 'patch', txId: 'r1', patch: { approvalStatus: 'approved', merchant: 'TRENDYOL IADE' } }])
    })

    it('3 gün farklı iade (işyeri öğrenilmiş olsa da) sorulur, tarihi ekstredeki güne çekilir', () => {
      const t = tx({ id: 'r1', amount: -219.9, date: '2026-10-17', merchant: 'TRENDYOL IADE', description: '[İade] Trendyol', tags: ['İade'] })
      const r = plan([refundLine()], [t]).rows.find(x => x.lines.includes(0))!
      expect([r.status, r.kind, r.match?.txIds]).toEqual(['review', 'possible-dup', ['r1']])
      expect(r.options[0].actions).toEqual([{ type: 'patch', txId: 'r1', patch: { date: '2026-10-20' } }])
    })

    it('bu hesabın ekstresinden girilmiş iade farklı günse sorulmaz', () => {
      const t = { ...pendingRefund('2026-10-17'), approvalStatus: null }
      const r = plan([refundLine()], [t], { importedTxIds: new Set(['r1']) }).rows.find(x => x.lines.includes(0))!
      expect(r.kind).not.toBe('possible-dup')
      expect(r.match?.txIds ?? []).not.toContain('r1')
    })

    it('önceden "girme" denmiş satırda "aynı kayıt" seçeneği onay ve tarih eylemini korur, anahtar tekrarlanmaz', () => {
      const t = pendingRefund('2026-10-08')
      const first = plan([refundLine()], [t]).rows.find(x => x.lines.includes(0))!
      const r = plan([refundLine()], [t], { skipped: new Set([first.stableKey]) }).rows.find(x => x.lines.includes(0))!
      expect(r.options.map(o => o.key)).toEqual(['keep', 'standalone', 'delete'])
      expect(r.options[0].actions).toEqual(first.options[0].actions)
      expect(r.options[0].actions).toEqual([{ type: 'patch', txId: 'r1', patch: { approvalStatus: 'approved', merchant: 'TRENDYOL IADE', date: '2026-10-20' } }])
    })

    it('30 günden uzak aynı tutarlı iade eşleşmez', () => {
      const t = pendingRefund('2026-09-15')
      const r = plan([refundLine()], [t]).rows.find(x => x.lines.includes(0))!
      expect(r.kind).toBe('refund')
      expect(r.match).toBeUndefined()
    })
  })

  it('ekstrede olmayan, bonusla ödenmiş kayıt silinmek üzere önerilir', () => {
    const t = tx({ id: 'eth', amount: 490, date: '2026-10-23', description: 'Ethem Et' })
    const p = plan([line({ description: 'BONUS BEDAVA ALIŞVERİŞ', amount: null, bonus: -490, date: '2026-10-23' })], [t])
    const orphan = p.rows.find(r => r.kind === 'orphan')!
    expect(orphan.recommended).toBe(1)
    expect(orphan.options[1].actions).toEqual([{ type: 'delete', txIds: ['eth'] }])
  })

  it('mükerrer kayıt: ekstrede tek satır, sistemde iki kayıt varsa orphan nedenini söyler', () => {
    const a = tx({ id: 'sf1', amount: 100, date: '2026-10-11', description: 'Şimşek Fırın' })
    const b = tx({ id: 'sf2', amount: 100, date: '2026-10-11', description: 'Şimşek Fırın' })
    const p = plan([line({ description: 'SIMSEK UN VE UNLU MAMUL', amount: 100, date: '2026-10-11' })], [a, b])
    const orphan = p.rows.find(r => r.kind === 'orphan')!
    expect(orphan.reason).toContain('ikinci kez girilmiş')
  })

  it('aynı tutar farklı işyeri adı: orphan neden eşleşmediğini söyler', () => {
    const t = tx({ id: 'sf1', amount: 100, date: '2026-10-11', description: 'Şimşek Fırın', merchant: 'MIGROS ATASEHIR' })
    const p = plan([line({ description: 'SIMSEK UN VE UNLU MAMUL', amount: 100, date: '2026-10-11' })], [t])
    const orphan = p.rows.find(r => r.kind === 'orphan')!
    expect(orphan.reason).toContain('işyeri adı farklı')
  })

  it('"girme" kararı hatırlanır', () => {
    const lines = [line({ description: 'BİLİNMEYEN YER', amount: 99 })]
    const p1 = plan(lines, [])
    const c = commit(p1, [], { [p1.rows[0].key]: 2 })
    expect(c.skippedKeys).toEqual([p1.rows[0].stableKey])
    const p2 = plan(lines, [], { skipped: new Set(c.skippedKeys) })
    expect(p2.rows[0].status).toBe('exists')
  })

  it('"Var olan alıcıyla gir": alıcı seçilmeden kayıt yok, seçilince o alıcıyla', () => {
    const lines = [line({ description: 'BİLİNMEYEN YER', amount: 99 })]
    const p1 = plan(lines, [])
    const row = p1.rows[0]
    expect(row.options.map(o => o.key)).toEqual(['create-new', 'create', 'skip', 'create-existing'])
    const i = row.options.findIndex(o => o.key === 'create-existing')
    const bare = commit(p1, [], { [row.key]: i }, { [row.key]: { categoryId: 'c-hgs' } })
    expect(bare.problems).toEqual([{ rowKey: row.key, message: 'Alıcı seçilmedi' }])
    const ok = commit(p1, [], { [row.key]: i }, { [row.key]: { categoryId: 'c-hgs', recipientId: 'p-itc' } })
    expect(ok.problems).toEqual([])
    expect(created(ok.ops)[0]).toMatchObject({ recipientId: 'p-itc', categoryId: 'c-hgs' })
  })

  it('dönem içi listede taksit bilgisi olmayan satır sistemdeki taksitle eşleşir', () => {
    const inst = tx({ id: 'i4', amount: 3902.14, date: '2026-10-03', isInstallment: true, installIndex: 4, installTotal: 8, installGroupId: 'G8' })
    const lines = [line({ description: 'PARATIKA/FIBASIGORTA', amount: 3902.14, date: '2026-10-03' })]
    const prov = plan(lines, [inst], { statement: { ...statement(lines), provisional: true } })
    expect(prov.rows[0].match?.txIds).toEqual(['i4'])
    // Kesilmiş ekstrede taksit bilgisi her zaman var: bilgisiz satır taksite bağlanmaz
    expect(plan(lines, [inst]).rows[0].match?.txIds).not.toEqual(['i4'])
  })

  it('aynı onay iki kez yazılsa da çift kayıt oluşmaz (kimlik satırdan türetilir)', () => {
    const hist = [tx({ id: 'h', amount: 5, date: '2026-08-01', merchant: 'HGS-1', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' })]
    const lines = [line({ description: 'HGS-1', amount: 500, date: '2026-10-20' }), line({ description: 'HGS-1', amount: 500, date: '2026-10-20' })]
    const a = created(commit(plan(lines, hist), hist).ops)
    const b = created(commit(plan(lines, hist), hist).ops)
    expect(a.map(t => t.id)).toEqual(b.map(t => t.id))
    expect(new Set(a.map(t => t.id)).size).toBe(2)   // aynı gün iki ayrı geçiş
  })

  it('onaylanan ekstre tekrar yüklenince hiçbir değişiklik önerilmez', () => {
    const hist = [tx({ id: 'h', amount: 5, date: '2026-08-01', merchant: 'HGS-1', recipientId: 'p-itc', categoryId: 'c-hgs', description: 'HGS' })]
    const lines = [
      line({ description: 'HGS-1', amount: 500, date: '2026-10-20' }),
      line({ description: 'DÖNEM FAİZİ', amount: 12.5, date: null, kind: 'fee' }),
    ]
    const c = commit(plan(lines, hist), hist)
    const after = [...hist, ...created(c.ops)]
    const again = plan(lines, after)
    expect(again.rows.map(r => r.status)).toEqual(['exists', 'exists'])
    expect(again.rows.flatMap(r => r.sideEffects)).toEqual([])
    expect(commit(again, after).ops).toEqual([])
  })

  it('faiz satırı kesim tarihine, önceki aynı adlı kaydın alıcı/kategorisiyle', () => {
    const prev = tx({ id: 'f', amount: 46.86, date: '2026-09-09', description: 'Dönem Faizi', recipientId: 'p-bank', categoryId: 'c-bank' })
    const r = plan([line({ description: 'DÖNEM FAİZİ', amount: 1630.89, date: null, kind: 'fee' })], [prev]).rows[0]
    expect([r.status, r.title, r.date, r.recipientId, r.categoryId]).toEqual(['new', 'Dönem Faizi', '2026-10-30', 'p-bank', 'c-bank'])
  })
})

describe('bankanın satırını basmadığı tutar', () => {
  it('dönemdeki aynı tutarlı sistem taksidiyle eşleşir (Burgan ZARA HOME 2/3)', () => {
    // Dönem 30 Eyl–30 Eki; 3 taksitli alımın 2. taksidi 20 Eki'de sistemde
    const inst = tx({ id: 'z2', amount: 566.67, date: '2026-10-20', description: 'Zara Home', isInstallment: true, installGroupId: 'g', installIndex: 2, installTotal: 3 })
    const r = plan([line({ description: 'Ekstrede satırı olmayan tutar (taksit ya da faiz)', amount: 566.67, date: null, kind: 'fee' })], [inst]).rows[0]
    expect(r.status).toBe('exists')
  })

  it('dönem dışındaki taksitle eşleşmez', () => {
    const inst = tx({ id: 'z3', amount: 566.67, date: '2026-11-20', description: 'Zara Home', isInstallment: true, installGroupId: 'g', installIndex: 3, installTotal: 3 })
    const r = plan([line({ description: 'Ekstrede satırı olmayan tutar (taksit ya da faiz)', amount: 566.67, date: null, kind: 'fee' })], [inst]).rows[0]
    expect(r.status).not.toBe('exists')
  })
})

describe('alacak satırı gelir olarak (cashback)', () => {
  it('karttaki "indirim" gelirinden öğrenir; yeni indirim satırı aynı gelir olarak girilir', () => {
    const cashback = tx({ id: 'cb', type: 'income', amount: 37.45, date: '2026-10-05', description: 'Yemek Cashback', recipientId: 'p-bank', categoryId: 'c-bank' })
    const p = plan([
      line({ date: '2026-10-05', description: 'YEMEKPAY /YEMEKSEPE 337.05 alşv ind', amount: -37.45 }),
      line({ date: '2026-10-12', description: 'YEMEKPAY /YEMEKSEPE 414.00 alşv ind', amount: -46 }),
    ], [cashback])
    expect(p.rows[0]).toMatchObject({ status: 'exists' })
    expect(p.rows[0].sideEffects).toEqual([{ type: 'patch', txId: 'cb', patch: { merchant: 'YEMEKPAY /YEMEKSEPE 337.05 alşv ind' } }])
    const r = p.rows[1]
    expect(r).toMatchObject({ status: 'new', kind: 'income', title: 'Yemek Cashback' })
    const made = created(commit(p, [cashback]).ops)
    expect(made.map(t => [t.type, t.amount, t.accountId, t.description, t.recipientId, t.categoryId])).toEqual([['income', 46, ACC, 'Yemek Cashback', 'p-bank', 'c-bank']])
  })

  it('alıcı adı kelime olarak aranır: "Aksi" alıcısı "BITAKSI" değildir', () => {
    expect(prettyMerchant('BITAKSI 34 TR')).toBe('Bitaksi')
    expect(prettyMerchant('Uber Eats Yemek İSTANBUL TRTR')).toBe('Uber Eats Yemek')
    const p = plan([line({ description: 'BITAKSI 34 TR', amount: 467 })], [], {
      people: [...people, { id: 'p-aksi', name: 'Aksi', role: 'recipient', createdAt: '' }],
    })
    expect(p.rows[0]).toMatchObject({ kind: 'unknown', recipientName: 'Bitaksi' })
  })
})

describe('öğrenilmemiş indirim satırı', () => {
  it('kartta en sık girilen gelir biçimi önerilir, karar sorulur', () => {
    const old = [1, 2, 3].map(i => tx({ id: `cb${i}`, type: 'income', amount: 10 * i, date: `2026-08-0${i}`, description: 'Yemek Cashback', recipientId: 'p-bank', categoryId: 'c-bank' }))
    const r = plan([line({ date: '2026-10-12', description: 'Uber Eats Yemek İSTANBU Indirim', amount: -54.7 })], old).rows[0]
    expect(r).toMatchObject({ status: 'review', kind: 'income', title: 'Yemek Cashback', recommended: 0, issue: 'İndirim satırı' })
  })
  it('gelir olarak girilmiş kart ödemeleri öneri olmaz (daha sık olsalar da)', () => {
    const pays = [1, 2, 3, 4].map(i => tx({ id: `pay${i}`, type: 'income', amount: 1000 * i, date: `2026-0${i + 4}-12`, description: 'Kredi Kartı Ödemesi' }))
    // Kategorili olsa da bu ekstrede ödeme satırıyla eşleşen gelir de sayılmaz
    const paid = tx({ id: 'pay-cat', type: 'income', amount: 500, date: '2026-10-05', description: 'Kart ödemesi', categoryId: 'c-bank' })
    // Tek cashback kaydı: eşitlikte önce gelen ödeme kaydı kazanırdı
    const cb = tx({ id: 'cb1', type: 'income', amount: 10, date: '2026-08-01', description: 'Yemek Cashback', recipientId: 'p-bank', categoryId: 'c-bank' })
    const p = plan([
      line({ date: '2026-10-05', description: 'ÖDEME-İNTERNET BANKACILIĞI', amount: -500, kind: 'payment' }),
      line({ date: '2026-10-12', description: 'Uber Eats Yemek İSTANBU Indirim', amount: -54.7 }),
    ], [...pays, paid, cb])
    expect(p.rows.find(r => r.kind === 'income')).toMatchObject({ status: 'review', title: 'Yemek Cashback' })
  })
})

describe('işyeri adı ve ödeme', () => {
  it('"Tur" gibi kelimeler ülke kodu sayılıp atılmaz', () => {
    expect(prettyMerchant('JOLLY TUR')).toBe('Jolly Tur')
  })
  it('kaynak hesapsız "gelir" olarak girilmiş kart ödemesi ödeme satırıyla eşleşir', () => {
    const pay = tx({ id: 'pay-inc', type: 'income', amount: 4146.64, date: '2026-10-12', description: 'Kredi Kartı Ödemesi' })
    const p = plan([line({ date: '2026-10-12', description: 'ÖDEME-İNTERNET BANKACILIĞI', amount: -4146.64, kind: 'payment' })], [pay])
    expect(p.rows[0]).toMatchObject({ status: 'exists', match: { txIds: ['pay-inc'] } })
  })
})

describe('akıllı alıcı ve kategori eşleştirme', () => {
  const vet: Person = { id: 'p-vet', name: 'Özel Duru Veteriner', role: 'recipient', createdAt: '' }
  const migros: Person = { id: 'p-migros', name: 'Migros', role: 'recipient', createdAt: '' }
  const hb: Person = { id: 'p-hb', name: 'Hepsiburda', role: 'recipient', createdAt: '' }
  const more = [...people, vet, migros, hb]
  const cats = [...categories, cat('c-market', 'Market'), cat('c-pet', 'Evcil Hayvan'), cat('c-giyim', 'Giyim')]
  const p2 = (lines: StatementLine[], txs: Transaction[]) => plan(lines, txs, { people: more, categories: cats })

  it('kesik ve aracılı yazım kayıtlı alıcıya gider (yeni alıcı sanılmaz)', () => {
    const hist = [tx({ id: 'h1', amount: 900, date: '2026-08-01', recipientId: 'p-vet', categoryId: 'c-pet', description: 'Aşı' })]
    const rows = p2([
      line({ description: 'OZEL DURU VETERINERL ISTANBUL TR', amount: 2500 }),
      line({ description: 'MONEYPAY/MIGROSONE ISTANBUL TR', amount: 273.8 }),
      line({ description: 'YEMEKSEPETIPAY/YEMEKSEPISTANBUL', amount: 260 }),
    ], hist).rows
    expect(rows.map(r => [r.status, r.recipientId])).toEqual([['new', 'p-vet'], ['new', 'p-migros'], ['new', 'p-ys']])
    expect(rows[0].categoryId).toBe('c-pet')
  })

  it('başka bankanın yazımı geçmişteki aynı işyerini bulur', () => {
    const hist = [tx({ id: 'h1', amount: 120, date: '2026-08-01', merchant: 'ÖZEL DURU VETERİNERL', recipientId: 'p-itc', categoryId: 'c-pet', description: 'Mama' })]
    const r = p2([line({ description: 'OZEL DURU VETERINERL ISTANBUL TR', amount: 2500 })], hist).rows[0]
    expect([r.status, r.recipientId, r.categoryId]).toEqual(['new', 'p-itc', 'c-pet'])
    expect(r.reason).toContain('ÖZEL DURU VETERİNERL')
  })

  it('aynı markanın başka şubesi markanın alıcısına gider', () => {
    const hist = [
      tx({ id: 'h1', amount: 100, date: '2026-08-01', merchant: 'KOÇTAŞ-ÜMRANİYE MAĞAZA', recipientId: 'p-itc', categoryId: 'c-ev', description: 'Raf' }),
      tx({ id: 'h2', amount: 200, date: '2026-08-03', merchant: 'KOCTAS BAYRAMPASA', recipientId: 'p-itc', categoryId: 'c-ev', description: 'Lamba' }),
    ]
    const r = p2([line({ description: 'KOÇTAŞ-KARTAL MAĞAZASI', amount: 826.65 })], hist).rows[0]
    expect([r.status, r.recipientId, r.categoryId]).toEqual(['new', 'p-itc', 'c-ev'])
    expect(r.title).toBe('iTC')   // ürün açıklaması şubeye taşınmaz
  })

  it('yeni alıcı önerilen satırda benzer kayıtlı alıcılar da seçenek olur', () => {
    const uni: Person = { id: 'p-uni', name: 'Universal Veteriner', role: 'recipient', createdAt: '' }
    const hist = [tx({ id: 'h1', amount: 900, date: '2026-08-01', recipientId: 'p-uni', categoryId: 'c-pet', description: 'Aşı' })]
    const p = plan([line({ description: 'VET HAST UNİVERSAL FATİH', amount: 450 })], hist, { people: [...more, uni], categories: cats })
    const r = p.rows[0]
    expect([r.status, r.kind, r.issue]).toEqual(['review', 'unknown', 'Yeni alıcı mı?'])
    expect(r.options.map(o => o.key)).toEqual(['create-new', 'create-sim:p-uni', 'create', 'skip', 'create-existing'])
    expect(r.options[1].label).toBe('“Universal Veteriner” ile gir')
    expect(r.reason).toContain('Universal Veteriner')
    const ok = commit(p, hist, { [r.key]: 1 })
    expect(ok.problems).toEqual([])
    expect(ok.createdPeople).toEqual([])
    expect(created(ok.ops)[0]).toMatchObject({ recipientId: 'p-uni', categoryId: 'c-pet' })
  })

  it('3 harfli alıcı adı işyerinin ilk kelimesiyle birebir tutar', () => {
    const bim: Person = { id: 'p-bim', name: 'BİM', role: 'recipient', createdAt: '' }
    const p = plan([line({ description: 'BIM BIRLESIK MAGAZALAR A.S.', amount: 210 }), line({ description: 'ABIMS DUKKAN', amount: 50, date: '2026-10-11' })], [], { people: [...more, bim], categories: cats })
    expect(p.rows[0].recipientId).toBe('p-bim')
    expect(p.rows[1].recipientId).toBeUndefined()
  })

  it('emin olunamayan benzerlik sorulur: önerilen alıcı, yeni alıcı, girme, başka alıcı', () => {
    const p = p2([line({ description: 'HEPSİPAY-HEP*HEPSİBURADA', amount: 325.12 })], [])
    const r = p.rows[0]
    expect([r.status, r.kind, r.recipientId, r.recommended, r.issue]).toEqual(['review', 'purchase', 'p-hb', 0, 'Alıcı “Hepsiburda” mı?'])
    expect(r.options.map(o => o.key)).toEqual(['create-guess', 'create-new', 'skip', 'create-existing'])
    const ok = commit(p, [], { [r.key]: 0 }, { [r.key]: { categoryId: 'c-market' } })
    expect(created(ok.ops)[0].recipientId).toBe('p-hb')
    const fresh = commit(p, [], { [r.key]: 1 }, { [r.key]: { categoryId: 'c-market' } })
    expect(fresh.createdPeople.map(x => x.name)).toEqual(['Hepsiburada'])
  })

  it('bankanın kategorisi: önce bu ekstrede eşleşen satırlardan, yoksa kategori adından', () => {
    const hist = [tx({ id: 'm1', amount: 40, date: '2026-10-10', categoryId: 'c-food', description: 'Fırın' })]
    const rows = p2([
      line({ description: 'FIRINCI', amount: 40, bankCategory: 'Yeme / İçme' }),         // sistemde var → öğretir
      line({ description: 'SMOOK CAFE GIDA', amount: 900, bankCategory: 'Yeme / İçme' }), // öğrenilenden
      line({ description: 'HAKMAR LTD', amount: 338.55, bankCategory: 'Market' }),        // ad benzerliğinden
      line({ description: 'TRENDYOL', amount: 99, bankCategory: 'Diğer' }),               // eşlenmez
    ], hist).rows
    expect(rows.map(r => [r.status, r.categoryId, r.categoryGuess]).slice(1)).toEqual([
      ['review', 'c-food', true], ['review', 'c-market', true], ['review', undefined, false],
    ])
    expect(rows[1].reason).toContain('“Yeme / İçme”')
  })

  it('rastlantısal benzerlik yeni alıcı olarak kalır', () => {
    const r = p2([line({ description: 'DÜRÜMLE ISTANBUL TR', amount: 442 })], []).rows[0]
    expect([r.kind, r.newRecipient]).toEqual(['unknown', true])
  })
})

describe('alacak satırını gelir olarak girme', () => {
  const income: Category = { id: 'c-inc', name: 'Vergi İadesi', icon: '', color: '', scope: 'income', isSystem: false, sortOrder: 0 }
  const cats = [...categories, income]

  it('her iade satırında "Gelir olarak gir" var; gelir kategorisiyle yazılır ve sonraki ekstrede öğrenilmiş olur', () => {
    const l = line({ description: 'Yurt Disi Cikis Harc Iadesi', amount: -1250, date: '2026-10-20' })
    const p = plan([l], [], { categories: cats })
    const r = p.rows[0]
    expect(r.kind).toBe('refund')
    const i = r.options.findIndex(o => o.key === 'income')
    expect(i).toBeGreaterThan(-1)
    const draft = (r.options[i].actions[0] as { draft: { type: string; amount: number } }).draft
    expect([draft.type, draft.amount]).toEqual(['income', 1250])
    expect(commit(p, [], { [r.key]: i }).problems[0].message).toBe('Kategori seçilmedi')
    const ok = commit(p, [], { [r.key]: i }, { [r.key]: { categoryId: 'c-inc' } })
    expect(ok.problems).toEqual([])
    const made = created(ok.ops)[0]
    expect([made.type, made.amount, made.categoryId]).toEqual(['income', 1250, 'c-inc'])

    // Liste başlığı seçilen karara uyar: iade "[İade] …", gelir öneksiz, elle yazılan her zaman
    expect(rowTitle(r, {})).toBe(r.title)
    expect(rowTitle(r, { [r.key]: 'standalone' })).toBe('[İade] Yurt Disi Cikis Harc Iadesi')
    expect(rowTitle(r, { [r.key]: 'income' })).toBe('Yurt Disi Cikis Harc Iadesi')
    expect(rowTitle(r, { [r.key]: 'income' }, { description: 'Harç iadesi' })).toBe('Harç iadesi')

    // Sonraki ekstre: aynı satır kendiliğinden gelir olarak önerilir
    const next = plan([line({ description: 'Yurt Disi Cikis Harc Iadesi', amount: -1250, date: '2026-10-27' })], [made], { categories: cats }).rows[0]
    expect([next.status, next.kind, next.categoryId]).toEqual(['new', 'income', 'c-inc'])
  })
})

describe('yarım kalan ekstre yeniden okununca', () => {
  it('kararlar satır sırasıyla değil satırın kimliğiyle taşınır; karşılığı olmayan atılır', () => {
    const a = () => line({ description: 'İDDAALI BÜFE TEKEL', amount: 600, date: '2026-10-05' })
    const b = () => line({ description: 'ORNEK KAFE', amount: 80, date: '2026-10-06' })
    const old = plan([a(), b()], [])
    // Okuyucu düzeltmesiyle araya (ikinci sayfadan) yeni satır girdi, sıra kaydı
    const fresh = plan([line({ description: 'KART BORC ODEMESI', amount: -500, date: '2026-10-01', kind: 'payment' }), a(), b()], [])
    const [ka, kb] = [old.rows[0].key, old.rows[1].key]
    const choices = { [ka]: 'create-new', [kb]: 'skip', L99: 'create' }
    const moved = remapByStableKey(old.rows, fresh.rows, choices)
    const rowOf = (desc: string) => fresh.rows.find(r => r.raw === desc)!.key
    expect(moved).toEqual({ [rowOf('İDDAALI BÜFE TEKEL')]: 'create-new', [rowOf('ORNEK KAFE')]: 'skip' })
    expect(rowOf('İDDAALI BÜFE TEKEL')).not.toBe(ka)
  })
})

describe('satır penceresinden etiket / abonelik', () => {
  it('düzenlemedeki etiketler (abonelik) kayda yazılır', () => {
    const p = plan([line({ description: 'NETFLIX.COM', amount: 229.99 })], [])
    const r = p.rows[0]
    const c = commit(p, [], { [r.key]: 0 }, { [r.key]: { categoryId: 'c-food', tags: ['abonelik'] } })
    expect(c.problems).toEqual([])
    expect(created(c.ops)[0].tags).toEqual(['abonelik'])
  })
})

describe('iadeyi alıma bağlama (satırın altında seçim)', () => {
  const hist = [
    tx({ id: 'a1', amount: 4143.78, date: '2026-09-18', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-ev', description: 'Mutfak robotu', tags: ['ev'] }),
    tx({ id: 'a2', amount: 2350, date: '2026-09-12', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-food', description: 'Koşu ayakkabısı' }),
    tx({ id: 'a3', amount: 410.16, date: '2026-09-30', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-food', description: 'Kitap' }),
    tx({ id: 'o1', amount: 3199, date: '2026-10-05', merchant: 'HEPSIPAY', recipientId: 'p-itc', categoryId: 'c-ev', description: 'Süpürge' }),
  ]
  const refund = () => line({ description: 'IYZICO *AMAZON.COM.T', amount: -1996.36, date: '2026-10-20' })

  it('aynı işyerinin iadeden küçük olmayan alımları aday; diğer alımlar "Diğer…" listesinde', () => {
    const r = plan([refund()], hist).rows[0]
    expect(r.options.map(o => o.key)).toEqual(['link', 'standalone', 'income', 'skip'])
    expect(r.options[r.recommended!].key).toBe('standalone')
    expect(r.refundLink!.candidates.map(c => c.txId)).toEqual(['a1', 'a2'])
    expect(r.refundLink!.more.map(c => c.txId)).toEqual(['o1'])
  })

  it('alım seçilmeden kayıt yapılmaz; seçilen alımın açıklaması, alıcısı, kategorisi ve etiketleri iadeye geçer', () => {
    const p = plan([refund()], hist)
    const r = p.rows[0]
    const mine = (c: ReturnType<typeof commit>) => c.problems.filter(x => x.rowKey === r.key)
    expect(mine(commit(p, hist, { [r.key]: 0 }))[0].message).toBe('İadenin bağlanacağı alım seçilmedi')
    const c = commit(p, hist, { [r.key]: 0 }, { [r.key]: r.refundLink!.candidates[0].patch })
    expect(mine(c)).toEqual([])
    const made = created(c.ops)[0]
    expect([made.refundOfId, made.description, made.recipientId, made.categoryId, made.amount]).toEqual(['a1', '[İade] Mutfak robotu', 'p-ys', 'c-ev', -1996.36])
    expect(made.tags).toEqual(['ev', 'İade'])
  })
})

describe('"İade, alıma bağla" her alacak satırında', () => {
  const hist = [
    tx({ id: 'a1', amount: 4143.78, date: '2026-09-18', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-ev', description: 'Mutfak robotu', tags: ['ev'] }),
    tx({ id: 'a2', amount: 2350, date: '2026-09-12', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-food', description: 'Koşu ayakkabısı' }),
  ]

  it('açılış bakiyesindeki iade taksiti de bir alıma bağlanıp girilebilir', () => {
    const l = line({ description: 'IYZICO *AMAZON.COM.T', amount: -1219.34, date: '2026-10-10', installment: { index: 5, count: 6, total: 7316 } })
    const p = plan([l], hist)
    const r = p.rows[0]
    expect([r.status, r.kind]).toEqual(['exists', 'opening'])
    expect(r.options.map(o => o.key)).toEqual(['keep', 'create', 'link', 'refund-whole'])
    expect(r.refundLink!.candidates.map(c => c.txId)).toEqual(['a1', 'a2'])
    const i = r.options.findIndex(o => o.key === 'link')
    expect(commit(p, hist, { [r.key]: i }).problems[0].message).toBe('İadenin bağlanacağı alım seçilmedi')
    const c = commit(p, hist, { [r.key]: i }, { [r.key]: r.refundLink!.candidates[0].patch })
    expect(c.problems).toEqual([])
    const made = created(c.ops)[0]
    expect([made.refundOfId, made.description, made.amount]).toEqual(['a1', '[İade] Mutfak robotu', -1219.34])
  })

  it('sistemde bağlantısız duran iade kaydı, yeni kayıt açılmadan alıma bağlanır', () => {
    const ref = tx({ id: 'r1', amount: -1996.36, date: '2026-10-20', description: 'Amazon iade' })
    const all = [...hist, ref]
    const p = plan([line({ description: 'IYZICO *AMAZON.COM.T', amount: -1996.36, date: '2026-10-20' })], all)
    const r = p.rows[0]
    expect([r.status, r.match?.txIds]).toEqual(['exists', ['r1']])
    const i = r.options.findIndex(o => o.key === 'link')
    expect(i).toBeGreaterThan(0)
    const c = commit(p, all, { [r.key]: i }, { [r.key]: r.refundLink!.candidates[0].patch })
    expect(c.problems).toEqual([])
    expect(created(c.ops)).toEqual([])
    expect(c.patchedTxIds).toEqual(['r1'])
    const op = c.ops.find(o => o.kind === 'patch' && o.id === 'r1') as Extract<BatchOp, { kind: 'patch' }>
    expect(op.patch).toMatchObject({ refundOfId: 'a1', description: '[İade] Mutfak robotu', categoryId: 'c-ev' })
  })

  it('aynı ekstrede başlayan taksitli alım da aday; iade grubun 1. taksitine bağlanır', () => {
    const buy = line({ description: 'IYZICO *AMAZON.COM.T', amount: 5911.85, date: '2026-10-08', installment: { index: 1, count: 3, total: 17735.51 } })
    const back = line({ description: 'IYZICO *AMAZON.COM.T', amount: -1219.34, date: '2026-10-08', installment: { index: 1, count: 3, total: 3658 } })
    const p = plan([buy, back], [])
    const r = p.rows.find(x => (x.amount ?? 0) < 0)!
    const i = r.options.findIndex(o => o.key === 'link')
    expect(i).toBeGreaterThanOrEqual(0)
    const c0 = r.refundLink!.candidates.find(c => c.fromStatement)!
    expect([c0.amount, c0.title]).toEqual([17735.51, 'Amazon · 3 taksit'])
    const buyRow = p.rows.find(x => x.kind === 'installment-new')!
    const c = commit(p, [], { [r.key]: i, [buyRow.key]: 0 }, { [r.key]: { ...c0.patch, categoryId: 'c-ev' }, [buyRow.key]: { categoryId: 'c-ev' } })
    expect(c.problems).toEqual([])
    const made = created(c.ops)
    const first = made.find(t => t.installIndex === 1)!
    expect(made.find(t => t.refundOfId)?.refundOfId).toBe(first.id)
  })

  it('sistemde gelir olarak duran alacağa bağlama önerilmez; harcamaya hiç önerilmez', () => {
    const inc = tx({ id: 'i1', type: 'income', amount: 1996.36, date: '2026-10-20', description: 'Amazon iade' })
    const p = plan([line({ description: 'IYZICO *AMAZON.COM.T', amount: -1996.36, date: '2026-10-20' }), line({ description: 'IYZICO *AMAZON.COM.T', amount: 50, date: '2026-10-21' })], [...hist, inc])
    for (const r of p.rows) expect(r.options.some(o => o.key === 'link')).toBe(false)
  })
})

describe('taksitli iadeyi tek iadeye çevirme ve tutarı düzeltme', () => {
  const hist = [tx({ id: 'a1', amount: 17735.51, date: '2026-09-18', merchant: 'IYZICO *AMAZON.COM.T', recipientId: 'p-ys', categoryId: 'c-ev', description: 'Amazon' })]
  const back = (index: number, date: string) => line({ description: 'IYZICO *AMAZON.COM.T', amount: -1219.34, date, installment: { index, count: 3, total: 3658 } })

  it('taksitli iade toplamıyla tek iade olarak girilir, alıma bağlanabilir; sonraki taksitler "tek kayıt" olur', () => {
    const p = plan([back(1, '2026-10-08')], hist)
    const r = p.rows[0]
    const i = r.options.findIndex(o => o.key === 'refund-whole')
    // Tek satırlık taksitli iadede de önerilen budur: "yalnız bu taksit" altta kalır
    expect(r.recommended).toBe(i)
    expect(r.options[i].label).toBe('Tek iade olarak gir (toplam 3.658,00 ₺)')
    const c = commit(p, hist, { [r.key]: i }, { [r.key]: r.refundLink!.candidates[0].patch })
    expect(c.problems).toEqual([])
    const made = created(c.ops)
    expect(made.map(t => [t.amount, t.date, t.isInstallment, t.refundOfId])).toEqual([[-3658, '2026-10-08', false, 'a1']])

    // Sonraki ekstre: 2. taksit tekrar sorulmaz
    const next = plan([back(2, '2026-11-08')], [...hist, ...made]).rows[0]
    expect([next.status, next.kind]).toEqual(['exists', 'lump'])
  })

  it('tek iade, kullanıcı seçmeden asıl alıma bağlı gelir (tutar birebir tutmasa da)', () => {
    const p = plan([back(1, '2026-10-08')], hist)
    const r = p.rows[0]
    const c = commit(p, hist, { [r.key]: r.recommended! })
    expect(c.problems).toEqual([])
    expect(created(c.ops).map(t => [t.amount, t.refundOfId, t.categoryId, t.description])).toEqual([[-3658, 'a1', 'c-ev', '[İade] Amazon']])
  })

  it('sistemdeki taksitli alımın iadesi grubun 1. taksidine bağlanır', () => {
    const buy = [1, 2, 3].map(k => tx({ id: `b${k}`, amount: 1500, date: addMonthsIso('2026-08-18', k - 1), isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'B', merchant: 'IYZICO *AMAZON.COM.T', categoryId: 'c-ev', description: 'Amazon' }))
    const p = plan([back(1, '2026-10-08')], buy)
    const r = p.rows[0]
    const c = commit(p, buy, { [r.key]: r.recommended! })
    expect(c.problems).toEqual([])
    expect(created(c.ops).map(t => t.refundOfId)).toEqual(['b1'])
  })

  it('aynı işyerinden alım yoksa bağ önerilmez', () => {
    const other = [tx({ id: 'o1', amount: 5000, date: '2026-09-18', merchant: 'MIGROS KADIKOY', description: 'Migros' })]
    const p = plan([back(1, '2026-10-08')], other)
    const r = p.rows[0]
    const c = commit(p, other, { [r.key]: r.recommended! }, { [r.key]: { categoryId: 'c-ev' } })
    expect(created(c.ops).map(t => t.refundOfId)).toEqual([undefined])
  })

  it('sistemde taksitli duran iade, taksitleri silinip tek iadeye çevrilir', () => {
    const group = [1, 2, 3].map(k => tx({ id: `g${k}`, amount: -1219.34, date: addMonthsIso('2026-10-08', k - 1), isInstallment: true, installIndex: k, installTotal: 3, installGroupId: 'G', categoryId: 'c-ev', description: '[İade] Amazon', refundOfId: k === 1 ? 'a1' : undefined }))
    const all = [...hist, ...group]
    const p = plan([back(1, '2026-10-08')], all)
    const r = p.rows[0]
    expect([r.status, r.match?.txIds]).toEqual(['exists', ['g1']])
    const i = r.options.findIndex(o => o.key === 'refund-whole')
    expect(r.options[i].label).toContain('sistemdeki 3 taksit silinir')
    const c = commit(p, all, { [r.key]: i })
    expect(c.problems).toEqual([])
    expect(c.deletedTxIds.sort()).toEqual(['g1', 'g2', 'g3'])
    expect(created(c.ops).map(t => [t.amount, t.refundOfId, t.categoryId])).toEqual([[-3658, 'a1', 'c-ev']])
  })

  it('tutar elle düzeltilir; iadede işaret korunur, taksit grubunda değişmez', () => {
    const p = plan([back(1, '2026-10-08')], hist)
    const r = p.rows[0]
    const i = r.options.findIndex(o => o.key === 'refund-whole')
    const c = commit(p, hist, { [r.key]: i }, { [r.key]: { categoryId: 'c-ev', amount: 3000 } })
    expect(created(c.ops).map(t => t.amount)).toEqual([-3000])

    const buy = plan([line({ description: 'IYZICO *AMAZON.COM.T', amount: 100, date: '2026-10-08', installment: { index: 1, count: 3, total: 300 } })], hist)
    const b = buy.rows[0]
    const made = created(commit(buy, hist, { [b.key]: 0 }, { [b.key]: { categoryId: 'c-ev', amount: 999 } }).ops)
    expect(made.map(t => t.amount)).toEqual([100, 100, 100])
  })
})

describe('abonelik öğrenimi', () => {
  const draftTags = (p: ReturnType<typeof plan>) => {
    const a = p.rows[0].options[0].actions[0]
    return a.type === 'create' ? a.draft.tags : undefined
  }
  it('tek kayıtta abonelik işaretlendiyse sonraki ekstrede de abonelik gelir', () => {
    const hist = [tx({ id: 'n1', amount: 229.99, date: '2026-09-10', merchant: 'NETFLIX.COM', recipientId: 'p-itc', categoryId: 'c-food', description: 'Netflix', tags: ['abonelik'] })]
    expect(draftTags(plan([line({ description: 'NETFLIX.COM', amount: 229.99, date: '2026-10-10' })], hist))).toEqual(['abonelik'])
  })
  it('son kayıtta işaret kaldırıldıysa artık abonelik gelmez', () => {
    const hist = [
      tx({ id: 'n1', amount: 229.99, date: '2026-08-10', merchant: 'NETFLIX.COM', recipientId: 'p-itc', categoryId: 'c-food', description: 'Netflix', tags: ['abonelik'] }),
      tx({ id: 'n2', amount: 229.99, date: '2026-09-10', merchant: 'NETFLIX.COM', recipientId: 'p-itc', categoryId: 'c-food', description: 'Netflix' }),
    ]
    expect(draftTags(plan([line({ description: 'NETFLIX.COM', amount: 229.99, date: '2026-10-10' })], hist))).toBeUndefined()
  })
})

describe('iade adayları: aynı ekstredeki alımlar', () => {
  const ys = (amount: number, date: string) => line({ description: 'YEMEKSEPETIPAY/YEMEKSEPISTANBUL', amount, date })

  it('aynı gün aynı işyerinden alımlar aday olur; en yakın tarih önce', () => {
    const p = plan([ys(1329.52, '2026-10-24'), ys(1265.73, '2026-10-24'), ys(476.15, '2026-10-20'), ys(-143.98, '2026-10-24')], [])
    const r = p.rows.find(x => x.kind === 'refund')!
    const c = r.refundLink!.candidates
    expect(c.map(x => [x.amount, x.fromStatement])).toEqual([[1329.52, true], [1265.73, true], [476.15, true]])
    expect(r.options.map(o => o.key)[0]).toBe('link')
  })

  it('bağlanan ekstre alımı da girilirse kayıt olur; alım "Girme" ile atlanırsa uyarı verir', () => {
    const p = plan([ys(1329.52, '2026-10-24'), ys(-143.98, '2026-10-24')], [])
    const buy = p.rows.find(x => x.kind !== 'refund')!
    const ref = p.rows.find(x => x.kind === 'refund')!
    const patch = { ...ref.refundLink!.candidates[0].patch, categoryId: 'c-food' }
    const pick = (o: string) => buy.options.findIndex(x => x.key === o)
    expect(buy.recipientId).toBe('p-ys')   // "Yemeksepeti" alıcısı tanınır: satır doğrudan "Gir"
    const ok = commit(p, [], { [buy.key]: pick('create'), [ref.key]: 0 }, { [buy.key]: { categoryId: 'c-food' }, [ref.key]: patch })
    expect(ok.problems).toEqual([])
    const made = created(ok.ops)
    expect(made.find(t => t.amount < 0)!.refundOfId).toBe(made.find(t => t.amount > 0)!.id)
    const bad = commit(p, [], { [buy.key]: pick('skip'), [ref.key]: 0 }, { [ref.key]: patch })
    expect(bad.problems.map(x => x.message)).toEqual(['Bağlanan alım bu onayda girilmiyor; önce o alımı gir ya da başka bir alım seç'])
  })
})

describe('iade adayları: benzerlik', () => {
  const refund = () => line({ description: 'YEMEKPAY /YEMEKSEPE', amount: -73.26, date: '2026-10-25' })

  it('farklı yazılmış işyeri adı ve elle girilmiş (işyeri adı olmayan) alıcılı kayıt aday olur', () => {
    const hist = [
      tx({ id: 'y1', amount: 300, date: '2026-10-10', merchant: 'YEMEKSEPETIPAY/YEMEKSEPISTANBUL', categoryId: 'c-food', description: 'Dilay Ocakbaşı' }),
      tx({ id: 'y2', amount: 150, date: '2026-10-20', recipientId: 'p-ys', categoryId: 'c-food', description: 'Komagene' }),
      tx({ id: 'x1', amount: 900, date: '2026-10-24', merchant: 'IKEA-KARTAL', categoryId: 'c-ev', description: 'Raf' }),
    ]
    const r = plan([refund()], hist).rows.find(x => x.kind === 'refund')!
    expect(r.refundLink!.candidates.map(c => c.txId)).toEqual(['y2', 'y1'])   // en yakın tarih önce
    expect(r.refundLink!.more.map(c => c.txId)).toEqual(['x1'])
  })

  it('"Diğer…" listesinde benzer olan, tarihi daha yakın olsa da alakasızın önüne geçer', () => {
    const hist = [
      tx({ id: 'u1', amount: 500, date: '2026-10-24', merchant: 'SHELL ACIBADEM', categoryId: 'c-ev', description: 'Benzin' }),
      tx({ id: 's1', amount: 200, date: '2026-04-01', merchant: 'YEMEKSEPETIPAY/YEMEKSEPISTANBUL', categoryId: 'c-food', description: 'Eski sipariş' }),
    ]
    const r = plan([refund()], hist).rows.find(x => x.kind === 'refund')!
    expect(r.refundLink!.candidates).toEqual([])      // 180 günden eski: aday değil
    expect(r.refundLink!.more.map(c => c.txId)).toEqual(['s1', 'u1'])
  })
})

/* ── Dönem içi işlemler PDF'indeki taksitli iade ──────────────────────────────
   Garanti'nin "Dönem İçi İşlemler" dökümünde taksitli iadenin tutarı TAKSİT
   BAŞINA basılır (1/3 … 495,00−); toplamı ayrıştırıcı taksit sayısıyla çarparak
   türetir. Türetirken işareti korursa `installment.total` negatif olur ve yön
   iki kez uygulanır: bankInstallmentAmounts'a negatif ilk taksit + pozitif
   toplam gidip 2. ve 3. taksit BORCA dönüyordu (−495 / +990 / +990) — kartın
   kullanılabilir limiti bu yüzden 2.970 TL şişiyordu.

   Kural (bkz. StatementInstallment): total her zaman POZİTİF büyüklüktür, yön
   satırın amount'ındadır.

   İade artık taksitlere BÖLÜNMEZ: banka iadenin tamamını kullanılabilir limite
   tek seferde geri yükler, taksitlere bölmek kart borcunu değiştirmez — yalnız
   aynı iadeyi üç kayda dağıtırdı. Önerilen (ve tek oluşturan) seçenek, toplamı
   tek kayıt olarak giren "Tek iade olarak gir". */
describe('dönem içi taksitli iade: tek kayıt olarak girilir', () => {
  const back = (index: number) => line({
    description: 'IYZICO *AMAZON.COM.T', amount: -495, date: '2026-10-24',
    installment: { index, count: 3, total: 1485 },
  })

  it('önerilen seçenek toplamı tek iade olarak girer; taksitli iade seçeneği yok', () => {
    const p = plan([back(1), back(2), back(3)], [])
    const r = p.rows[0]
    expect(r.options.some(o => o.key === 'refund-group')).toBe(false)
    expect(r.options.some(o => o.key === 'refund-whole-slot')).toBe(false)
    expect(r.recommended).not.toBeNull()
    const i = r.recommended!
    expect(r.options[i].key).toBe('refund-whole')
    expect(r.options[i].label).toContain('toplam 1.485,00 ₺')
    const c = commit(p, [], { [r.key]: i }, { [r.key]: { categoryId: 'c-ev' } })
    expect(c.problems).toEqual([])
    expect(created(c.ops).map(t => [t.amount, t.isInstallment])).toEqual([[-1485, false]])
  })

  it('"Satırları ayrı ayrı gir" seçilirse her satır kendi tutarıyla iade kalır', () => {
    const p = plan([back(1), back(2), back(3)], [])
    const r = p.rows[0]
    const i = r.options.findIndex(o => o.key === 'separate')
    const c = commit(p, [], { [r.key]: i }, { [r.key]: { categoryId: 'c-ev' } })
    expect(c.problems).toEqual([])
    expect(created(c.ops).map(t => t.amount)).toEqual([-495, -495, -495])
  })
})

/* Eski alımın sonraki taksitleri (kullanıcı bildirdi, 13 Ara 2026)

   Bankalar taksit satırının tarihini iki türlü basar: kimi her taksitte ALIMIN
   gününü yazar (Garanti altın örneği: "11 Eylül 2026 … 2.Taksit", kesim
   30 Ekim), kimi o taksidin kendi gününü. Sistemdeki kayıt her zaman taksidin
   kendi ayındadır. Yalnız satır tarihine bakılınca 2., 3. taksitler bir-iki ay
   uzak düşüyor, eşleşmiyor ve ekstre "önceki taksitler sistemde yok" deyip
   ALIMI BAŞTAN GİRMEYİ öneriyordu — aynı alım ikinci kez kaydediliyordu. */
describe('eski alımın sonraki taksitleri', () => {
  const group = (merchant = 'OZDILEKTEYIM MAGAZA', gid = 'g1', first = '2026-09-11') => [
    tx({ id: `${gid}-1`, amount: 366.65, date: first, description: 'Özdilek', merchant,
      isInstallment: true, installIndex: 1, installTotal: 3, installGroupId: gid }),
    tx({ id: `${gid}-2`, amount: 366.63, date: addMonthsIso(first, 1), description: 'Özdilek', merchant,
      isInstallment: true, installIndex: 2, installTotal: 3, installGroupId: gid }),
    tx({ id: `${gid}-3`, amount: 366.63, date: addMonthsIso(first, 2), description: 'Özdilek', merchant,
      isInstallment: true, installIndex: 3, installTotal: 3, installGroupId: gid }),
  ]
  const instLine = (index: number, date: string, desc = 'ÖZDİLEKTEYİM MAĞAZA') =>
    line({ description: desc, amount: 366.63, date, installment: { index, count: 3, total: 1099.91 } })

  it('banka ALIM tarihini basıyorsa 2. taksit sistemdeki kayıtla eşleşir', () => {
    const p = plan([instLine(2, '2026-09-11')], group())
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].kind).toBe('installment')
    expect(p.rows[0].match?.txIds).toEqual(['g1-2'])
  })

  it('3. taksit de eşleşir (iki ay uzak)', () => {
    const p = plan([instLine(3, '2026-09-11')], group())
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].match?.txIds).toEqual(['g1-3'])
  })

  it('banka TAKSİDİN kendi tarihini basıyorsa yine eşleşir', () => {
    const p = plan([instLine(2, '2026-10-11')], group())
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].match?.txIds).toEqual(['g1-2'])
  })

  it('başka işyerinin aynı sıradaki taksidine bağlanmaz', () => {
    // Tarih penceresi iki okumayı birden kabul ediyor; işyeri kontrolü olmasa
    // bir ay ötedeki başka alımın 2. taksidi yanlışlıkla eşleşirdi.
    const p = plan([instLine(2, '2026-09-11')], group('IKEA MAGAZA', 'g2'))
    expect(p.rows[0].status).toBe('review')
    expect(p.rows[0].kind).toBe('installment-missing')
  })

  it('grup gerçekten yoksa hâlâ "önceki taksitler sistemde yok" der', () => {
    const p = plan([instLine(2, '2026-09-11')], [])
    expect(p.rows[0].status).toBe('review')
    expect(p.rows[0].kind).toBe('installment-missing')
    expect(p.rows[0].options.map(o => o.key)).toContain('create-all')
  })

  it('sistemdeki taksit farklı tutardaysa alımı baştan girmeyi önermez', () => {
    // İşyeri öğrenilmişse farklı tutar "iadesi düşülmüş net tutar" sayılır
    // (eski davranış); önemli olan ALIMI BAŞTAN GİRMEYİ önermemesi.
    const g = group()
    g[1] = tx({ ...g[1], amount: 300 })
    const p = plan([instLine(2, '2026-09-11')], g)
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].match?.txIds).toEqual(['g1-2'])
    expect(p.rows[0].options.map(o => o.key)).not.toContain('create-all')
  })

  it('işyeri bilinmeyen kayıtta farklı tutar sorulur, alım baştan girilmez', () => {
    const g = group().map(t => tx({ ...t, merchant: undefined }))
    g[1] = tx({ ...g[1], amount: 300 })
    const p = plan([instLine(2, '2026-09-11')], g)
    expect(p.rows[0].kind).toBe('amount-diff')
    expect(p.rows[0].match?.txIds).toEqual(['g1-2'])
  })
})

describe('dönem içi listeden tek çekim girilmiş taksit', () => {
  /* Odeabank "Dönem İçi İşlemler" listesinde banka taksit bilgisi yazmaz; o ayın
     taksiti tek çekim gibi girilir. Bir sonraki ekstre aynı alımı "1/2. taksit"
     diye getirdiğinde grup kurulurken o kayıt silinmezse alım iki kez sayılır. */
  const VET = 'VET HAST UNIVERSAL FATIISTANBUL'
  const vetLine = (index: number) => line({
    description: VET, amount: 1382.5, date: '2026-10-07',
    installment: { index, count: 2, total: 2765 },
  })
  const lump = tx({ id: 'lump-1', amount: 1382.5, date: '2026-11-07', description: 'Vet Hast Universal', merchant: VET })

  it('grubun taksidi tek çekim duruyorsa uyarır ve silmeyi önerir', () => {
    const p = plan([vetLine(1)], [lump])
    expect(p.rows[0].kind).toBe('installment-lump-dup')
    expect(p.rows[0].status).toBe('review')
    expect(p.rows[0].match?.txIds).toEqual(['lump-1'])
    expect(p.rows[0].options[p.rows[0].recommended!].key).toBe('create-dedupe')
  })

  it('önerilen seçim tek çekimi siler ve iki taksiti yazar', () => {
    const p = plan([vetLine(1)], [lump])
    const ops = commit(p, [lump], { [p.rows[0].key]: 0 }, { [p.rows[0].key]: { categoryId: 'c-ev' } }).ops
    const made = created(ops)
    expect(made.map(t => [t.date, t.amount, t.installIndex])).toEqual([
      ['2026-10-07', 1382.5, 1], ['2026-11-07', 1382.5, 2],
    ])
    expect(made.every(t => t.isInstallment)).toBe(true)
    expect(tombstoned(ops)).toEqual(['lump-1'])
  })

  it('"yine de gir" seçilirse tek çekim kaydı durur', () => {
    const p = plan([vetLine(1)], [lump])
    const ops = commit(p, [lump], { [p.rows[0].key]: 1 }, { [p.rows[0].key]: { categoryId: 'c-ev' } }).ops
    expect(created(ops)).toHaveLength(2)
    expect(tombstoned(ops)).toEqual([])
  })

  it('başka işyerinin aynı tutardaki kaydına dokunmaz', () => {
    const other = tx({ ...lump, id: 'other-1', merchant: 'ETHEM EFENDI MIGROS' })
    const p = plan([vetLine(1)], [other])
    expect(p.rows[0].kind).toBe('installment-new')
  })

  it('tek çekim yoksa eski davranış sürer', () => {
    expect(plan([vetLine(1)], []).rows[0].kind).toBe('installment-new')
  })

  it('sonraki taksit ekstreye girerken de uyarır (2/2)', () => {
    // 2. taksit ekstrede; grup sistemde yok ama 1. taksit tek çekim duruyor
    const first = tx({ id: 'lump-0', amount: 1382.5, date: '2026-10-07', description: 'Vet', merchant: VET })
    const p = plan([vetLine(2)], [first])
    expect(p.rows[0].kind).toBe('installment-lump-dup')
    expect(p.rows[0].match?.txIds).toEqual(['lump-0'])
  })
})

describe('bankanın kırptığı işyeri adı (kesik marka)', () => {
  /* Kullanıcı bildirdi (15 Ara 2026): aynı gün, aynı tutar, aynı kart olduğu
     hâlde "YEMEKSEPETIPAY/YEMEKSEPISTANBUL" satırı sistemdeki Yemeksepeti
     kaydına eşleşmiyordu. Banka alanı kırpıyor, şehir ada bitişik geliyor:
     şehir atılınca marka "yemeksep" kalıyor ve "yemeksepeti" ile eşit
     sayılmıyordu. Artık biri ötekinin başlangıcıysa aynı marka sayılıyor. */
  const sepet = (merchant: string) =>
    tx({ id: 'ys', amount: 1702.3, date: '2026-12-12', description: 'Yemeksepeti', merchant })
  const sepetLine = line({ description: 'YEMEKSEPETIPAY/YEMEKSEPISTANBUL', amount: 1702.3, date: '2026-12-12' })

  it('kesik banka adı sistemdeki tam adlı kayda eşleşir', () => {
    const p = plan([sepetLine], [sepet('Yemeksepeti')])
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].match?.txIds).toEqual(['ys'])
  })

  it('başka biçimde kırpılmış banka adı da eşleşir', () => {
    const p = plan([sepetLine], [sepet('YEMEKSEPETIPAY /Yemeks')])
    expect(p.rows[0].status).toBe('exists')
    expect(p.rows[0].match?.txIds).toEqual(['ys'])
  })

  it('aynı aracıdan geçen başka işyerine bağlanmaz', () => {
    // Aynı gün, aynı tutar, aynı ödeme aracısı — ama başka restoran
    const p = plan([sepetLine], [sepet('YEMEKSEPETIPAY/DILAY OCAKBASI')])
    expect(p.rows[0].status).not.toBe('exists')
  })
})
