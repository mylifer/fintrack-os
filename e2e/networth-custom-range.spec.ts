import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Ana Sayfa'da "Özel" tarih aralığı seçiliyse net varlık grafiği yalnız o
   aralığı gösterir (kullanıcı talebi, Ara 2026). */
test.use({ viewport: { width: 1440, height: 1000 } })

test('net varlık: özel aralıkta yalnız o aralık', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  // Bir yıl boyunca 30 günde bir 10.000 TL gelir; sonuncusu 30 gün önce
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

  const card = page.getByTestId('nw-legend').locator('xpath=ancestor::*[contains(@class,"rounded")][1]')
  await expect(card.getByRole('button', { name: 'Yıllık', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Özel', exact: true }).click()
  await page.getByLabel('Başlangıç tarihi').fill(iso(addDays(new Date(), -120)))
  await page.getByLabel('Bitiş tarihi').fill(iso(addDays(new Date(), -45)))

  await expect(card.getByTestId('nw-custom-range')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Yıllık', exact: true })).toHaveCount(0)
  await expect(card).toContainText('arasında')
  // Bugün 220.000 (açılış + 12 gelir); son gelir (30 gün önce) aralığın
  // dışında → başlıkta aralık sonunun tutarı 210.000. Aralıkta yalnız −90 ve
  // −60'taki iki gelir var → +20.000.
  await expect(card).toContainText('₺210.000,00')
  await expect(card).toContainText('+₺20.000,00')

  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(1500)
    await card.screenshot({ path: `${process.env.SHOT_DIR}/nw-custom.png` })
  }

  // Bir dönem sekmesine dönünce aralık düğmeleri geri gelir
  await page.getByRole('button', { name: 'Aylık', exact: true }).first().click()
  await expect(card.getByTestId('nw-custom-range')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Yıllık', exact: true })).toBeVisible()
})
