import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectedLatest, needsRefresh, refreshTufe } from './refresh'
import { applyTufeExtra, inflationBetween, tufeLast, tufeLastLabel, TUFE_EXTRA_KEY } from './index'
import { TUFE_LAST, TUFE_MONTHLY_PCT } from './tufe-data'
import { addMonths } from './tcmb'

const d = (s: string) => new Date(`${s}T12:00:00`)

describe('expectedLatest / needsRefresh', () => {
  it('ayın 3ünden önce iki ay, sonra bir ay öncesi beklenir', () => {
    expect(expectedLatest(d('2027-01-02'))).toBe('2026-11')
    expect(expectedLatest(d('2027-01-03'))).toBe('2026-12')
  })
  it('eksik ay yoksa sormaz; varsa 6 saatte bir sorar', () => {
    expect(needsRefresh(d('2026-12-20'), '2026-11', null)).toBe(false)
    const now = d('2027-01-05')
    expect(needsRefresh(now, '2026-11', null)).toBe(true)
    expect(needsRefresh(now, '2026-11', now.getTime() - 60_000)).toBe(false)
    expect(needsRefresh(now, '2026-11', now.getTime() - 7 * 3600_000)).toBe(true)
  })
})

describe('refreshTufe', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); applyTufeExtra([]) })

  const next = addMonths(TUFE_LAST, 1)
  // Gömülü verinin son 3 ayı + yeni ay (TCMB tablosu gibi)
  const tcmb = [
    { month: addMonths(TUFE_LAST, -2), pct: TUFE_MONTHLY_PCT.at(-3)! },
    { month: addMonths(TUFE_LAST, -1), pct: TUFE_MONTHLY_PCT.at(-2)! },
    { month: TUFE_LAST, pct: TUFE_MONTHLY_PCT.at(-1)! },
    { month: next, pct: 0.9 },
  ]
  const later = new Date(Number(next.slice(0, 4)), Number(next.slice(5, 7)), 5, 12)

  it('yeni ayı alır, endekse ekler ve saklar', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ months: tcmb })))
    vi.stubGlobal('fetch', fetchMock)
    expect(await refreshTufe(later)).toBe(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/tufe', { cache: 'no-store' })
    expect(tufeLast()).toBe(next)
    expect(tufeLastLabel()).toMatch(/\d{4}$/)
    expect(inflationBetween(`${TUFE_LAST}-15`, `${next}-15`)).toBeCloseTo(0.9, 6)
    expect(JSON.parse(store.get(TUFE_EXTRA_KEY)!).months).toHaveLength(4)
  })
  it('eksik ay yoksa istek atmaz', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await refreshTufe(d(`${TUFE_LAST}-20`))).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('sunucu hatasında sessizce gömülü veriyle kalır', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 502 })))
    expect(await refreshTufe(later)).toBe(0)
    expect(tufeLast()).toBe(TUFE_LAST)
    expect(store.has(TUFE_EXTRA_KEY)).toBe(false)
  })
})
