import { describe, it, expect } from 'vitest'
import { detectBackground, contentBox, squareAround } from './icon-image'

/** w×h tuval; `fill` piksel başına RGBA döner. */
function canvas(w: number, h: number, fill: (x: number, y: number) => number[]) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fill(x, y), (y * w + x) * 4)
  return data
}

describe('ikon kırpma', () => {
  it('geniş saydam tuvalin ortasındaki logoyu bulur ve kareye alır', () => {
    // 16:9 tuval, ortada 4×8'lik opak logo (Garanti örneği gibi)
    const d = canvas(32, 18, (x, y) => (x >= 14 && x < 18 && y >= 5 && y < 13 ? [0, 150, 60, 255] : [0, 0, 0, 0]))
    const bg = detectBackground(d, 32, 18)
    expect(bg).toBe('transparent')
    const box = contentBox(d, 32, 18, bg)!
    expect(box).toEqual({ x: 14, y: 5, w: 4, h: 8 })
    const sq = squareAround(box)
    expect(sq.w).toBe(sq.h)
    expect(sq.w).toBeGreaterThanOrEqual(8)
    expect(sq.w).toBeLessThanOrEqual(9)   // logo kareyi neredeyse tam kaplar
    expect(Math.abs(sq.y + sq.h / 2 - 9)).toBeLessThanOrEqual(0.5)   // dikeyde ortada
  })

  it('düz beyaz zemini arka plan sayar', () => {
    const d = canvas(10, 10, (x, y) => (x === 5 && y === 5 ? [200, 0, 0, 255] : [255, 255, 255, 255]))
    const bg = detectBackground(d, 10, 10)
    expect(bg).toEqual([255, 255, 255, 255])
    expect(contentBox(d, 10, 10, bg)).toEqual({ x: 5, y: 5, w: 1, h: 1 })
  })

  it('köşeleri farklı görselde (fotoğraf) kırpmaz', () => {
    const d = canvas(6, 4, x => [x * 40, 0, 0, 255])
    expect(detectBackground(d, 6, 4)).toBeNull()
    expect(contentBox(d, 6, 4, null)).toEqual({ x: 0, y: 0, w: 6, h: 4 })
  })

  it('tamamen boş görselde içerik yok', () => {
    const d = canvas(4, 4, () => [0, 0, 0, 0])
    expect(contentBox(d, 4, 4, 'transparent')).toBeNull()
  })
})
