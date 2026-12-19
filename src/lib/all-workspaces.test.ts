import { describe, it, expect } from 'vitest'
import { mergeCrossWorkspaceTransfers, mergeCategoriesByName, remapCategoryIds } from '@/lib/all-workspaces'
import { calcPeriodFlow, computeTransactionEffect } from '@/lib/utils/calculations'
import type { Category, Transaction } from '@/types'

const tx = (p: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-10', accountId: 'a',
  description: '', isInstallment: false, createdAt: '2026-12-10', updatedAt: '2026-12-10', ...p,
} as Transaction)

const cat = (p: Partial<Category>): Category => ({
  id: 'c', name: 'Market', icon: '🛒', color: '#000', scope: 'expense', isSystem: false, sortOrder: 0, ...p,
} as Category)

describe('mergeCrossWorkspaceTransfers', () => {
  const out = tx({ id: 'o', type: 'expense', amount: 15000, accountId: 'kisiselBanka', workspaceId: 'K', workspaceTransferId: 'L', peerWorkspaceId: 'E', categoryId: 'xfer' })
  const inc = tx({ id: 'i', type: 'income', amount: 15000, accountId: 'evBanka', workspaceId: 'E', workspaceTransferId: 'L', peerWorkspaceId: 'K', categoryId: 'xfer2' })
  const market = tx({ id: 'm', type: 'expense', amount: 500, accountId: 'evBanka', workspaceId: 'E', categoryId: 'market' })
  const salary = tx({ id: 's', type: 'income', amount: 40000, accountId: 'kisiselBanka', workspaceId: 'K' })

  it('çifti tek transfere çevirir, gelir ve gidere saymaz', () => {
    const merged = mergeCrossWorkspaceTransfers([out, inc, market, salary])
    expect(merged.map(t => t.id)).toEqual(['o', 'm', 's'])
    const t = merged[0]
    expect(t).toMatchObject({ type: 'transfer', accountId: 'kisiselBanka', toAccountId: 'evBanka', amount: 15000 })
    expect(t.categoryId).toBeUndefined()
    expect(t.workspaceTransferId).toBeUndefined()

    const flow = calcPeriodFlow(merged, '2026-12-01', '2026-12-31')
    expect(flow).toMatchObject({ income: 40000, expense: 500 })
  })

  it('hesap bakiyeleri birleştirmeden önceki gibi kalır', () => {
    const before = [out, inc, market, salary]
    const after = mergeCrossWorkspaceTransfers(before)
    for (const id of ['kisiselBanka', 'evBanka']) {
      const acc = { id, currency: 'TRY' as const }
      expect(computeTransactionEffect(acc, after)).toBe(computeTransactionEffect(acc, before))
    }
  })

  it('tek bacaklı (karşı alanı görünmeyen) küme olduğu gibi kalır', () => {
    expect(mergeCrossWorkspaceTransfers([out, market])).toEqual([out, market])
  })

  it('hedef alandaki borç ödemesi bacağı korunur', () => {
    const pay = tx({ id: 'p', type: 'transfer', amount: 15000, accountId: 'evBanka', debtId: 'd', workspaceId: 'E', workspaceTransferId: 'L' })
    const merged = mergeCrossWorkspaceTransfers([out, inc, pay])
    expect(merged.map(t => t.id)).toEqual(['o', 'p'])
    expect(merged[1]).toBe(pay)
  })
})

describe('mergeCategoriesByName', () => {
  const order = ['K', 'E']

  it('aynı türde aynı adlı kategoriler birleşir, öndeki alanınki kalır', () => {
    const a = cat({ id: 'mK', workspaceId: 'K' })
    const b = cat({ id: 'mE', workspaceId: 'E', name: 'market ' })
    const rent = cat({ id: 'kira', workspaceId: 'E', name: 'Kira' })
    const { categories, alias } = mergeCategoriesByName([b, rent, a], order, 'K')
    expect(categories.map(c => c.id)).toEqual(['kira', 'mK'])
    expect(alias.get('mE')).toBe('mK')
    expect(alias.has('kira')).toBe(false)
  })

  it('türü ya da üst kategorisi farklıysa birleşmez', () => {
    const exp = cat({ id: 'e1', name: 'Diğer', workspaceId: 'K' })
    const inc = cat({ id: 'i1', name: 'Diğer', scope: 'income', workspaceId: 'E' })
    const p1 = cat({ id: 'p1', name: 'Ev', workspaceId: 'K' })
    const p2 = cat({ id: 'p2', name: 'Araç', workspaceId: 'E' })
    const c1 = cat({ id: 'c1', name: 'Bakım', parentId: 'p1', workspaceId: 'K' })
    const c2 = cat({ id: 'c2', name: 'Bakım', parentId: 'p2', workspaceId: 'E' })
    const { alias } = mergeCategoriesByName([exp, inc, p1, p2, c1, c2], order, 'K')
    expect(alias.size).toBe(0)
  })

  it('alt kategoriler birleşen üst kategoriye bağlanır', () => {
    const pK = cat({ id: 'pK', name: 'Ulaşım', workspaceId: 'K' })
    const pE = cat({ id: 'pE', name: 'Ulaşım', workspaceId: 'E' })
    const yakit = cat({ id: 'yE', name: 'Yakıt', parentId: 'pE', workspaceId: 'E' })
    const yakitK = cat({ id: 'yK', name: 'Yakıt', parentId: 'pK', workspaceId: 'K' })
    const otopark = cat({ id: 'oE', name: 'Otopark', parentId: 'pE', workspaceId: 'E' })
    const { categories, alias } = mergeCategoriesByName([pE, yakit, otopark, pK, yakitK], order, 'K')
    expect(alias.get('pE')).toBe('pK')
    expect(alias.get('yE')).toBe('yK')
    expect(categories.find(c => c.id === 'oE')?.parentId).toBe('pK')
  })

  it('workspaceId\'siz (eski) satır varsayılan alana sayılır', () => {
    const legacy = cat({ id: 'old' })
    const e = cat({ id: 'mE', workspaceId: 'E' })
    const { alias } = mergeCategoriesByName([e, legacy], order, 'K')
    expect(alias.get('mE')).toBe('old')
  })
})

describe('remapCategoryIds', () => {
  it('tekli ve çoklu kategori bağlarını yönlendirir', () => {
    const alias = new Map([['mE', 'mK']])
    const a = tx({ id: 'a', categoryId: 'mE' })
    const b = tx({ id: 'b', categoryId: 'kira', categorySplits: [{ categoryId: 'kira', amount: 60 }, { categoryId: 'mE', amount: 40 }] })
    const c = tx({ id: 'c', categoryId: 'kira' })
    const [ra, rb, rc] = remapCategoryIds([a, b, c], alias)
    expect(ra.categoryId).toBe('mK')
    expect(rb.categorySplits?.map(s => s.categoryId)).toEqual(['kira', 'mK'])
    expect(rc).toBe(c)
  })
})
