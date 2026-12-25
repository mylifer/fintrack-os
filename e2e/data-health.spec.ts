import type { BrowserContext, Page } from '@playwright/test'
import { test, expect, openApp, createAccount, SUPABASE_HOST, USER_ID, fakeSessionCookie } from './helpers'

/* Veri sağlığı işareti (kullanıcı seçimi C, 19 Ara 2026): arka plan taraması
   sorun bulunca başlıkta "N sorun" düğmesi ve menüde Ayarlar'ın yanında sayı.
   Basınca Veri sağlığı açılır ve tarama kendiliğinden çalışır. "Başlıkta
   gösterme" işareti gizler. Sorun yokken hiçbir şey görünmez. */

/** Kredi kartı + 2. taksiti sapan 3 taksitli bir alım yazar. */
async function seedBadGroup(page: Page) {
  const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const p2 = (n: number) => String(n).padStart(2, '0')
    const now = new Date()
    const ts = now.toISOString()
    const amounts = [400, 1400, 400]
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      amounts.forEach((amount, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 10)
        t.objectStore('transactions').put({
          id: `e2e-health-${i}`, type: 'expense', amount, currency: 'TRY', accountId: acc.id, description: 'Teknosa',
          date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, tags: [],
          isInstallment: true, installGroupId: 'e2e-health-g', installIndex: i + 1, installTotal: 3,
          approvalStatus: 'approved', createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        })
      })
      t.oncomplete = res; t.onerror = rej
    })
  })
}

test.describe('bilgisayar', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('sorun yokken işaret yok; sapan taksitte başlıkta "1 sorun" ve Ayarlar rozeti', async ({ page }) => {
    await openApp(page)
    await page.waitForTimeout(2500)
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)

    await seedBadGroup(page)
    await page.goto('/dashboard')
    const pill = page.locator('header').getByTestId('data-health-pill')
    await expect(pill).toHaveText(/1 sorun/)
    await expect(page.getByTestId('settings-health-badge')).toHaveText('1')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-dashboard.png` })

    // İşarete basınca Veri sağlığı açılır ve tarama kendiliğinden çalışır
    await pill.click()
    await expect(page).toHaveURL(/\/settings#veri-sagligi/)
    const check = page.getByTestId('installment-anomaly-check')
    await expect(check).toContainText('1 elle kontrol')
    await expect(check).toContainText('Teknosa')
    await expect(check).toContainText('2. taksit')
    await expect(page.getByTestId('health-header-row')).toContainText('1 olası sorun')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-settings.png` })

    // "Aç" işlemi düzenleme penceresinde açar; Esc kapatır
    await check.getByRole('button', { name: 'Aç' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Başlıkta gösterme → işaret ve rozet kalkar, satır "1 gizli" der
    await page.getByTestId('health-header-row').getByRole('button', { name: 'Başlıkta gösterme' }).click()
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
    await expect(page.getByTestId('settings-health-badge')).toHaveCount(0)
    await expect(page.getByTestId('health-header-row')).toContainText('1 gizli')

    // Yeniden göster → geri gelir
    await page.getByTestId('health-header-row').getByRole('button', { name: 'Yeniden göster' }).click()
    await expect(page.locator('header').getByTestId('data-health-pill')).toHaveText(/1 sorun/)

    // "Sorun değil" → bulgu listeden, başlıktan ve rozetten kalıcı olarak çıkar
    await check.getByRole('button', { name: 'Sorun değil' }).click()
    await expect(check).not.toContainText('Teknosa')
    await expect(check).toContainText('1 bulgu “sorun değil” diye gizli')
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
    await expect(page.getByTestId('settings-health-badge')).toHaveCount(0)
    await expect(page.getByTestId('health-header-row')).toContainText('Sorun yok')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-not-problem.png` })
    // Sayfa yenilense de gizli kalır
    await page.reload()
    await page.waitForTimeout(2500)
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
    // Yeniden göster → bulgu geri gelir
    await page.getByTestId('installment-anomaly-check').getByRole('button', { name: 'Tara' }).click()
    await page.getByTestId('installment-anomaly-check').getByRole('button', { name: 'Yeniden göster' }).click()
    await expect(page.getByTestId('installment-anomaly-check')).toContainText('Teknosa')
    await expect(page.locator('header').getByTestId('data-health-pill')).toHaveText(/1 sorun/)
  })
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('üst çubukta sayılı işaret, taşma yok', async ({ page }) => {
    await openApp(page)
    await seedBadGroup(page)
    await page.goto('/dashboard')
    const pill = page.getByTestId('data-health-pill').filter({ visible: true })
    await expect(pill).toHaveText('1')
    const box = (await pill.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-390.png` })

    await pill.click()
    const check = page.getByTestId('installment-anomaly-check')
    await expect(check).toContainText('1 elle kontrol')
    await check.scrollIntoViewIfNeeded()
    // Telefonda "Aç" ve "Sorun değil" ekrana sığar, yatay kayma yok
    const btn = check.getByRole('button', { name: 'Sorun değil' })
    const bb = (await btn.boundingBox())!
    expect(bb.x + bb.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-settings-390.png` })
    await btn.click()
    await expect(check).toContainText('1 bulgu “sorun değil” diye gizli')
    await expect(page.getByTestId('data-health-pill').filter({ visible: true })).toHaveCount(0)
  })
})

/* Kullanıcı bildirimi (19 Ara 2026): 10 abonelik "Tek çekim girilmiş taksit"
   diye işaretlendi. "abonelik" etiketli işyeri hiç önerilmez; etiketsiz olanı
   "Taksit değil" kalıcı olarak listeden ve başlıktaki sayıdan çıkarır. */
test.describe('abonelikler taksit sanılmaz', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('etiketli abonelik önerilmez, "Taksit değil" gizler', async ({ page }) => {
    await openApp(page)
    const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
    await dlg.locator('[id="kredi-limiti"]').fill('50000')
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
      const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
        const q = db.transaction('accounts').objectStore('accounts').getAll()
        q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
      })
      const p2 = (n: number) => String(n).padStart(2, '0')
      const now = new Date()
      const ts = now.toISOString()
      await new Promise((res, rej) => {
        const t = db.transaction('transactions', 'readwrite')
        for (const [name, amount, tags] of [['Spor Salonu', 899, ['abonelik']], ['Bulut Depolama', 49.99, []]] as const) {
          for (let i = 0; i < 3; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() - 3 + i, 5)
            t.objectStore('transactions').put({
              id: `e2e-sub-${name}-${i}`, type: 'expense', amount, currency: 'TRY', accountId: acc.id, description: name,
              merchant: name.toUpperCase(), date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
              tags: [...tags], isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
            })
          }
        }
        t.oncomplete = res; t.onerror = rej
      })
    })
    await page.goto('/dashboard')
    // Yalnız etiketsiz olan (Bulut Depolama) aday
    const pill = page.locator('header').getByTestId('data-health-pill')
    await expect(pill).toHaveText(/1 sorun/)
    await pill.click()
    const row = page.getByTestId('installment-regroup')
    await expect(row).toContainText('Bulut Depolama')
    await expect(row).not.toContainText('Spor Salonu')
    if (process.env.SHOT_DIR) await row.screenshot({ path: `${process.env.SHOT_DIR}/regroup-row.png` })

    await row.getByRole('button', { name: 'Taksit değil' }).click()
    await expect(row).not.toContainText('Bulut Depolama')
    await expect(row).toContainText('1 işyeri “taksit değil” diye gizli')
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)

    // Yenilemeden sonra da gizli kalır
    await page.reload()
    await page.waitForTimeout(2500)
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
  })
})

/* "Sorun değil" (kullanıcı talebi, 22 Ara 2026): bulgu tek tek ya da toplu
   gizlenir; gizlenen bulgu onarıma da girmez. */
for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(`sorun değil · ${name}`, () => {
    test.use({ viewport })
    test('mükerrerler toplu gizlenir; gizlenen kuruş grubu düzeltilmez', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
        })
        const ts = new Date().toISOString()
        const day = (back: number, d: number) => {
          const x = new Date(); const y = new Date(x.getFullYear(), x.getMonth() - back, d)
          return `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
        }
        const base = { type: 'expense', currency: 'TRY', accountId: acc.id, workspaceId: acc.workspaceId, tags: [], isInstallment: false, approvalStatus: 'approved', createdAt: ts, updatedAt: ts }
        const rows: Record<string, unknown>[] = []
        for (const shop of ['Migros', 'Kahve']) for (const n of [1, 2]) rows.push({ ...base, id: `dup-${shop}-${n}`, amount: 412.5, description: shop, merchant: shop, date: day(1, 5) })
        // 15.413 / 9, kalan 5 kuruş ilk beş taksite dağıtılmış (eski yuvarlama)
        for (const g of ['Buzdolabı', 'Televizyon']) for (let i = 0; i < 9; i++) rows.push({
          ...base, id: `${g}-${i + 1}`, amount: i < 5 ? 1712.56 : 1712.55, description: g, date: day(12 - i, 12),
          isInstallment: true, installGroupId: `g-${g}`, installIndex: i + 1, installTotal: 9,
        })
        await new Promise((res, rej) => {
          const t = db.transaction('transactions', 'readwrite')
          for (const r of rows) t.objectStore('transactions').put(r)
          t.oncomplete = res; t.onerror = rej
        })
      })
      await page.goto('/settings#veri-sagligi')
      await page.reload()
      // Arka plan taraması bitti = veriler yüklendi
      await expect(page.getByTestId('health-header-row')).toContainText('4 olası sorun')
      await page.getByRole('button', { name: 'Tümünü tara' }).click()

      const dup = page.getByTestId('duplicate-transactions')
      await expect(dup).toContainText('Migros')
      await dup.scrollIntoViewIfNeeded()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/np-dup-${name}.png` })
      await dup.getByRole('button', { name: 'Hepsi sorun değil (2)' }).click()
      await expect(dup).not.toContainText('Migros')
      await expect(dup.getByRole('button', { name: /^Sil/ })).toHaveCount(0)
      await expect(dup).toContainText('2 bulgu “sorun değil” diye gizli')

      const kurus = page.locator('#ayar-onar-kurus')
      await kurus.scrollIntoViewIfNeeded()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/np-kurus-${name}.png` })
      for (const b of await kurus.getByRole('button', { name: 'Sorun değil', exact: true }).all()) {
        const box = (await b.boundingBox())!
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
      }
      await kurus.getByRole('listitem').filter({ hasText: 'Buzdolabı' }).getByRole('button', { name: 'Sorun değil' }).click()
      await expect(kurus).toContainText('1 taksitli işlem')
      await kurus.getByRole('button', { name: 'Düzelt' }).click()
      await expect(kurus).toContainText('1 taksitli işlem düzeltildi')
      const first = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const get = (id: string) => new Promise<number>(r => { const q = db.transaction('transactions').objectStore('transactions').get(id); q.onsuccess = () => r(q.result.amount) })
        return [await get('Buzdolabı-1'), await get('Televizyon-1')]
      })
      expect(first).toEqual([1712.56, 1712.6])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
    })
  })
}

/* "Sorun değil" bütün cihazlarda geçerli (24 Ara 2026, migration 0042). Bulut
   bellekte taklit edilir; iki tarayıcı bağlamı iki ayrı cihazdır. */
test('bir cihazda "Sorun değil" denen öbür cihazda da gizlenir, geri gösterilen geri gelir', async ({ browser }) => {
  const cloud = new Map<string, { id: string; ignored: boolean; updatedAt: string }>()
  const device = async (viewport: { width: number; height: number }) => {
    const ctx: BrowserContext = await browser.newContext({ viewport })
    await ctx.route(`https://${SUPABASE_HOST}/**`, async route => {
      const req = route.request()
      if (new URL(req.url()).pathname !== '/rest/v1/health_ignored') return route.abort()
      if (req.method() === 'POST') {
        for (const r of req.postDataJSON() as { user_id: string; id: string; ignored: boolean; updatedAt: string }[]) {
          expect(r.user_id).toBe(USER_ID)
          cloud.set(r.id, { id: r.id, ignored: r.ignored, updatedAt: r.updatedAt })
        }
        return route.fulfill({ status: 201, body: '' })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...cloud.values()]) })
    })
    const page = await ctx.newPage()
    await openApp(page)
    await seedBadGroup(page)
    // Giriş sonradan: alan ve kategoriler girişsiz kipte kurulur (taklit bulutta yoklar)
    await ctx.addCookies([{ name: 'sb-e2e-placeholder-auth-token', value: fakeSessionCookie(), domain: 'localhost', path: '/' }])
    return page
  }
  const pc = await device({ width: 1440, height: 1000 })
  const phone = await device({ width: 390, height: 844 })
  const pill = (p: Page) => p.getByTestId('data-health-pill').filter({ visible: true })
  const check = (p: Page) => p.getByTestId('installment-anomaly-check')

  await phone.goto('/dashboard')
  await expect(pill(phone)).toHaveText('1')

  await pc.goto('/dashboard')
  await pill(pc).click()
  await check(pc).getByRole('button', { name: 'Sorun değil' }).click()
  await expect(pill(pc)).toHaveCount(0)
  await expect.poll(() => cloud.get('taksit-tutar:e2e-health-g|amount')?.ignored).toBe(true)

  // Telefon açılınca karar gelir: işaret kalkar, listede "gizli" görünür
  await phone.goto('/settings#veri-sagligi')
  await check(phone).getByRole('button', { name: 'Tara' }).click()
  await expect(check(phone)).toContainText('1 bulgu “sorun değil” diye gizli')
  await expect(pill(phone)).toHaveCount(0)
  if (process.env.SHOT_DIR) { await check(phone).scrollIntoViewIfNeeded(); await phone.screenshot({ path: `${process.env.SHOT_DIR}/health-sync-390.png` }) }

  // Telefonda yeniden gösterilen bilgisayarda da geri gelir
  await check(phone).getByRole('button', { name: 'Yeniden göster' }).click()
  await expect.poll(() => cloud.get('taksit-tutar:e2e-health-g|amount')?.ignored).toBe(false)
  await pc.goto('/dashboard')
  await expect(pill(pc)).toHaveText(/1 sorun/)
  if (process.env.SHOT_DIR) await pc.screenshot({ path: `${process.env.SHOT_DIR}/health-sync-pc.png` })
  await pc.context().close()
  await phone.context().close()
})
