import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Telefonda tam sayfa işlem listesi kendi kutusunda değil, sayfayla birlikte
   kayar (kullanıcı geri bildirimi, Ara 2026). Liste sanal kalır: pencere
   aşağı kaydıkça eski satırlar çizilir. */
test('telefonda işlem listesi sayfayla kayar, satır önce özet açar', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const dates = Array.from({ length: 200 }, (_, i) => iso(addDays(new Date(), -i - 1)))
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      dates.forEach((date, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 10 + i, currency: 'TRY', accountId: acc.id, description: `Satir ${i}`,
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, dates)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.waitForTimeout(1500)

  const accId = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    return new Promise<string>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string }[]).find(a => a.name === 'E2E Banka')!.id)
    })
  })
  const row = (t: string) => page.locator(`[data-index] >> text="${t}" >> visible=true`)
  for (const path of ['/transactions', `/accounts/${accId}`]) {
    await page.goto(path)
    await expect(page.locator('text=Satir 0 >> visible=true').first()).toBeVisible()
    // Sayfa uzun; liste kendi içinde kaymıyor
    const docH = await page.evaluate(() => document.documentElement.scrollHeight)
    expect(docH).toBeGreaterThan(5000)
    // İç kaydırma kutusu yok: hiçbir liste kabı kendi içinde kaymıyor
    const innerScroll = await page.evaluate(() => [...document.querySelectorAll('[data-index]')].some(row => {
      for (let el = row.parentElement; el && el !== document.body; el = el.parentElement) {
        const oy = getComputedStyle(el).overflowY
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return true
      }
      return false
    }))
    expect(innerScroll).toBe(false)
    // Listenin sonuna (sayfada altında başka kartlar olabilir) kaydır
    await page.evaluate(() => {
      const list = document.querySelector('[data-index]')!.parentElement!
      window.scrollTo(0, list.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 120)
    })
    await expect(row('Satir 199')).toHaveCount(1)
    await expect(row('Satir 0')).toHaveCount(0)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/pagescroll-${path.split('/')[1]}.png` })
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(row('Satir 0')).toHaveCount(1)
  }

  // Satıra dokununca önce salt okunur özet açılır; düzenleme bir dokunuş ötede
  await page.goto('/transactions')
  await row('Satir 0').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('tx-summary')).toBeVisible()
  await expect(sheet.getByTestId('tx-summary')).toContainText('E2E Banka')
  await expect(sheet.getByTestId('tx-summary')).toContainText('−₺10,00')
  await expect(page.getByRole('dialog').filter({ hasText: 'İşlemi Düzenle' })).toHaveCount(0)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tx-summary-390.png` })
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await row('Satir 0').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Düzenle', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: 'İşlemi Düzenle' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Masaüstünde liste eskisi gibi kendi kutusunda
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/transactions')
  await expect(page.locator('text=Satir 0 >> visible=true').first()).toBeVisible()
  const docH = await page.evaluate(() => document.documentElement.scrollHeight)
  expect(docH).toBeLessThan(1400)
})
