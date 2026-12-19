import { test, expect, openApp, iso } from './helpers'

/* "Tüm alanlar" birleşik görünümü (kullanıcı seçimi D, 19 Ara 2026).
   İki alan: Genel (varsayılan) ve Ev. Genel'den Ev'e 15.000 ₺ alanlar arası
   transfer + iki alanda da "E2E Market" kategorisi. Birleşik görünümde:
   transfer gider sayılmaz, aynı adlı kategoriler tek satır olur, ekleme
   düğmeleri gizlenir, bütçe sayfası açıklama gösterir. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('Tüm alanlar: birleşik rapor, salt okunur', async ({ page }) => {
      await openApp(page)
      const today = iso(new Date())
      await page.evaluate(async (today) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const cats = await new Promise<{ workspaceId?: string }[]>(r => { const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result) })
        const A = cats[0]?.workspaceId as string
        const B = 'e2e-ws-ev'
        const ts = new Date().toISOString()
        const acc = (id: string, name: string, workspaceId: string) => ({ id, name, type: 'checking', currency: 'TRY', balance: 0, initialBalance: 0, color: '#16a34a', isArchived: false, createdAt: ts, updatedAt: ts, workspaceId })
        const cat = (id: string, workspaceId: string) => ({ id, name: 'E2E Market', icon: 'shopping-cart', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 99, createdAt: ts, updatedAt: ts, workspaceId })
        const tx = (id: string, type: string, amount: number, accountId: string, workspaceId: string, description: string, extra = {}) => ({
          id, type, amount, currency: 'TRY', accountId, description, date: today, tags: [],
          createdAt: ts, updatedAt: ts, workspaceId, isInstallment: false, ...extra,
        })
        await new Promise((res, rej) => {
          const t = db.transaction(['workspaces', 'accounts', 'categories', 'transactions'], 'readwrite')
          t.objectStore('workspaces').put({ id: B, name: 'Ev', isDefault: false, createdAt: ts, updatedAt: ts })
          t.objectStore('accounts').put(acc('e2e-acc-a', 'E2E Kişisel Banka', A))
          t.objectStore('accounts').put(acc('e2e-acc-b', 'E2E Ev Banka', B))
          t.objectStore('categories').put(cat('e2e-cat-a', A))
          t.objectStore('categories').put(cat('e2e-cat-b', B))
          const s = t.objectStore('transactions')
          s.put(tx('e2e-inc', 'income', 40000, 'e2e-acc-a', A, 'E2E Maaş'))
          s.put(tx('e2e-m-a', 'expense', 1000, 'e2e-acc-a', A, 'E2E Market A', { categoryId: 'e2e-cat-a' }))
          s.put(tx('e2e-m-b', 'expense', 500, 'e2e-acc-b', B, 'E2E Market B', { categoryId: 'e2e-cat-b' }))
          s.put(tx('e2e-x-out', 'expense', 15000, 'e2e-acc-a', A, 'Ev alanına aktarım', { workspaceTransferId: 'e2e-link', peerWorkspaceId: B }))
          s.put(tx('e2e-x-in', 'income', 15000, 'e2e-acc-b', B, 'Genel alanından aktarım', { workspaceTransferId: 'e2e-link', peerWorkspaceId: A }))
          t.oncomplete = res; t.onerror = rej
        })
      }, today)
      await page.goto('/reports')
      await page.waitForTimeout(1500)

      // Alan menüsünden "Tüm alanlar"
      await page.getByRole('button', { name: 'Çalışma alanını değiştir' }).filter({ visible: true }).first().click()
      await page.getByRole('button', { name: /Tüm alanlar/ }).filter({ visible: true }).click()
      const banner = page.getByRole('status').filter({ hasText: 'alan birleşik, salt okunur' })
      await expect(banner).toBeVisible()
      await expect(banner).toContainText('2 alan birleşik')

      // Gelir 40.000; gider yalnız market: 1.000 + 500 (15.000'lik transfer sayılmaz)
      const main = page.locator('[data-content-area]')
      await expect(main.getByText(/1\.500/).first()).toBeVisible()
      await expect(main.getByText(/16\.500/)).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/all-ws-reports-${name}.png`, fullPage: true })

      // İşlemler: transfer tek satır, ekleme düğmesi yok
      await page.goto('/transactions')
      const row = (t: string) => page.getByText(t, { exact: true }).filter({ visible: true })
      await expect(row('E2E Market B')).toHaveCount(1)
      await expect(row('Ev alanına aktarım')).toHaveCount(1)
      await expect(row('Genel alanından aktarım')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^\+?\s*Ekle$|İşlem ekle/ }).filter({ visible: true })).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/all-ws-transactions-${name}.png` })

      // Bütçeler alan başına
      await page.goto('/budgets')
      await expect(page.getByText('Bütçeler alan başına tutulur')).toBeVisible()

      // Sayfa yenilense de seçim kalır; şeritten önceki alana dönülür
      await page.reload()
      await expect(banner).toBeVisible()
      await banner.getByRole('button', { name: /alanına dön/ }).click()
      await expect(banner).toHaveCount(0)

      // Telefonda yatay kayma yok
      if (name === 'telefon') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect(overflow).toBeLessThanOrEqual(0)
      }
    })
  })
}
