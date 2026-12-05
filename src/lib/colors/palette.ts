/* ── Hesap paleti: banka logosundan renk paleti ─────────────────────────────
   Kullanıcı talebi (Ara 2026): hesap detayındaki widget'lar (Nereye gitti?,
   En yüksek harcamalar, Aylık harcama, Taksitler) hesabın banka logosunun
   renkleriyle boyanır. Logodan yeterli renk çıkmazsa ana renklere uyumlu
   yardımcı renkler üretilir.

   Bu dosya SAF fonksiyonlardır (DOM yok, test edilebilir). Görseli okuyup
   piksel dizisi veren ve sonucu önbelleğe yazan katman: useAccountPalette.

   Okunabilirlik: her renk açık ve koyu temada zeminle yarışmasın diye
   doygunluk ve açıklıkta sınırlanır (çok koyu lacivert, neredeyse beyaz sarı
   gibi uçlar ortaya çekilir). */

export interface Hsl { h: number; s: number; l: number }

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const v = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1]
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
}

export function rgbToHsl(r: number, g: number, b: number): Hsl {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return { h: h * 60, s, l }
}

export function hslToHex({ h, s, l }: Hsl): string {
  h = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
}

export function hexToHsl(hex: string): Hsl | null {
  const rgb = hexToRgb(hex)
  return rgb ? rgbToHsl(...rgb) : null
}

const hueDist = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }

/** İki renk ayırt edilebilir mi: ton farkı ya da (aynı tonda) açıklık farkı. */
function distinct(a: Hsl, b: Hsl): boolean {
  if (a.s < 0.15 || b.s < 0.15) return Math.abs(a.l - b.l) > 0.18 || Math.abs(a.s - b.s) > 0.3
  return hueDist(a.h, b.h) >= 28 || Math.abs(a.l - b.l) >= 0.2
}

/** Widget'ta okunur aralığa çek: açık ve koyu temada da görünsün. */
export function normalizeForUi(c: Hsl): Hsl {
  return {
    h: c.h,
    s: c.s < 0.15 ? c.s : Math.min(0.85, Math.max(0.45, c.s)),
    l: Math.min(0.62, Math.max(0.42, c.l)),
  }
}

/**
 * Logonun piksellerinden baskın renkler (en fazla `max`, baskınlık sırasıyla).
 * Saydam, beyaza/siyaha yakın ve grimsi pikseller (zemin, kenar yumuşatma)
 * sayılmaz. Pikseller ton (24 dilim) × açıklık (3 dilim) kovalarında toplanır;
 * her kovanın ortalaması bir aday renktir.
 */
export function extractDominant(pixels: ArrayLike<number>, max = 4): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3]
    if (a < 128) continue
    const { h, s, l } = rgbToHsl(r, g, b)
    if (l > 0.93 || l < 0.08 || s < 0.2) continue
    const key = Math.floor(h / 15) * 3 + Math.min(2, Math.floor(l * 3))
    const k = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    k.n++; k.r += r; k.g += g; k.b += b
    buckets.set(key, k)
  }
  const total = [...buckets.values()].reduce((s, k) => s + k.n, 0)
  if (total === 0) return []
  const ranked = [...buckets.values()]
    .filter(k => k.n / total >= 0.03)          // tek tük kenar pikselleri değil
    .sort((a, b) => b.n - a.n)
    .map(k => rgbToHsl(k.r / k.n, k.g / k.n, k.b / k.n))
  const out: Hsl[] = []
  for (const c of ranked) {
    if (out.every(o => distinct(o, c))) out.push(c)
    if (out.length >= max) break
  }
  return out.map(hslToHex)
}

/**
 * Tohum renklerden (logodan çıkanlar, yoksa banka/hesap rengi) `count` renkli
 * palet. İlk renk her zaman ana renktir. Tohumlar yetmezse ana rengin tonu
 * döndürülerek (komşu tonlar, sonra daha uzak tonlar) ve açıklığı oynatılarak
 * uyumlu yardımcı renkler üretilir; birbirine çok benzeyenler atlanır.
 */
export function buildPalette(seeds: readonly string[], count = 6): string[] {
  const base = seeds.map(hexToHsl).filter((x): x is Hsl => x !== null).map(normalizeForUi)
  const out: Hsl[] = []
  for (const c of base) {
    if (out.every(o => distinct(o, c))) out.push(c)
    if (out.length >= count) break
  }
  // Tamamen gri bir logo (ya da hiç tohum yok): nötr mavi-gri ana renk
  if (out.length === 0) out.push({ h: 220, s: 0.45, l: 0.52 })
  const primary = out.find(c => c.s >= 0.15) ?? { h: out[0].h, s: 0.45, l: out[0].l }
  const steps: [number, number][] = [
    [35, 0.08], [-35, -0.06], [70, -0.02], [-70, 0.1], [150, 0.04], [-150, -0.08],
    [0, 0.16], [0, -0.14], [105, 0.12], [-105, 0], [180, 0], [20, -0.16],
  ]
  for (const [dh, dl] of steps) {
    if (out.length >= count) break
    const c = normalizeForUi({ h: primary.h + dh, s: primary.s, l: primary.l + dl })
    if (out.every(o => distinct(o, c))) out.push(c)
  }
  // Son çare (aşırı dar tohumlar): ayrımı gevşeterek tamamla
  for (let i = 1; out.length < count; i++) {
    out.push(normalizeForUi({ h: primary.h + i * 47, s: primary.s, l: 0.42 + ((i * 0.07) % 0.2) }))
  }
  return out.slice(0, count).map(hslToHex)
}
