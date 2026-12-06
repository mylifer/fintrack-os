import { describe, it, expect } from 'vitest'
import { formatAxisCompact } from './currency'

describe('formatAxisCompact', () => {
  it('10 binin altında bir ondalık gösterir (1.500 → ₺1,5B)', () => {
    expect(formatAxisCompact(1500)).toBe('₺1,5B')
    expect(formatAxisCompact(2000)).toBe('₺2B')
    expect(formatAxisCompact(750)).toBe('₺750')
  })
  it('10 bin ve üstünde ondalıksız, milyonda Mn', () => {
    expect(formatAxisCompact(12_500)).toBe('₺13B')
    expect(formatAxisCompact(2_500_000)).toBe('₺2,5Mn')
    expect(formatAxisCompact(-1500)).toBe('-₺1,5B')
  })
})
