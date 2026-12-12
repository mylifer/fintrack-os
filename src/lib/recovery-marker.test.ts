import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import {
  RECOVERY_COOKIE, RECOVERY_TTL_MS, clearRecoveryCookie, isValidRecoveryMarker,
  readRecoveryMarker, recoveryMarkerValue, resetPasswordRedirect,
} from './recovery-marker'

/* Veri denetimi #4: /reset-password, PIN'le kilitli ama oturumu açık bir
   tarayıcıda adres çubuğundan açılıp eski şifre sorulmadan şifre
   değiştirilebiliyordu. Artık yalnız /auth/callback'in bıraktığı kısa ömürlü
   kurtarma işaretiyle açılır. */

const NOW = Date.parse('2026-12-10T10:00:00.000Z')

describe('kurtarma işareti', () => {
  it('aynı kullanıcı ve taze işaret geçerli', () => {
    expect(isValidRecoveryMarker(recoveryMarkerValue('u1', NOW), 'u1', NOW + 60_000)).toBe(true)
  })
  it('başka kullanıcıya ait, süresi geçmiş, bozuk ya da eksik işaret geçersiz', () => {
    const v = recoveryMarkerValue('u1', NOW)
    expect(isValidRecoveryMarker(v, 'u2', NOW)).toBe(false)
    expect(isValidRecoveryMarker(v, 'u1', NOW + RECOVERY_TTL_MS + 1)).toBe(false)
    expect(isValidRecoveryMarker(v, null, NOW)).toBe(false)
    expect(isValidRecoveryMarker(undefined, 'u1', NOW)).toBe(false)
    expect(isValidRecoveryMarker('u1', 'u1', NOW)).toBe(false)
    expect(isValidRecoveryMarker('abc.u1', 'u1', NOW)).toBe(false)
    // Gelecekten gelen (saat kayması payını aşan) damga kabul edilmez
    expect(isValidRecoveryMarker(recoveryMarkerValue('u1', NOW + 10 * 60_000), 'u1', NOW)).toBe(false)
  })
  it('proxy kararı: işaretsiz oturum ana sayfaya, oturumsuz istek girişe', () => {
    expect(resetPasswordRedirect('u1', recoveryMarkerValue('u1', NOW), NOW)).toBeNull()
    expect(resetPasswordRedirect('u1', undefined, NOW)).toBe('/dashboard')
    expect(resetPasswordRedirect('u1', recoveryMarkerValue('u2', NOW), NOW)).toBe('/dashboard')
    expect(resetPasswordRedirect(null, undefined, NOW)).toBe('/login?error=link')
  })
  it('document.cookie metninden okunur; silme satırı yolu ve Secure bayrağını taşır', () => {
    expect(readRecoveryMarker(`a=1; ${RECOVERY_COOKIE}=${recoveryMarkerValue('u1', NOW)}; b=2`)).toBe(`${NOW}.u1`)
    expect(readRecoveryMarker('a=1; b=2')).toBeUndefined()
    expect(clearRecoveryCookie(true)).toContain('Path=/reset-password')
    expect(clearRecoveryCookie(true)).toContain('Max-Age=0')
    expect(clearRecoveryCookie(true)).toContain('Secure')
    expect(clearRecoveryCookie(false)).not.toContain('Secure')
  })
})

// ── Proxy ve /auth/callback: sahte Supabase istemcisiyle ─────────────────────
const auth = {
  user: null as { id: string; factors?: { status: string }[] } | null,
  redirectType: null as string | null,
  exchangeError: null as { message: string } | null,
}
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: auth.user } }),
      getSession: async () => ({ data: { session: null } }),
      exchangeCodeForSession: async () => ({
        data: { user: auth.user, session: auth.user ? { user: auth.user } : null, redirectType: auth.redirectType },
        error: auth.exchangeError,
      }),
      verifyOtp: async () => ({ data: { user: auth.user, session: null }, error: null }),
    },
  }),
}))

const ORIGIN = 'https://fintrack.example'
const req = (path: string, cookie?: string) =>
  new NextRequest(`${ORIGIN}${path}`, cookie ? { headers: { cookie } } : undefined)

beforeEach(() => {
  auth.user = null
  auth.redirectType = null
  auth.exchangeError = null
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proje.supabase.co')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon')
})

describe('proxy: /reset-password kapısı', () => {
  it('oturumu açık ama işaretsiz tarayıcı formu göremez, ana sayfaya döner', async () => {
    const { proxy } = await import('@/proxy')
    auth.user = { id: 'u1' }
    const res = await proxy(req('/reset-password'))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
  })
  it('başka kullanıcının işaretiyle de açılmaz', async () => {
    const { proxy } = await import('@/proxy')
    auth.user = { id: 'u1' }
    const res = await proxy(req('/reset-password', `${RECOVERY_COOKIE}=${recoveryMarkerValue('u2')}`))
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
  })
  it('oturumsuz istek "bağlantı geçersiz" uyarısıyla girişe gider', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req('/reset-password'))
    const loc = new URL(res.headers.get('location')!)
    expect(loc.pathname).toBe('/login')
    expect(loc.searchParams.get('error')).toBe('link')
  })
  it('callback işaretiyle gelen kurtarma oturumu (iki adımlı, aal1 dahil) sayfayı açar', async () => {
    const { proxy } = await import('@/proxy')
    auth.user = { id: 'u1', factors: [{ status: 'verified' }] }
    const res = await proxy(req('/reset-password', `${RECOVERY_COOKIE}=${recoveryMarkerValue('u1')}`))
    expect(res.headers.get('location')).toBeNull()
  })
})

describe('/auth/callback: işaret yalnız kurtarma bağlantısında bırakılır', () => {
  it('kurtarma kodu → /reset-password ve kullanıcıya bağlı, yolu sınırlı işaret', async () => {
    const { GET } = await import('@/app/auth/callback/route')
    auth.user = { id: 'u1' }
    auth.redirectType = 'recovery'
    const res = await GET(req('/auth/callback?code=abc'))
    expect(new URL(res.headers.get('location')!).pathname).toBe('/reset-password')
    const c = res.cookies.get(RECOVERY_COOKIE)
    expect(c).toBeDefined()
    expect(isValidRecoveryMarker(c!.value, 'u1')).toBe(true)
    expect(c!.path).toBe('/reset-password')
    expect(c!.maxAge).toBe(RECOVERY_TTL_MS / 1000)
    expect(c!.secure).toBe(true)
  })
  it('next=/reset-password taşıyan kayıt doğrulama bağlantısı işaret bırakmaz', async () => {
    const { GET } = await import('@/app/auth/callback/route')
    auth.user = { id: 'u1' }
    auth.redirectType = null
    const res = await GET(req('/auth/callback?code=abc&next=/reset-password'))
    expect(res.cookies.get(RECOVERY_COOKIE)).toBeUndefined()
  })
  it('çözülemeyen kod işaret bırakmaz', async () => {
    const { GET } = await import('@/app/auth/callback/route')
    auth.redirectType = 'recovery'
    auth.exchangeError = { message: 'expired' }
    const res = await GET(req('/auth/callback?code=abc'))
    expect(res.cookies.get(RECOVERY_COOKIE)).toBeUndefined()
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login')
  })
  it('token_hash ile gelen kurtarma da işaret bırakır', async () => {
    const { GET } = await import('@/app/auth/callback/route')
    auth.user = { id: 'u1' }
    const res = await GET(req('/auth/callback?token_hash=t&type=recovery'))
    expect(isValidRecoveryMarker(res.cookies.get(RECOVERY_COOKIE)?.value, 'u1')).toBe(true)
  })
})
