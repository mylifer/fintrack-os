'use client'

import { useId, useState } from 'react'
import { LogoTile } from '@/components/ui/LogoTile'
import { assetLogoDomain, CURRENCY_FLAGS } from '@/lib/assetLogos'
import { faviconUrl, localLogoUrl } from '@/lib/favicon'
import { isTefasAsset, tefasCode } from '@/lib/tefas'
import { isMarketAsset, marketSymbol } from '@/lib/market'
import { usePrivacyStore } from '@/store/privacy.store'
import { assetClass, CLASS_META } from './shared'
import type { InvestmentAsset, TefasFundPrice } from '@/types'

/* ── Varlık logosu ───────────────────────────────────────────────────────────
 * Yatırım satırlarında sınıf noktasının yerine geçen yuvarlak kare.
 * - Fon / hisse / kripto: portföy şirketinin, şirketin ya da coinin logosu
 *   (favicon servisi, bkz. lib/assetLogos.ts). Logo yoksa, yüklenemezse ya da
 *   gizlilik ayarında çevrimiçi logolar kapalıysa sınıf rengiyle boyanmış
 *   kısaltma gösterilir. Kapalıyken hiç istek yapılmaz; uygulamayla gelen
 *   logolar (lib/favicon.ts LOCAL_LOGOS) yine gösterilir.
 * - Döviz: bayrak (yerel emoji).
 * - Altın: uygulamanın kendi çizimi (altın külçe); ağ isteği yok.
 * ------------------------------------------------------------------------- */

/** Bu oturumda yüklenemeyen alan adları — aynı logo tekrar tekrar istenmez. */
const failedDomains = new Set<string>()

function monogram(asset: InvestmentAsset): string {
  if (isTefasAsset(asset)) return tefasCode(asset).slice(0, 2)
  if (isMarketAsset(asset)) {
    const sym = marketSymbol(asset)
    return asset.startsWith('CRYPTO:') ? sym.slice(0, 1) : sym.slice(0, 2)
  }
  return asset.slice(0, 1)
}

export function AssetLogo({
  asset, fundPrices, name, size = 20, className = '',
}: {
  asset:       InvestmentAsset
  /** Fon adı buradan okunur (logo, fonun portföy şirketinden gelir). */
  fundPrices?: Record<string, TefasFundPrice>
  /** Fon adı elde varsa doğrudan da verilebilir. */
  name?:       string | null
  /** Kutu boyu (px). Sık tabloda 20, kartlarda 36–40. */
  size?:       number
  className?:  string
}) {
  const onlineLogos = usePrivacyStore(s => s.onlineLogos)
  const [, setFailTick] = useState(0)
  const cls = assetClass(asset)
  const color = CLASS_META[cls].color
  const radius = Math.round(size * 0.24)
  const box = { width: size, height: size, borderRadius: radius }

  if (cls === 'GOLD') return <GoldTile size={size} className={className} />

  if (cls === 'FX') {
    const flag = CURRENCY_FLAGS[asset] ?? '¤'
    return (
      <span
        className={`inline-flex flex-shrink-0 items-center justify-center select-none ${className}`}
        style={{ ...box, background: color + '1f', fontSize: Math.round(size * 0.62), lineHeight: 1 }}
        aria-hidden
      >
        {flag}
      </span>
    )
  }

  const fundName = name ?? (isTefasAsset(asset)
    ? fundPrices?.[tefasCode(asset)]?.name
    : fundPrices?.[asset]?.name)
  const domain = assetLogoDomain(asset, fundName)
  // Uygulamayla gelen logo (ör. Tera Portföy) dışarıya istek yapmaz: "çevrimiçi
  // logolar" kapalıyken de gösterilir
  const useLogo = !!domain && !failedDomains.has(domain) && (onlineLogos || !!localLogoUrl(domain))
  const letters = monogram(asset)

  const fallback = (
    <span
      className="font-bold leading-none"
      style={{ color, fontSize: Math.round(size * (letters.length > 1 ? 0.4 : 0.5)) }}
    >
      {letters}
    </span>
  )

  if (!useLogo) {
    return (
      <span
        className={`inline-flex flex-shrink-0 items-center justify-center select-none ${className}`}
        style={{ ...box, background: color + '24' }}
        aria-hidden
      >
        {fallback}
      </span>
    )
  }

  return (
    <span className={`inline-flex flex-shrink-0 ${className}`} style={{ width: size, height: size }}>
      <LogoTile
        src={faviconUrl(domain)}
        alt=""
        box="w-full h-full"
        fallback={fallback}
        fallbackBg={color + '24'}
        onError={() => { failedDomains.add(domain); setFailTick(n => n + 1) }}
      />
    </span>
  )
}

/** Altın: sıcak altın zeminde koyu altın külçe. Yerel çizim. */
function GoldTile({ size, className }: { size: number; className: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className={`flex-shrink-0 ${className}`}
      aria-hidden
    >
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F7D774" />
          <stop offset="1" stopColor="#C99A2E" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="9.6" fill={`url(#g${id})`} />
      {/* Külçe: üst yüz açık, ön yüz koyu altın */}
      <path d="M13 15.5h14l3.5 10h-21z" fill="#8A6414" />
      <path d="M14.2 16.6h11.6l2.6 7.6H11.6z" fill="#E9BE4F" />
      <path d="M15.2 17.6h4.2l-1.4 4h-4.2z" fill="#FBE7A1" opacity=".85" />
    </svg>
  )
}
