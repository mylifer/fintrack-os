import { test, expect, openApp, iso } from './helpers'

/* İşlemler listesinde arama yapınca sonucun gelir/gider/net toplamı tablonun
   en altında bir satır olarak görünür (kullanıcı talebi, 13 Ara 2026). */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('arama sonucunun toplamı en altta', async ({ page }) => {
      await openApp(page)
      const today = iso(new Date())
      await page.evaluate(async (today) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const cats = await new Promise<{ workspaceId?: string }[]>(r => { const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result) })
        const ts = new Date().toISOString()
        const acc = { id: 'e2e-ara-acc', name: 'E2E Vadesiz', type: 'checking', currency: 'TRY', balance: 0, initialBalance: 0, color: '#16a34a', isArchived: false, createdAt: ts, workspaceId: cats[0]?.workspaceId }
        const tx = (id: string, type: string, amount: number, description: string) => ({
          id, type, amount, currency: 'TRY', accountId: acc.id, description, date: today, tags: [],
          createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        })
        await new Promise((res, rej) => {
          const t = db.transaction(['accounts', 'transactions'], 'readwrite')
          const s = t.objectStore('transactions')
          t.objectStore('accounts').put(acc)
          s.put(tx('e2e-ara-1', 'expense', 120.5, 'Zebra Market'))
          s.put(tx('e2e-ara-2', 'expense', 79.5, 'Zebra Market'))
          s.put(tx('e2e-ara-3', 'income', 50, 'Zebra Market iade'))
          s.put(tx('e2e-ara-4', 'expense', 999, 'Başka Dükkan'))
          t.oncomplete = res; t.onerror = rej
        })
      }, today)
      await page.goto('/transactions')
      await expect(page.getByTestId('tx-footer').filter({ visible: true })).toHaveCount(0)
      await page.getByPlaceholder(/^Ara: açıklama/).fill('zebra')
      const footer = page.getByTestId('tx-footer').filter({ visible: true })
      await expect(footer).toContainText('3 işlem')
      await expect(footer).toContainText('+₺50,00')
      await expect(footer).toContainText('−₺200,00')
      await expect(footer).toContainText('Net')
      await expect(footer).toContainText('−₺150,00')
      await footer.scrollIntoViewIfNeeded()
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tx-footer-${name}.png` })

      // Hesap detayı: üstteki Gelir/Gider de arama sonucuna göre (kullanıcı talebi, 22 Ara 2026)
      await page.goto('/accounts/e2e-ara-acc')
      const stats = page.getByTestId('account-period-stats').filter({ visible: true })
      await expect(stats).toContainText('−₺1.199,00')
      const box = page.getByPlaceholder(/Ara/).filter({ visible: true }).last()
      await box.fill('zebra')
      await expect(stats).toContainText('−₺200,00')
      await expect(stats).toContainText('+₺50,00')
      await expect(stats).toContainText('İşlem3')
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/acc-search-${name}.png` })
      await box.fill('')
      await expect(stats).toContainText('−₺1.199,00')
    })
  })
}
