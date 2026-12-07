import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Net varlık grafiğinde "bugünün parasıyla" kesik çizgisi ve enflasyondan
   arındırılmış değişim (kullanıcı seçimi A, Ara 2026). */
test.use({ viewport: { width: 1440, height: 1000 } })

test('net varlık: enflasyondan arındırılmış değişim ve ikinci çizgi', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  // Bir yıl boyunca aylık 10.000 TL gelir → net varlık nominal olarak artar
  const dates = Array.from({ length: 12 }, (_, i) => iso(addDays(new Date(), -360 + i * 30)))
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
        id: crypto.randomUUID(), type: 'income', amount: 10000, currency: 'TRY', accountId: acc.id, description: `Maaş ${i}`,
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, dates)
  await page.reload()
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  const real = page.getByTestId('nw-real-change')
  await expect(real).toContainText('enflasyondan arındırılmış')
  // Nominal artış enflasyondan arındırılmış artıştan büyük olmalı (enflasyon > 0)
  const realPct = Number((await real.innerText()).match(/([+-]?\d+[.,]\d)%/)![1].replace(',', '.'))
  expect(realPct).toBeLessThan(100)
  await expect(page.getByTestId('nw-legend')).toContainText('Bugünün parasıyla')
  await expect(page.getByTestId('nw-legend')).toContainText(/TÜFE \S+ \d{4}'a kadar/)
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(2200)
    await page.getByTestId('nw-legend').locator('xpath=ancestor::*[contains(@class,"rounded")][1]').screenshot({ path: `${process.env.SHOT_DIR}/nw-inflation.png` })
  }
})
