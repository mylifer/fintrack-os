import { test, expect, openApp, iso, addDays } from './helpers'

/* TEFAS kapalıyken (12 Ara 2026 planlı bakım) geçmiş fon serisi cihazda
   saklanandan gelir: fon grafikleri "Veri alınamadı" demez. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('TEFAS kapalıyken fon grafikleri saklanan seriyle çizilir', async ({ page }) => {
      // Kaynak kapalı: TEFAS geçmişi her zaman 502
      await page.route(/\/api\/prices\/history\?.*asset=TEFAS/, route => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Fon verisi alınamadı"}' }))
      await page.route(/\/api\/prices\/tefas/, route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"funds":{"TP2":null},"updatedAt":0}' }))
      await openApp(page)
      const today = new Date()
      const series = Array.from({ length: 60 }, (_, i) => [iso(addDays(today, i - 60)), 2.5 + i * 0.01])
      await page.evaluate(async ({ d1, series, last }) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const ts = new Date().toISOString()
        await new Promise((res, rej) => {
          const t = db.transaction('investmentTransactions', 'readwrite')
          t.objectStore('investmentTransactions').put({ id: 'e2e-inv-tp2', type: 'buy', asset: 'TEFAS:TP2', quantity: 1000, pricePerUnit: 2.5, date: d1, createdAt: ts })
          t.oncomplete = res; t.onerror = rej
        })
        localStorage.setItem('fintrack:price-hist:TEFAS|TP2', JSON.stringify(series))
        localStorage.setItem('fintrack:last-prices', JSON.stringify({ prices: null, fundPrices: {
          TP2: { code: 'TP2', name: 'Tera Portföy', price: 3.09, prevPrice: 3.08, date: last } }, savedAt: Date.now() }))
      }, { d1: iso(addDays(today, -59)), series, last: iso(addDays(today, -1)) })
      await page.goto('/investments')
      await expect(page.getByText('TP2', { exact: true }).filter({ visible: true }).first()).toBeVisible()
      await page.waitForTimeout(3000)
      await expect(page.getByText('Veri alınamadı').filter({ visible: true })).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/hist-offline-${name}.png` })
    })
  })
}
