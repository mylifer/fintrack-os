// Arama toplamı satırı uzun listede de ekranın altında görünür kalır
// (kullanıcı "çıkmıyor" dedi: 720 px ekranda ve telefonda listenin sonundaydı).
import { test, expect, openApp, iso, addDays } from './helpers'
for (const [name, viewport] of [['laptop', { width: 1280, height: 720 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('arama toplamı uzun listede ekranda kalır', async ({ page }) => {
      await openApp(page)
      await page.evaluate(async (days) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const cats = await new Promise<{ workspaceId?: string }[]>(r => { const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result) })
        const ws = cats[0]?.workspaceId
        const ts = new Date().toISOString()
        const acc = { id: 'e2e-acc', name: 'E2E Vadesiz', type: 'checking', currency: 'TRY', balance: 0, initialBalance: 0, color: '#16a34a', isArchived: false, createdAt: ts, workspaceId: ws }
        await new Promise((res, rej) => {
          const t = db.transaction(['accounts', 'transactions'], 'readwrite')
          t.objectStore('accounts').put(acc)
          days.forEach((d: string, i: number) => t.objectStore('transactions').put({ id: 'm' + i, type: 'expense', amount: 10 + i, currency: 'TRY', accountId: acc.id, description: 'Migros', date: d, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false }))
          t.oncomplete = res; t.onerror = rej
        })
      }, Array.from({ length: 40 }, (_, i) => iso(addDays(new Date(), -i))))
      await page.goto('/transactions')
      await page.getByText('Tüm Zamanlar').first().click().catch(() => {})
      await page.getByPlaceholder(/^Ara: açıklama/).fill('migros')
      await page.waitForTimeout(1500)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/tx-footer-sticky-${name}.png` })
      const f = page.getByTestId('tx-footer').filter({ visible: true })
      await expect(f).toHaveCount(1)
      const box = await f.boundingBox()
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
      if (name === 'telefon') {
        const nav = await page.getByRole('navigation', { name: 'Ana menü' }).boundingBox()
        expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y)
      }
    })
  })
}
