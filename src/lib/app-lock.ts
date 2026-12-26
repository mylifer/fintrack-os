/* ── Uygulama kilidi (PIN) — özet hesabı ─────────────────────────────────────
   PIN düz metin saklanmaz: PBKDF2-SHA256 (150.000 tur, 16 baytlık rastgele
   tuz) özeti tutulur. Bu bir GÖRÜNTÜ kilididir — telefonu masada bırakınca ya
   da ekranı başkasına gösterince verinin görünmemesi için. Cihaza tam erişimi
   olan biri tarayıcı depolamasını doğrudan okuyabilir; o tehdit için hesap
   şifresi ve iki adımlı doğrulama var. */

const ITERATIONS = 150_000

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export const PIN_PATTERN = /^\d{4,8}$/

/** PIN'in özetini döndürür; tuz verilmezse yenisi üretilir. */
export async function hashPin(pin: string, saltB64?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltB64 ? fromB64(saltB64) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS },
    key,
    256,
  )
  return { hash: toB64(new Uint8Array(bits)), salt: toB64(salt) }
}

/* ── Yanlış deneme sınırı ────────────────────────────────────────────────────
   İlk 5 yanlışta bekleme yok; 5. yanlıştan sonra her yanlışta süre uzar.
   Bekleme sırasında PIN hiç denenmez (doğrusu da açmaz). */

export const FREE_ATTEMPTS = 5
const WAITS_SEC = [30, 60, 120, 300, 900]
const MAX_WAIT_MS = WAITS_SEC[WAITS_SEC.length - 1] * 1000

/** `fails` yanlış denemeden sonra beklenecek süre (ms). */
export function waitAfterFails(fails: number): number {
  if (fails < FREE_ATTEMPTS) return 0
  return WAITS_SEC[Math.min(fails - FREE_ATTEMPTS, WAITS_SEC.length - 1)] * 1000
}

/** Beklemenin kalanı (ms). Cihaz saati geri alınmışsa en uzun beklemeden fazla
 *  kalan süre geçersizdir; kullanıcı günlerce kilitli kalmasın. */
export function remainingWait(retryAt: number | null | undefined, now: number): number {
  if (!retryAt) return 0
  const left = retryAt - now
  return left > 0 && left <= MAX_WAIT_MS ? left : 0
}

/** "Çok fazla yanlış deneme. 30 sn sonra tekrar dene." */
export function waitMessage(ms: number): string {
  const sec = Math.ceil(ms / 1000)
  const left = sec < 60 ? `${sec} sn` : `${Math.floor(sec / 60)} dk${sec % 60 ? ` ${sec % 60} sn` : ''}`
  return `Çok fazla yanlış deneme. ${left} sonra tekrar dene.`
}

export async function verifyPin(pin: string, hash: string, saltB64: string): Promise<boolean> {
  const { hash: candidate } = await hashPin(pin, saltB64)
  // Uzunluk sabit (32 bayt); sabit zamanlı karşılaştırma
  let diff = candidate.length ^ hash.length
  for (let i = 0; i < Math.min(candidate.length, hash.length); i++) diff |= candidate.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}
