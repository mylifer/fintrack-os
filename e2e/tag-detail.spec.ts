import { test, expect, openApp, createAccount, iso, addDays } from './helpers'
test.use({ viewport: { width: 1440, height: 1000 } })
test('etiket detayı: özet kartı ve standart işlem tablosu', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const dates = [-3, -20, -40, -70, -100, -130, -160, -200, -5].map(n => iso(addDays(new Date(), n)))
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const rows = dates.map((date, i) => ({
      id: crypto.randomUUID(), type: i === 8 ? 'income' : 'expense', amount: [420, 1250, 380, 960, 210, 1800, 640, 300, 2500][i],
      currency: 'TRY', accountId: acc.id, description: ['Otel', 'Uçak bileti', 'Akşam yemeği', 'Araç kiralama', 'Müze', 'Otel', 'Restoran', 'Taksi', 'Masraf iadesi'][i],
      date, tags: ['Tatil'], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
    }))
    await new Promise((res, rej) => { const t = db.transaction('transactions', 'readwrite'); for (const r of rows) t.objectStore('transactions').put(r); t.oncomplete = res; t.onerror = rej })
  }, dates)
  await page.goto('/tags/Tatil')
  const stats = page.getByTestId('tag-stats')
  await expect(stats).toContainText('Toplam harcama')
  await expect(stats).toContainText('5.960,00')
  await expect(stats).toContainText('1 gelir · 8 gider')
  await expect(stats).toContainText('2.500,00')
  await expect(stats).toContainText('3.460,00')
  await expect(stats.getByText('Gelir', { exact: true })).toBeVisible()
  await expect(stats.getByText('Gider', { exact: true })).toBeVisible()
  await expect(stats).toContainText('En büyük harcama')
  await expect(stats).toContainText('Otel')
  // Sıkı tablo: sabit sütunlar, tek Tutar sütunu, 36 px tek satır, etiket rozeti yok
  await expect(page.getByText('Açıklama', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Tutar', { exact: true }).first()).toBeVisible()
  // Sütun başlığı kaydırma alanının dışında: kaydırma çubuğu başlığa taşamaz
  await expect(page.locator('.frame-scroll').getByText('Tutar', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Masraf iadesi')).toBeVisible()
  const row = page.locator('.frame-scroll .group.grid').first()
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(37)
  await expect(page.locator('.frame-scroll').getByText('#Tatil')).toHaveCount(0)
  await page.mouse.move(0, 0)
  if (process.env.SHOT_DIR) {
    await page.screenshot({ path: `${process.env.SHOT_DIR}/tag-a3b1.png` })
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/tag-a3b1-dark.png` })
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/tag-a3b1-m.png` })
  }
})
