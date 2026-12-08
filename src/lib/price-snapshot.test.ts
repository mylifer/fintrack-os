import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PriceData } from '@/types'

const state = vi.hoisted(() => ({
  session: true as boolean,
  stored: null as unknown,
  error: null as unknown,
  calls: [] as { fn: string; args?: unknown }[],
}))

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: state.session ? { user: { id: 'u' } } : null } }) },
    rpc: async (fn: string, args?: { p_data: unknown }) => {
      state.calls.push({ fn, args })
      if (state.error) return { data: null, error: state.error }
      if (fn === 'put_price_snapshot' && state.stored == null) state.stored = args?.p_data
      return { data: state.stored, error: null }
    },
  },
}))

import { parseSnapshot, snapshotPayload, readSharedPrices, writeSharedPrices } from './price-snapshot'

const base: PriceData = { usdTry: 42.5, eurTry: 49.1, gbpTry: 56.2, goldGramTry: 6209.12, goldQuarterTry: 10150, updatedAt: 1 }

beforeEach(() => { state.session = true; state.stored = null; state.error = null; state.calls = [] })

describe('ortak fiyat kaydı', () => {
  it('bozuk ya da eksik kayıt kabul edilmez', () => {
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot([1])).toBeNull()
    expect(parseSnapshot({ usdTry: 0, eurTry: 1, gbpTry: 1, goldGramTry: 1 })).toBeNull()
    expect(parseSnapshot({ usdTry: '42', eurTry: 1, gbpTry: 1, goldGramTry: 1 })).toBeNull()
  })

  it('yalnız fiyat alanları gider ve geri okunur', () => {
    const payload = snapshotPayload({ ...base, extra: 'x' } as unknown as PriceData)
    expect(payload).not.toHaveProperty('extra')
    expect(parseSnapshot(payload)).toEqual(base)
  })

  it('bu dakikada kayıt yoksa null; varsa aynısı', async () => {
    expect(await readSharedPrices()).toBeNull()
    state.stored = snapshotPayload(base)
    expect(await readSharedPrices()).toEqual(base)
  })

  it('aynı dakikada önce yazan cihazın fiyatı kazanır', async () => {
    const first = await writeSharedPrices(base)
    expect(first).toEqual(base)
    const second = await writeSharedPrices({ ...base, goldGramTry: 6211 })
    expect(second.goldGramTry).toBe(6209.12)
  })

  it('oturum yoksa ya da sunucu hata verirse canlı fiyat kullanılır', async () => {
    state.session = false
    expect(await readSharedPrices()).toBeNull()
    expect(await writeSharedPrices(base)).toBe(base)
    expect(state.calls).toHaveLength(0)
    state.session = true
    state.error = { code: 'PGRST202' }
    expect(await writeSharedPrices(base)).toBe(base)
  })
})
