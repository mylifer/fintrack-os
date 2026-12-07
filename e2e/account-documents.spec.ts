import { test, expect, openApp, createAccount, memFile, trDate, addDays, pickDecision } from './helpers'
import type { Page, Route } from '@playwright/test'

/* Hesap belge arşivi (kullanıcı, Ara 2026): yüklenen ekstre/dökümlerin asılları
   hesabın arşivinde saklanır; uyuşmazlıkta resmi belgeye dönülür.
   Supabase (tablo + Storage) bu testte taklit edilir: sahte oturum çerezi +
   account_documents ve statements kovası için bellekte çalışan yanıtlar.
   Diğer bulut istekleri kesilir (girişsiz kipteki gibi ulaşılamaz). */

const HOST = 'e2e-placeholder.supabase.co'
const USER_ID = '00000000-0000-4000-8000-000000000001'

function fakeSessionCookie(): string {
  const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const jwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: USER_ID, exp, role: 'authenticated', aal: 'aal1' })}.sig`
  const session = {
    access_token: jwt, refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600, expires_at: exp,
    user: { id: USER_ID, aud: 'authenticated', role: 'authenticated', email: 'e2e@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  }
  return 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
}

interface Doc { id: string; sha256: string; deleted_at?: string | null; [k: string]: unknown }

/** Bellekte account_documents + statements kovası. */
async function mockArchive(page: Page) {
  const docs: Doc[] = []
  const files = new Map<string, number>()
  await page.context().addCookies([{ name: 'sb-e2e-placeholder-auth-token', value: fakeSessionCookie(), domain: 'localhost', path: '/' }])
  await page.route(`https://${HOST}/**`, async (route: Route) => {
    const req = route.request()
    const url = new URL(req.url())
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object')
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (url.pathname === '/rest/v1/account_documents') {
      const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '')
      if (req.method() === 'GET') {
        let rows = docs.filter(d => !d.deleted_at)
        for (const k of ['sha256', 'accountId', 'draftId', 'id']) {
          const v = eq(k)
          if (v) rows = rows.filter(d => d[k] === v)
        }
        return reply(rows)
      }
      if (req.method() === 'POST') {
        const row = { ...req.postDataJSON(), deleted_at: null } as Doc
        docs.push(row)
        return reply(single ? row : [row], 201)
      }
      if (req.method() === 'PATCH') {
        const row = docs.find(d => d.id === eq('id'))
        if (!row) return reply({ message: 'not found' }, 404)
        Object.assign(row, req.postDataJSON())
        return reply(single ? row : [row])
      }
    }
    const obj = url.pathname.match(/^\/storage\/v1\/object\/(sign\/)?statements\/(.+)$/)
    if (obj && req.method() === 'POST' && !obj[1]) {
      files.set(decodeURIComponent(obj[2]), req.postDataBuffer()?.length ?? 0)
      return reply({ Key: `statements/${obj[2]}`, Id: obj[2] })
    }
    if (obj && obj[1]) return reply({ signedURL: `/object/sign/statements/${obj[2]}?token=e2e` })
    if (url.pathname === '/storage/v1/object/statements' && req.method() === 'DELETE') {
      for (const p of (req.postDataJSON()?.prefixes ?? []) as string[]) files.delete(p)
      return reply([])
    }
    return route.abort()
  })
  return { docs, files }
}

test('hesap belge arşivi: belge eklenir, aynı dosya ikinci kez yüklenmez, silinir', async ({ page }) => {
  const { docs, files } = await mockArchive(page)
  await openApp(page)
  const dlg = await createAccount(page, 'Arşiv Vadesiz')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.getByRole('link', { name: 'Arşiv Vadesiz hesap detayı' }).click()
  await page.getByRole('button', { name: 'Belgeler', exact: true }).click()

  const modal = page.getByTestId('account-documents')
  await expect(modal.getByText(/henüz belge yok/)).toBeVisible()
  await modal.getByRole('button', { name: 'Belge ekle' }).click()
  const pdf = memFile('hesap-dokumu-kasim.pdf', '%PDF-1.4 e2e resmi döküm', 'application/pdf')
  await modal.locator('input[type=file]').setInputFiles(pdf)
  await modal.getByLabel('Dönem başı').fill('2026-11-01')
  await modal.getByLabel('Dönem sonu').fill('2026-11-30')
  await modal.getByRole('button', { name: 'Arşive ekle' }).click()
  await expect(modal.getByText('hesap-dokumu-kasim.pdf arşive eklendi.')).toBeVisible()
  const row = modal.getByTestId('account-document')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Hesap dökümü · 1 Kas 2026 – 30 Kas 2026')
  expect(files.size).toBe(1)
  expect([...files.keys()][0]).toMatch(new RegExp(`^${USER_ID}/[0-9a-f-]+\\.pdf$`))
  expect(docs[0]).toMatchObject({ name: 'hesap-dokumu-kasim.pdf', kind: 'account', type: 'application/pdf' })
  expect(docs[0].sha256).toMatch(/^[0-9a-f]{64}$/)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/account-docs.png` })

  // Aynı dosya: yeniden yüklenmez
  await modal.getByRole('button', { name: 'Belge ekle' }).click()
  await modal.locator('input[type=file]').setInputFiles(pdf)
  await modal.getByRole('button', { name: 'Arşive ekle' }).click()
  await expect(modal.getByText('Bu dosya zaten arşivdeydi; yeniden yüklenmedi.')).toBeVisible()
  expect(files.size).toBe(1)
  await expect(row).toHaveCount(1)

  // Silme iki adımlı
  await row.getByRole('button', { name: 'Sil', exact: true }).click()
  await expect(row.getByText('Belge kalıcı olarak silinsin mi?')).toBeVisible()
  await row.getByRole('button', { name: 'Sil', exact: true }).click()
  await expect(modal.getByTestId('account-document')).toHaveCount(0)
  expect(docs[0].deleted_at).toBeTruthy()
  expect(files.size).toBe(0)

  // Esc ile kapanır
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
})

test('ekstre onaylanınca asıl dosya hesabın arşivine kaydedilir', async ({ page }) => {
  const { docs, files } = await mockArchive(page)
  await openApp(page)
  const dlg = await createAccount(page, 'Arşiv Döküm')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const d = addDays(new Date(), -3)
  await page.goto('/ekstre-yukle')
  await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka-dokumu.csv', [
    'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye',
    `${trDate(d)};MIGROS ATASEHIR;1.000,00;;9.000,00`,
  ].join('\n')))
  await page.getByTestId('column-mapper').getByRole('button', { name: 'Devam et · 1 işlem' }).click()
  // Dökümde IBAN yok: hesap elle seçilir
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Arşiv Döküm' }).click()
  await pickDecision(page, 'MIGROS ATASEHIR', 'Girme')
  const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
  if (await offline.isVisible()) await offline.click()
  await page.getByRole('button', { name: /Onayla ve gir/ }).click()
  await expect(page.getByText('Ekstre işlendi')).toBeVisible()
  await expect(page.getByTestId('statement-archive-status')).toHaveText('Ekstrenin aslı hesabın belge arşivine kaydedildi.')
  expect(files.size).toBe(1)
  expect(docs[0]).toMatchObject({ name: 'banka-dokumu.csv', kind: 'account', type: 'text/csv' })
  expect(docs[0].draftId).toBeTruthy()
  expect(docs[0].summary).toMatchObject({ lineCount: 1, lineTotal: 1000 })

  // Hesabın arşivinde görünür, ekstreye bağlantısı var
  await page.getByRole('link', { name: 'Arşiv Döküm', exact: true }).last().click()
  await page.getByRole('button', { name: 'Belgeler', exact: true }).click()
  const row = page.getByTestId('account-document')
  await expect(row).toContainText('banka-dokumu.csv')
  await expect(row).toContainText('1 satır')
  await expect(row.getByRole('link', { name: 'Ekstreyi aç' })).toBeVisible()

  // Yüklenen ekstrenin "Asıl belge" penceresi aynı belgeyi gösterir
  await row.getByRole('link', { name: 'Ekstreyi aç' }).click()
  await page.getByRole('button', { name: 'Asıl belge' }).click()
  await expect(page.getByTestId('statement-documents').getByTestId('account-document')).toContainText('banka-dokumu.csv')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/statement-docs.png` })
})
