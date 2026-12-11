import { describe, it, expect, vi } from 'vitest'
import { ttlMemo } from './ttl-memo'

describe('ttlMemo', () => {
  it('süre içinde aynı anahtar tek kez yüklenir, süre dolunca yeniden', async () => {
    let t = 0
    const memo = ttlMemo<number>(600_000, 10, () => t)
    const load = vi.fn(async () => 42)
    expect(await memo('AFA|12', load)).toBe(42)
    expect(await memo('AFA|12', load)).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)
    t = 600_001
    await memo('AFA|12', load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('eşzamanlı istekler birleşir', async () => {
    const memo = ttlMemo<number>(1000, 10)
    const load = vi.fn(() => new Promise<number>(r => setTimeout(() => r(1), 5)))
    await Promise.all([memo('k', load), memo('k', load), memo('k', load)])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('başarısız sonuç (null ya da hata) saklanmaz', async () => {
    const memo = ttlMemo<number>(1000, 10)
    expect(await memo('a', async () => null)).toBeNull()
    expect(await memo('a', async () => { throw new Error('x') })).toBeNull()
    expect(await memo('a', async () => 7)).toBe(7)
  })
})
