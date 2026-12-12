/* ── Şifre sıfırlama kapısı ──────────────────────────────────────────────────
   /reset-password eski şifreyi sormadan yeni şifre yazdırır. Bu yüzden yalnız
   e-postadaki sıfırlama bağlantısından gelen tarayıcıda açılmalı: /auth/callback
   kurtarma oturumunu kurunca kısa ömürlü bir işaret çerezi bırakır; proxy ve
   sayfa, işaret o anki kullanıcıya ait ve taze değilse sayfayı açmaz.

   Neden: PIN'le kilitli ama oturumu açık bir tarayıcıda adres çubuğuna
   /reset-password yazmak, eski şifre sorulmadan şifre değiştirme ve "PIN'i
   unuttum" ile çıkıp yeni şifreyle girme yolu oluyordu (veri denetimi #4).

   İşaret gizli bir anahtar değil, bir geçit: tarayıcının geliştirici
   konsoluna erişen biri oturumla zaten her şeyi yapabilir. Değer
   `<verildiği an ms>.<kullanıcı kimliği>`; süre sunucuda da sayfada da
   ayrıca denetlenir. Sayfa şifreyi değiştirince işareti siler (tek kullanım),
   bu yüzden httpOnly değil. Yol /reset-password: başka isteklerle gitmez. */

export const RECOVERY_COOKIE = 'ft-recovery'
export const RECOVERY_PATH = '/reset-password'
export const RECOVERY_TTL_MS = 15 * 60_000
// Sunucu ile tarayıcı saati arasındaki küçük kaymaya pay
const CLOCK_SKEW_MS = 60_000

export function recoveryMarkerValue(userId: string, now = Date.now()): string {
  return `${now}.${userId}`
}

export function recoveryCookieOptions(secure: boolean) {
  return {
    path: RECOVERY_PATH,
    maxAge: RECOVERY_TTL_MS / 1000,
    sameSite: 'lax' as const,
    secure,
    httpOnly: false,
  }
}

/** İşaret bu kullanıcıya ait ve süresi geçmemiş mi? */
export function isValidRecoveryMarker(
  value: string | null | undefined,
  userId: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!value || !userId) return false
  const dot = value.indexOf('.')
  if (dot <= 0) return false
  const issued = Number(value.slice(0, dot))
  if (!Number.isFinite(issued)) return false
  if (value.slice(dot + 1) !== userId) return false
  return issued <= now + CLOCK_SKEW_MS && now - issued <= RECOVERY_TTL_MS
}

/** Proxy kararı: null = sayfa açılır; aksi halde yönlendirilecek adres.
 *  Oturumu olan kullanıcı ana sayfaya (uygulama kilidi orada), oturumsuz
 *  kullanıcı "bağlantı geçersiz" uyarısıyla girişe gider. */
export function resetPasswordRedirect(
  userId: string | null | undefined,
  marker: string | null | undefined,
  now = Date.now(),
): string | null {
  if (isValidRecoveryMarker(marker, userId, now)) return null
  return userId ? '/dashboard' : '/login?error=link'
}

/** `document.cookie` metninden işareti okur. */
export function readRecoveryMarker(cookieHeader: string): string | undefined {
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() !== RECOVERY_COOKIE) continue
    try { return decodeURIComponent(part.slice(eq + 1).trim()) } catch { return undefined }
  }
  return undefined
}

/** Sayfanın `document.cookie`'ye yazdığı silme satırı (tek kullanım). Secure
 *  çerez https'te yalnız Secure bir satırla silinebilir. */
export function clearRecoveryCookie(secure: boolean): string {
  return `${RECOVERY_COOKIE}=; Path=${RECOVERY_PATH}; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`
}
