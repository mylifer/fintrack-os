import { describe, it, expect } from 'vitest'
import { buildPalette, extractDominant, hexToHsl, hslToHex, rgbToHsl } from './palette'

/** w×h'lik düz renk blokları → RGBA piksel dizisi */
function pixels(blocks: [number, number, number, number, number][]): Uint8ClampedArray {
  const out: number[] = []
  for (const [r, g, b, a, n] of blocks) for (let i = 0; i < n; i++) out.push(r, g, b, a)
  return new Uint8ClampedArray(out)
}

describe('renk dönüşümleri', () => {
  it('hex ↔ hsl gidiş-dönüş', () => {
    for (const hex of ['#00a19b', '#e2001a', '#0b3c7e', '#7f2653']) {
      expect(hslToHex(hexToHsl(hex)!)).toBe(hex)
    }
    expect(rgbToHsl(255, 255, 255)).toEqual({ h: 0, s: 0, l: 1 })
  })
})

describe('extractDominant', () => {
  it('beyaz zemin, saydam alan ve griyi saymaz; baskın sıraya dizer', () => {
    const px = pixels([
      [255, 255, 255, 255, 900],  // beyaz zemin
      [0, 0, 0, 0, 500],          // saydam
      [128, 128, 128, 255, 300],  // gri kenar
      [0, 161, 155, 255, 600],    // Garanti yeşili
      [226, 0, 26, 255, 200],     // kırmızı vurgu
    ])
    const out = extractDominant(px)
    expect(out).toHaveLength(2)
    expect(hexToHsl(out[0])!.h).toBeCloseTo(hexToHsl('#00a19b')!.h, 0)
    expect(hexToHsl(out[1])!.h).toBeGreaterThan(340)
  })

  it('renksiz logo boş liste verir', () => {
    expect(extractDominant(pixels([[255, 255, 255, 255, 100], [20, 20, 20, 255, 100]]))).toEqual([])
  })

  it('tek tük kenar piksellerini aday saymaz', () => {
    const out = extractDominant(pixels([[0, 161, 155, 255, 990], [255, 200, 0, 255, 10]]))
    expect(out).toHaveLength(1)
  })
})

describe('buildPalette', () => {
  it('ilk renk ana renk; eksikler uyumlu yardımcı renklerle tamamlanır', () => {
    const p = buildPalette(['#00a19b'], 6)
    expect(p).toHaveLength(6)
    expect(new Set(p).size).toBe(6)
    expect(hexToHsl(p[0])!.h).toBeCloseTo(hexToHsl('#00a19b')!.h, 0)
  })

  it('tüm renkler açık ve koyu temada okunur aralıkta', () => {
    for (const seed of ['#0b0b3a', '#fff7b0', '#e2001a', '#00a19b']) {
      for (const c of buildPalette([seed])) {
        const { l } = hexToHsl(c)!
        expect(l).toBeGreaterThanOrEqual(0.41)
        expect(l).toBeLessThanOrEqual(0.63)
      }
    }
  })

  it('tohum yoksa ya da geçersizse yine tam palet', () => {
    expect(buildPalette([], 6)).toHaveLength(6)
    expect(buildPalette(['bozuk'], 4)).toHaveLength(4)
  })

  it('birbirine çok benzeyen tohumlar tek renge iner', () => {
    const p = buildPalette(['#00a19b', '#00a39d', '#e2001a'], 6)
    expect(hexToHsl(p[1])!.h).toBeGreaterThan(340)
  })
})
