/** E-posta bağlantısından (/auth/callback) dönülecek adres: yalnız aynı
 *  origin'de bir yol. Açık yönlendirmeyi engeller — `//kotu.site`, `/\kotu`
 *  ve tarayıcının sildiği sekme/satır sonu hileleri (`/%09/kotu.site` →
 *  `//kotu.site`) dahil. Adres çözülüp origin karşılaştırılır; geçersizse
 *  varsayılan sayfa döner. (Güvenlik taraması, Ara 2026.) */
export function safeNext(raw: string | null | undefined, origin: string, fallback = '/dashboard'): string {
  if (!raw || !raw.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(raw)) return fallback
  let u: URL
  try { u = new URL(raw, origin) } catch { return fallback }
  if (u.origin !== new URL(origin).origin) return fallback
  return `${u.pathname}${u.search}${u.hash}`
}
