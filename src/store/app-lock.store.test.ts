import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FREE_ATTEMPTS, remainingWait, waitAfterFails, waitMessage } from '@/lib/app-lock'
import { pinWait, useAppLockStore } from './app-lock.store'

const store = () => useAppLockStore.getState()
const wrong = async (n: number) => { for (let i = 0; i < n; i++) expect(await store().unlock('0000')).toBe(false) }

describe('PIN — yanlış deneme sınırı', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') })
    await store().setPin('4829')
    store().lock()
  })
  afterEach(() => vi.useRealTimers())

  it('5 yanlıştan sonra bekletir; beklerken doğru PIN de açmaz', async () => {
    await wrong(FREE_ATTEMPTS - 1)
    expect(pinWait()).toBe(0)
    await wrong(1)
    expect(pinWait()).toBe(30_000)
    expect(await store().unlock('4829')).toBe(false)
    expect(store().fails).toBe(FREE_ATTEMPTS)   // bekleme sırasındaki deneme sayılmaz
    vi.setSystemTime(Date.now() + 30_000)
    expect(await store().unlock('4829')).toBe(true)
    expect(store()).toMatchObject({ locked: false, fails: 0, retryAt: null })
  })

  it('beklemeden sonraki her yanlışta süre uzar', async () => {
    await wrong(FREE_ATTEMPTS)
    vi.setSystemTime(Date.now() + 30_000)
    await wrong(1)
    expect(pinWait()).toBe(60_000)
  })

  it('PIN değişince ya da kaldırılınca sayaç sıfırlanır', async () => {
    await wrong(FREE_ATTEMPTS)
    store().clearPin()
    expect(store()).toMatchObject({ fails: 0, retryAt: null })
  })

  it('süre hesabı ve yazısı', () => {
    expect([4, 5, 6, 7, 8, 9, 50].map(waitAfterFails)).toEqual([0, 30_000, 60_000, 120_000, 300_000, 900_000, 900_000])
    expect(remainingWait(null, 0)).toBe(0)
    expect(remainingWait(1_000, 2_000)).toBe(0)
    // Cihaz saati geri alındıysa günlerce kilitli kalınmaz
    expect(remainingWait(86_400_000, 0)).toBe(0)
    expect(waitMessage(29_400)).toBe('Çok fazla yanlış deneme. 30 sn sonra tekrar dene.')
    expect(waitMessage(90_000)).toBe('Çok fazla yanlış deneme. 1 dk 30 sn sonra tekrar dene.')
    expect(waitMessage(300_000)).toBe('Çok fazla yanlış deneme. 5 dk sonra tekrar dene.')
  })
})
