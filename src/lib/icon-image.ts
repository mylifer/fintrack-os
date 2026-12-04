/* ────────────────────────────────────────────────────────────────────────
   Yüklenen hesap ikonunu hazırlar: boş kenarları kırpar, kareye ortalar,
   küçültür.

   Neden: ikon kutusu kare ve görsel oranı korunarak sığdırılıyor. 3840×2160
   gibi geniş bir tuvalin ortasındaki logo bu yüzden kutunun küçük bir
   kısmında kalıyordu; ayrıca dev bir data: URL her cihaza eşitleniyordu.

   Kenar = arka plan: köşeler saydamsa saydam alan, dört köşe aynı renkteyse
   (ör. beyaz zemin) o renk. Köşeler farklıysa (fotoğraf) kırpılmaz, yalnız
   kareye ortalanır.
──────────────────────────────────────────────────────────────────────── */

export const ICON_SIZE = 256
/** Logonun kare içindeki kenar payı (kenar uzunluğuna oran). */
const PAD_RATIO = 0.04
const ALPHA_MIN = 10
const COLOR_TOLERANCE = 24

export type Rgba = [number, number, number, number]
export interface Box { x: number; y: number; w: number; h: number }

function px(data: ArrayLike<number>, w: number, x: number, y: number): Rgba {
  const i = (y * w + x) * 4
  return [data[i], data[i + 1], data[i + 2], data[i + 3]]
}

const close = (a: Rgba, b: Rgba) =>
  Math.abs(a[0] - b[0]) <= COLOR_TOLERANCE &&
  Math.abs(a[1] - b[1]) <= COLOR_TOLERANCE &&
  Math.abs(a[2] - b[2]) <= COLOR_TOLERANCE

/** Arka plan: 'transparent', düz bir renk ya da null (belirsiz → kırpma yok). */
export function detectBackground(data: ArrayLike<number>, w: number, h: number): 'transparent' | Rgba | null {
  const corners = [px(data, w, 0, 0), px(data, w, w - 1, 0), px(data, w, 0, h - 1), px(data, w, w - 1, h - 1)]
  if (corners.every(c => c[3] <= ALPHA_MIN)) return 'transparent'
  if (corners.every(c => c[3] > 250 && close(c, corners[0]))) return corners[0]
  return null
}

/** Arka plan olmayan piksellerin kapsayan kutusu. İçerik yoksa null. */
export function contentBox(data: ArrayLike<number>, w: number, h: number, bg: 'transparent' | Rgba | null): Box | null {
  if (bg === null) return { x: 0, y: 0, w, h }
  let minX = w, minY = h, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = px(data, w, x, y)
      const isBg = bg === 'transparent' ? p[3] <= ALPHA_MIN : p[3] > 250 && close(p, bg)
      if (isBg) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

/** İçerik kutusunu çevreleyen kare (kenar payıyla). Kare kaynak dışına
 *  taşabilir; taşan kısım arka planla doldurulur. */
export function squareAround(box: Box): Box {
  const inner = Math.max(box.w, box.h)
  const side = Math.round(inner / (1 - 2 * PAD_RATIO))
  return {
    x: Math.round(box.x + box.w / 2 - side / 2),
    y: Math.round(box.y + box.h / 2 - side / 2),
    w: side,
    h: side,
  }
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** Dosyayı ICON_SIZE'lık kare PNG data: URL'ine çevirir. Tarayıcı görseli
 *  çözemezse (ör. bazı SVG'ler) dosya olduğu gibi döner. */
export async function prepareIconFile(file: File): Promise<string> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file)
  } catch {
    return readAsDataUrl(file)
  }
  try {
    // Kırpma analizi küçük bir kopyada yapılır (4K görselde milyonlarca piksel taramamak için).
    const scan = Math.min(1, 512 / Math.max(bmp.width, bmp.height))
    const sw = Math.max(1, Math.round(bmp.width * scan))
    const sh = Math.max(1, Math.round(bmp.height * scan))
    const probe = document.createElement('canvas')
    probe.width = sw
    probe.height = sh
    const pctx = probe.getContext('2d', { willReadFrequently: true })!
    pctx.drawImage(bmp, 0, 0, sw, sh)
    const { data } = pctx.getImageData(0, 0, sw, sh)
    const bg = detectBackground(data, sw, sh)
    const found = contentBox(data, sw, sh, bg) ?? { x: 0, y: 0, w: sw, h: sh }
    // Küçük kopyadaki kutu, kaynak koordinatlarına (yuvarlama payıyla) taşınır.
    const box: Box = {
      x: Math.max(0, Math.floor((found.x - 1) / scan)),
      y: Math.max(0, Math.floor((found.y - 1) / scan)),
      w: 0, h: 0,
    }
    box.w = Math.min(bmp.width, Math.ceil((found.x + found.w + 1) / scan)) - box.x
    box.h = Math.min(bmp.height, Math.ceil((found.y + found.h + 1) / scan)) - box.y
    const sq = squareAround(box)

    const out = document.createElement('canvas')
    out.width = ICON_SIZE
    out.height = ICON_SIZE
    const ctx = out.getContext('2d')!
    if (bg !== null && bg !== 'transparent') {
      ctx.fillStyle = `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`
      ctx.fillRect(0, 0, ICON_SIZE, ICON_SIZE)
    }
    ctx.imageSmoothingQuality = 'high'
    const k = ICON_SIZE / sq.w
    ctx.drawImage(bmp, box.x, box.y, box.w, box.h,
      (box.x - sq.x) * k, (box.y - sq.y) * k, box.w * k, box.h * k)
    return out.toDataURL('image/png')
  } finally {
    bmp.close()
  }
}
