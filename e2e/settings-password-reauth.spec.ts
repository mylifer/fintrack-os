import { test, expect } from './helpers'

/* Supabase "Secure password change" açık (11 Ara 2026): oturum eskiyse şifre
   değişikliği e-postayla gelen kodu ister. Supabase yanıtları taklit edilir. */

const SB = 'https://e2e-placeholder.supabase.co'
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'e2e@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 3600
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, exp, aud: 'authenticated', role: 'authenticated', email: user.email })}.sig`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp, user }

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('şifre değişikliği eski oturumda e-posta kodu ister', async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: 'sb-e2e-placeholder-auth-token', value: `base64-${b64(session)}`, url: baseURL! }])
      const updates: Record<string, unknown>[] = []
      let reauth = 0
      await page.route(`${SB}/auth/v1/**`, async route => {
        const req = route.request()
        const url = new URL(req.url())
        const json = (status: number, body: object) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
        if (url.pathname.endsWith('/token')) return json(200, session)
        if (url.pathname.endsWith('/logout')) return route.fulfill({ status: 204 })
        if (url.pathname.endsWith('/reauthenticate')) { reauth++; return json(200, {}) }
        if (url.pathname.endsWith('/factors') || url.pathname.includes('/factors')) return json(200, [])
        if (url.pathname.endsWith('/user') && req.method() === 'PUT') {
          const body = req.postDataJSON() as Record<string, unknown>
          updates.push(body)
          if (!body.nonce) return json(400, { code: 400, error_code: 'reauthentication_needed', msg: 'Password update requires reauthentication' })
          if (body.nonce !== '123456') return json(400, { code: 400, error_code: 'reauthentication_not_valid', msg: 'Verification code invalid' })
          return json(200, user)
        }
        if (url.pathname.endsWith('/user')) return json(200, user)
        return json(200, {})
      })
      await page.goto('/settings#hesap')
      const card = page.locator('#hesap')
      await expect(card.getByText('e2e@example.com')).toBeVisible()
      await card.locator('#ayar-sifre').getByRole('button', { name: 'Değiştir' }).click()
      await card.getByLabel('Mevcut Şifre').fill('eski-sifre-123456')
      await card.getByLabel('Yeni Şifre', { exact: true }).fill('yeni-sifre-123456')
      await card.getByLabel('Yeni Şifre Tekrar').fill('yeni-sifre-123456')
      await card.getByRole('button', { name: 'Şifreyi Güncelle' }).click()
      await expect(card.getByText(/doğrulama kodu gönderdik/)).toBeVisible()
      expect(reauth).toBe(1)
      await card.getByLabel('Doğrulama Kodu').fill('000000')
      await card.getByRole('button', { name: 'Şifreyi Güncelle' }).click()
      await expect(card.getByText('Kod hatalı ya da süresi dolmuş.')).toBeVisible()
      await card.getByLabel('Doğrulama Kodu').fill('123456')
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sifre-kod-${name}.png` })
      await card.getByRole('button', { name: 'Şifreyi Güncelle' }).click()
      await expect(card.getByText('Şifren güncellendi.')).toBeVisible()
      expect(updates.map(u => u.nonce ?? null)).toEqual([null, '000000', '123456'])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
    })
  })
}
