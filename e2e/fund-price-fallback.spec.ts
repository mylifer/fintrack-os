import { test, expect, openApp, iso, addDays } from './helpers'

/* TEFAS kapalı ve cihazda son fiyat yokken (yeni cihaz, çıkış-giriş) fon 0 TL
   görünmez: son işlem fiyatı kullanılır ve ekranda belirtilir (12 Ara 2026). */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('fiyatı hiç olmayan fon son işlem fiyatıyla değerlenir', async ({ page }) => {
      await page.route(/\/api\/prices\/tefas/, route => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"TEFAS bakımda"}' }))
      await openApp(page)
      const today = new Date()
      await page.evaluate(async ({ d1, d2 }) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const ts = new Date().toISOString()
        await new Promise((res, rej) => {
          const t = db.transaction('investmentTransactions', 'readwrite')
          const s = t.objectStore('investmentTransactions')
          s.put({ id: 'e2e-zbj-1', type: 'buy', asset: 'TEFAS:ZBJ', quantity: 1000, pricePerUnit: 5, date: d1, createdAt: ts })
          s.put({ id: 'e2e-zbj-2', type: 'buy', asset: 'TEFAS:ZBJ', quantity: 1000, pricePerUnit: 5.5, date: d2, createdAt: ts })
          t.oncomplete = res; t.onerror = rej
        })
        localStorage.removeItem('fintrack:last-prices')
      }, { d1: iso(addDays(today, -90)), d2: iso(addDays(today, -30)) })
      await page.goto('/investments')
      // 2.000 pay × 5,50 = 11.000 TL (0 değil)
      await expect(page.getByText(/11\.000/).filter({ visible: true }).first()).toBeVisible({ timeout: 15000 })
      await expect(page.getByText(/ZBJ güncel fiyatı alınamadı; son işlem fiyatı/).filter({ visible: true }).first()).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/fund-fallback-${name}.png` })
      // Tahmin cihaza saklanmaz
      const stored = await page.evaluate(() => localStorage.getItem('fintrack:last-prices'))
      expect(stored ?? '').not.toContain('"ZBJ"')
      await page.goto('/dashboard')
      await expect(page.getByText(/11\.000/).filter({ visible: true }).first()).toBeVisible({ timeout: 15000 })
      await page.waitForTimeout(1500)
      await expect(page.getByText(/fiyatı bekleniyor/).filter({ visible: true })).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/fund-fallback-dash-${name}.png` })
    })
  })
}
