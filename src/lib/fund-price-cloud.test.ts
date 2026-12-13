import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  session: true as boolean,
  rows: [] as { code: string; data: unknown }[],
  calls: [] as { fn: string; args?: unknown }[],
  inCodes: [] as string[],
}))

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: state.session ? { user: { id: 'u' } } : null } }) },
    from: () => ({
      select: () => ({
        in: async (_c: string, codes: string[]) => { state.inCodes = codes; return { data: state.rows, error: null } },
      }),
    }),
    rpc: async (fn: string, args?: unknown) => { state.calls.push({ fn, args }); return { data: null, error: null } },
  },
}))

import { parseFundPrice, readCloudFundPrices, writeCloudFundPrices } from './fund-price-cloud'

beforeEach(() => { state.session = true; state.rows = []; state.calls = []; state.inCodes = [] })

describe('buluttaki son fon fiyatı', () => {
  it('bozuk kayıt kabul edilmez, fazlası atılır', () => {
    expect(parseFundPrice('ZBJ', null)).toBeNull()
    expect(parseFundPrice('ZBJ', { price: 0, date: '2026-12-11' })).toBeNull()
    expect(parseFundPrice('ZBJ', { price: 5, date: 'dün' })).toBeNull()
    expect(parseFundPrice('ZBJ', { price: 5.5, date: '2026-12-11', name: 'Fon', extra: 1, source: 'trade' }))
      .toEqual({ code: 'ZBJ', name: 'Fon', price: 5.5, date: '2026-12-11' })
  })

  it('okur; geçersiz kodları sormaz', async () => {
    state.rows = [{ code: 'ZBJ', data: { price: 5.6, date: '2026-12-11', name: 'Z' } }, { code: 'X', data: {} }]
    const out = await readCloudFundPrices(['ZBJ', 'zbj kötü', 'BIST:THYAO'])
    expect(state.inCodes).toEqual(['ZBJ', 'BIST:THYAO'])
    expect(out).toEqual({ ZBJ: { code: 'ZBJ', name: 'Z', price: 5.6, date: '2026-12-11' } })
  })

  it('oturum yoksa ne okur ne yazar', async () => {
    state.session = false
    state.rows = [{ code: 'ZBJ', data: { price: 5.6, date: '2026-12-11' } }]
    expect(await readCloudFundPrices(['ZBJ'])).toEqual({})
    await writeCloudFundPrices({ ZBJ: { code: 'ZBJ', name: 'Z', price: 5.6, date: '2026-12-11' } })
    expect(state.calls).toEqual([])
  })

  it('yalnız geçerli, gerçek fiyatları yazar', async () => {
    await writeCloudFundPrices({
      ZBJ: { code: 'ZBJ', name: 'Z', price: 5.6, date: '2026-12-11' },
      AFA: { code: 'AFA', name: 'A', price: 0, date: '2026-12-11' },
    })
    expect(state.calls).toEqual([{ fn: 'put_fund_prices', args: { p_rows: { ZBJ: { code: 'ZBJ', name: 'Z', price: 5.6, date: '2026-12-11' } } } }])
  })
})
