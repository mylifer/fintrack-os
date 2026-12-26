import { describe, expect, it } from 'vitest'
import type { QuickEntry } from '@/lib/quick-entry'
import type { Suggestion, Tab } from './form-model'
import { buildQuickFill, findQuickSuggestion, mergeQuickFill, quickHint, type QuickFill } from './quick-fill'

const base: QuickFill = {
  tab: 'expense', amountStr: '', sign: 1, date: '2026-12-26', accountId: 'nakit', toAccountId: undefined, description: '',
  categoryId: '', familyMemberId: undefined, recipientId: undefined, tags: [], installments: 1,
}
const entry = (p: Partial<QuickEntry>): QuickEntry => ({
  type: null, refund: false, amount: null, currency: null, date: null, accountId: null, toAccountId: null, installments: null,
  description: '', ambiguous: null, ...p,
})

describe('cümleden forma', () => {
  it('cümlede olmayan alan formdaki gibi kalır', () => {
    const f = buildQuickFill(entry({ amount: 250.5, description: 'Migros' }), base, 'expense', { categoryId: 'market' }, false)
    expect(f).toEqual({ ...base, amountStr: '250,5', description: 'Migros', categoryId: 'market' })
  })
  it('elle seçilen alan sonraki tuşta ezilmez, cümlenin yazdığı güncellenir', () => {
    const first = { ...base, amountStr: '25', description: 'Migros', accountId: 'nakit' }
    const cur = { ...first, accountId: 'kart' } // kullanıcı hesabı değiştirdi
    expect(mergeQuickFill(cur, first, { ...first, amountStr: '250', accountId: 'bonus' }))
      .toMatchObject({ amountStr: '250', accountId: 'kart' })
  })
  it('para birimi uyuşmuyorsa tutar yazılmaz, söylenir', () => {
    const e = entry({ amount: 20, currency: 'USD', description: 'Netflix' })
    const h = quickHint(e, 'TRY')
    expect(h.clash).toBe(true)
    expect(h.text).toContain('$')
    expect(buildQuickFill(e, base, 'expense', {}, h.clash).amountStr).toBe('')
    expect(quickHint(e, 'USD')).toEqual({ clash: false, text: null })
  })
  it('iki hesaba uyan ad söylenir', () => {
    expect(quickHint(entry({ ambiguous: 'Garanti' }), 'TRY').text).toContain('Garanti')
  })
  it('iade eksi yazılır, taksit yalnız giderde', () => {
    expect(buildQuickFill(entry({ refund: true, amount: 90 }), base, 'expense', {}, false)).toMatchObject({ sign: -1, amountStr: '90' })
    expect(buildQuickFill(entry({ installments: 6 }), base, 'expense', {}, false).installments).toBe(6)
    expect(buildQuickFill(entry({ installments: 6 }), base, 'income', {}, false).installments).toBe(1)
  })
  it('hedef hesap kaynakla aynı olamaz', () => {
    expect(buildQuickFill(entry({ type: 'transfer', toAccountId: 'nakit' }), base, 'transfer', {}, false))
      .toMatchObject({ accountId: '', toAccountId: 'nakit' })
    expect(buildQuickFill(entry({ type: 'transfer', accountId: 'bonus', toAccountId: 'nakit' }), base, 'transfer', {}, false))
      .toMatchObject({ accountId: 'bonus', toAccountId: 'nakit' })
  })
  it('geçmişten tanır: yazım farkı ve gelir', () => {
    const s = (description: string): Suggestion => ({ description, categoryId: 'c' })
    const byKey: Record<Tab, Map<string, Suggestion>> = {
      expense: new Map([['sok market', s('ŞOK Market')]]), income: new Map([['kira iadesi', s('Kira iadesi')]]), transfer: new Map(),
    }
    expect(findQuickSuggestion(entry({ description: 'Şok market' }), 'expense', byKey)).toMatchObject({ tab: 'expense', suggestion: { description: 'ŞOK Market' } })
    expect(findQuickSuggestion(entry({ description: 'kira iadesi' }), 'expense', byKey).tab).toBe('income')
    expect(findQuickSuggestion(entry({ description: 'Yeni yer' }), 'expense', byKey)).toEqual({ tab: 'expense', suggestion: undefined })
  })
})
