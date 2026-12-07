'use client'

import { usePrivacyStore } from '@/store/privacy.store'
import { LogoTile } from '@/components/ui/LogoTile'
import { faviconUrl } from '@/lib/favicon'

/* Banka markaları: alan adı favicon için, renk çevrimdışı rozet için (çevrimiçi
   logolar gizlilik ayarıyla kapalıyken de banka tanınır kalsın). `logo`:
   uygulamayla gelen kare PNG (public/bank-logos): bankanın sembolü varsa
   saydam sembol (Wikimedia Commons), yoksa mobil uygulamasının ikonu (App
   Store; Burgan için dijital markası ON). Yerel dosya olduğu için gizlilik ayarından bağımsız
   gösterilir ve favicon'un yerine geçer. */
const BANKS: { pattern: RegExp; domain: string; color: string; logo?: string }[] = [
  { pattern: /garanti|bbva/i,                        domain: 'garantibbva.com.tr',  color: '#00A19B', logo: '/bank-logos/garanti.png' },
  { pattern: /iş bank|işbank|isbank/i,               domain: 'isbank.com.tr',       color: '#0D4E96' },
  { pattern: /yapı kredi|yapikredi|\bykb\b/i,        domain: 'yapikredi.com.tr',    color: '#0B3C7E', logo: '/bank-logos/yapikredi.png' },
  { pattern: /ziraat/i,                              domain: 'ziraatbank.com.tr',   color: '#C8102E' },
  { pattern: /vakıf|vakif/i,                         domain: 'vakifbank.com.tr',    color: '#E8A200' },
  { pattern: /halkbank|halk bank/i,                  domain: 'halkbank.com.tr',     color: '#005BAA' },
  { pattern: /akbank/i,                              domain: 'akbank.com',          color: '#E2001A', logo: '/bank-logos/akbank.png' },
  { pattern: /finansbank|qnb/i,                      domain: 'finansbank.com.tr',   color: '#7F2653', logo: '/bank-logos/qnb.png' },
  { pattern: /enpara/i,                              domain: 'enpara.com',          color: '#8E2B8C' },
  { pattern: /\bteb\b|türk ekonomi/i,                domain: 'teb.com.tr',          color: '#00874A' },
  { pattern: /denizbank/i,                           domain: 'denizbank.com',       color: '#005EB8' },
  { pattern: /\bing\b/i,                             domain: 'ingbank.com.tr',      color: '#FF6200' },
  { pattern: /\bhsbc\b/i,                            domain: 'hsbc.com.tr',         color: '#DB0011' },
  { pattern: /fibabanka|fiba bank/i,                 domain: 'fibabanka.com',       color: '#005A9C' },
  { pattern: /kuveyt türk|kuveyt turk|kuveytturk/i,  domain: 'kuveytturk.com.tr',   color: '#0B7C3F', logo: '/bank-logos/kuveytturk.png' },
  { pattern: /albaraka/i,                            domain: 'albaraka.com.tr',     color: '#00573F' },
  { pattern: /türkiye finans|turkiye finans/i,        domain: 'turkiyefinans.com.tr', color: '#0C8A4A' },
  { pattern: /şekerbank|sekerbank/i,                 domain: 'sekerbank.com.tr',    color: '#009640' },
  { pattern: /odeabank|\bodea bank/i,                domain: 'odeabank.com',        color: '#E30613', logo: '/bank-logos/odeabank.png' },
  { pattern: /burgan/i,                              domain: 'burgan.com.tr',       color: '#00707F', logo: '/bank-logos/burgan.png' },
  { pattern: /papara/i,                              domain: 'papara.com',          color: '#662D91' },
  { pattern: /nkolay/i,                              domain: 'nkolay.com',          color: '#F15A29' },
]

/** Banka adından marka (favicon alanı + çevrimdışı rozet rengi); tanınmazsa null */
export function getBankBrand(name: string): { domain: string; color: string; logo?: string } | null {
  for (const b of BANKS) if (b.pattern.test(name)) return { domain: b.domain, color: b.color, logo: b.logo }
  return null
}

/** Görsel kaynağı mı (data:, http(s), site içi yol)? Emoji ve düz metin değil. */
export function isImageSrc(v: string): boolean {
  return /^(data:image\/|https?:\/\/|\/)/.test(v.trim())
}

export function getBankDomain(name: string): string | null {
  return getBankBrand(name)?.domain ?? null
}

/** Hesabın gösterilen ikonu: kendi ikonu → uygulamayla gelen banka logosu →
 *  (çevrimiçi logolar açıksa) banka favicon'u. Avatar ve hesap paleti
 *  (useAccountPalette) aynı görseli okusun diye tek yerde. */
export function resolveAccountIcon(
  account: { name: string; icon?: string }, onlineLogos: boolean,
): { src: string | null; ownIcon: string | null; bundled: string | null } {
  // Emoji (eski sürümlerin 🏦 / 💳 varsayılanı) görsel adresi değildir; yok sayılır.
  const icon = account.icon && isImageSrc(account.icon) ? account.icon : null
  const ownIcon = icon && (onlineLogos || icon.startsWith('data:')) ? icon : null
  const brand = getBankBrand(account.name)
  const bundled = brand?.logo ?? null
  const src = ownIcon
    ?? bundled
    ?? (onlineLogos && brand ? faviconUrl(brand.domain) : null)
  return { src, ownIcon, bundled }
}

const SIZES = {
  xs: { box: 'w-5 h-5',    text: 'text-[8px]',  pad: 'p-[2px]' },
  sm: { box: 'w-8 h-8',    text: 'text-[10px]', pad: 'p-1.5' },
  md: { box: 'w-10 h-10',  text: 'text-xs',     pad: 'p-1.5' },
  lg: { box: 'w-14 h-14',  text: 'text-base',   pad: 'p-2.5' },
}

interface Props {
  account: { name: string; color: string; icon?: string }
  size?: 'xs' | 'sm' | 'md' | 'lg'
  className?: string
}

export function AccountAvatar({ account, size = 'md', className = '' }: Props) {
  const s       = SIZES[size]
  const initial = account.name.trim()[0]?.toUpperCase() ?? '?'

  // Gizlilik tercihi kapalıyken dış adres yüklenmez: yalnız cihazda gömülü
  // (data:) ikon kalır; banka favicon'u ve kullanıcının girdiği URL atlanır.
  const onlineLogos = usePrivacyStore(s => s.onlineLogos)
  const { src: iconSrc, ownIcon, bundled } = resolveAccountIcon(account, onlineLogos)

  return (
    <LogoTile
      src={iconSrc}
      alt={account.name}
      box={s.box}
      className={className}
      fallbackBg={account.color}
      // Kullanıcının yüklediği/verdiği görsel saydam görünür; banka favicon'u
      // beyaz zeminli kalır (çoğu küçük ve zeminsiz tasarlanmamış).
      transparent={iconSrc !== null && (iconSrc === ownIcon || iconSrc === bundled)}
      fallback={<span className={`${s.text} font-bold text-white`}>{initial}</span>}
    />
  )
}
