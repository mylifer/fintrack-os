import { describe, it, expect, vi, afterEach } from 'vitest'
import { subscribeDayChange } from './useToday'
import { today } from '@/lib/utils/date'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useToday — gün değişimi aboneliği', () => {
  it('dakikalık kontrol ve sekme öne gelince haber verir; gece yarısından sonra today() yeni günü döner', () => {
    const listeners = new Map<string, () => void>()
    const target = {
      addEventListener: (e: string, f: () => void) => listeners.set(e, f),
      removeEventListener: (e: string) => listeners.delete(e),
    }
    vi.stubGlobal('document', target)
    vi.stubGlobal('window', target)
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 30, 23, 59, 30))   // 30 Kas 23:59:30
    expect(today()).toBe('2026-11-30')

    const onChange = vi.fn()
    const unsubscribe = subscribeDayChange(onChange)
    vi.advanceTimersByTime(60_000)                          // 1 Ara 00:00:30
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(today()).toBe('2026-12-01')

    listeners.get('visibilitychange')!()
    expect(onChange).toHaveBeenCalledTimes(2)

    unsubscribe()
    vi.advanceTimersByTime(120_000)
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(listeners.size).toBe(0)
  })
})
