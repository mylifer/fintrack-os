import { describe, expect, it } from 'vitest'
import { analyzeLogoEdge } from './logoEdge'

function img(w: number, h: number, px: (x: number, y: number) => [number, number, number, number]) {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(px(x, y), (y * w + x) * 4)
  return d
}

describe('analyzeLogoEdge', () => {
  it('köşeleri saydam yuvarlak kare → saydam', () => {
    const r = 6
    const d = img(32, 32, (x, y) => {
      const cx = Math.max(r - x, 0, x - (31 - r)), cy = Math.max(r - y, 0, y - (31 - r))
      return cx * cx + cy * cy > r * r ? [0, 0, 0, 0] : [240, 120, 50, 255]
    })
    // kenarda 1 px saydam boşluk bırakan logolar da saydam sayılır
    const padded = img(32, 32, (x, y) => (x === 0 || y === 0 || x === 31 || y === 31 ? [0, 0, 0, 0] : [240, 120, 50, 255]))
    expect(analyzeLogoEdge(padded, 32, 32)).toEqual({ kind: 'transparent' })
    expect(analyzeLogoEdge(d, 32, 32)).toEqual({ kind: 'transparent' })
  })

  it('tek renk opak kenar → o renk', () => {
    const d = img(16, 16, (x, y) => (x > 4 && x < 11 && y > 4 && y < 11 ? [255, 255, 255, 255] : [20, 40, 200, 255]))
    expect(analyzeLogoEdge(d, 16, 16)).toEqual({ kind: 'solid', color: 'rgb(20, 40, 200)' })
  })

  it('karışık kenar → null', () => {
    const d = img(16, 16, x => (x < 8 ? [255, 0, 0, 255] : [0, 0, 255, 255]))
    expect(analyzeLogoEdge(d, 16, 16)).toBeNull()
  })
})
