'use client'

import type { Brand } from '@/lib/subscriptions/brands'

/* Presentational brand logo.
   - If the brand carries embedded SVG path data → render the exact logo inside
     a rounded container tinted with the brand color (~12% opacity).
   - Known brand without a path → white monogram on the brand color.
   - Otherwise → a neutral monogram (first letter of the name).
   Black/near-black logos (Apple, Notion, GitHub…) are drawn in the text color:
   in the dark theme a black glyph on a dark tile was invisible.
   Fully self-contained; no network. */

interface BrandLogoProps {
  brand: Brand | null
  name: string
  size?: number
}

export function BrandLogo({ brand, name, size = 40 }: BrandLogoProps) {
  const box = { width: size, height: size }

  if (brand?.path) {
    const icon = Math.round(size * 0.56)
    const ink = isNearBlack(brand.color)
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-xl ${ink ? 'bg-foreground/[0.08] text-foreground' : ''}`}
        style={ink ? box : { ...box, backgroundColor: hexToRgba(brand.color, 0.12) }}
        aria-hidden
      >
        <svg viewBox="0 0 24 24" width={icon} height={icon} role="img" aria-label={brand.name}>
          <path d={brand.path} fill={ink ? 'currentColor' : brand.color} />
        </svg>
      </span>
    )
  }

  const letter = (name.trim()[0] ?? '?').toLocaleUpperCase('tr-TR')
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl font-semibold ${brand ? 'text-white' : 'bg-muted text-muted-foreground'}`}
      style={{ ...box, fontSize: Math.round(size * 0.42), backgroundColor: brand?.color }}
      aria-hidden
    >
      {letter}
    </span>
  )
}

/** Koyu temada görünmeyecek kadar siyah marka rengi mi (#000000, #181717…) */
function isNearBlack(hex: string): boolean {
  const int = parseInt(hex.replace('#', ''), 16)
  return Math.max((int >> 16) & 255, (int >> 8) & 255, int & 255) < 0x30
}

/** '#RRGGBB' + alpha → rgba() string. Falls back to a neutral tint on bad input. */
function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return `rgba(120,120,120,${alpha})`
  const int = parseInt(m[1], 16)
  const r = (int >> 16) & 255
  const g = (int >> 8) & 255
  const b = int & 255
  return `rgba(${r},${g},${b},${alpha})`
}
