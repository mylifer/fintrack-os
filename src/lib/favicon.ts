/* ── Favicon adresi ─────────────────────────────────────────────────────────
   Logolar Google'ın favicon servisinden gelir ama uygulamanın KENDİ sunucusu
   üzerinden (/api/favicon). Neden: Google yanıtı başka sitenin okumasına izin
   vermez (CORS başlığı yok); tarayıcıdan doğrudan yüklenen logonun pikselleri
   okunamıyordu. LogoTile kenar rengini okuyarak beyaz çerçeveyi kaldırır,
   hesap paleti de logodan renk çıkarır — ikisi de aynı kökten gelen görsel ister. */

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** Geçerli bir alan adı mı? (küçük harf, IP ve port yok) */
export function isFaviconDomain(domain: string): boolean {
  return DOMAIN.test(domain)
}

/* Favicon'u markanın asıl logosu olmayan alan adları için uygulamanın kendi
   logo dosyası. teraportfoy.com'un favicon'u düz bir "T"; Tera Portföy fonlarının
   (TP2, THF…) logosu kullanıcının gönderdiği görselden çizildi (11 Ara 2026). */
const LOCAL_LOGOS: Readonly<Record<string, string>> = {
  'teraportfoy.com': '/fund-logos/teraportfoy.svg',
}

/** Alan adının uygulamayla gelen logosu (ağ isteği yok; "çevrimiçi logolar"
 *  kapalıyken de gösterilebilir). */
export function localLogoUrl(domain: string): string | null {
  return LOCAL_LOGOS[domain.toLowerCase()] ?? null
}

export function faviconUrl(domain: string): string {
  const d = domain.toLowerCase()
  return LOCAL_LOGOS[d] ?? `/api/favicon?domain=${encodeURIComponent(d)}`
}
