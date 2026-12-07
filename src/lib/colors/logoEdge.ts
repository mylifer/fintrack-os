/* ── Logo kenarı çözümlemesi — SAF ──────────────────────────────────────────
   Küçük favicon'lar LogoTile'da büyütülmeden bir zeminin ortasına konur. Zemin
   eskiden hep beyazdı; koyu temada logonun etrafında beyaz bir çerçeve gibi
   görünüyordu (kullanıcı, Ara 2026). Bu modül logonun dış kenar piksellerine
   bakar:
   - Kenar çoğunlukla saydamsa logo zaten kendi şeklini (yuvarlak kare, daire)
     taşıyordur → zemin hiç çizilmez.
   - Kenar opak ve tek renkse → zemin o renk olur; logo kutuya kesintisiz yayılır.
   - Kenar karışıksa → null (eski davranış: beyaz zemin). */

export type LogoEdge =
  | { kind: 'transparent' }
  | { kind: 'solid'; color: string }
  | null

/** RGBA piksel dizisinden (w×h) kenar türü. */
export function analyzeLogoEdge(data: Uint8ClampedArray, w: number, h: number): LogoEdge {
  if (w < 4 || h < 4) return null
  const idx: number[] = []
  for (let x = 0; x < w; x++) { idx.push(x, (h - 1) * w + x) }
  for (let y = 1; y < h - 1; y++) { idx.push(y * w, y * w + w - 1) }

  let clear = 0
  const opaque: [number, number, number][] = []
  for (const i of idx) {
    const a = data[i * 4 + 3]
    if (a < 128) clear++
    else opaque.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]])
  }
  if (clear / idx.length >= 0.25) return { kind: 'transparent' }
  if (opaque.length === 0) return null

  // Ortanca renk ve ona yakın piksellerin oranı (tek renk mi?)
  const med = (k: 0 | 1 | 2) => opaque.map(p => p[k]).sort((a, b) => a - b)[opaque.length >> 1]
  const c: [number, number, number] = [med(0), med(1), med(2)]
  const near = opaque.filter(p => Math.abs(p[0] - c[0]) + Math.abs(p[1] - c[1]) + Math.abs(p[2] - c[2]) <= 36).length
  if (near / idx.length < 0.85) return null
  return { kind: 'solid', color: `rgb(${c[0]}, ${c[1]}, ${c[2]})` }
}
