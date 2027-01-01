import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount, iso } from './helpers'

/* Raporlar → "Harcaman neden değişti?" kategori hikâyeleri (kullanıcı seçimi F,
   Ara 2026): en çok değişen 3 kategori, kaç kez + bir seferde ortalama. */

async function seed(page: Page) {
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const now = new Date()
  const cur = iso(new Date(now.getFullYear(), now.getMonth(), 1))
  // Ayın 1'i: süren ay, geçen ayın aynı gününe kadarıyla kıyaslanır
  const prev = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1))
  await page.evaluate(async ({ cur, prev }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const ws = acc.workspaceId
    const cat = (name: string, color: string) => ({ id: crypto.randomUUID(), name, icon: '🛒', color, scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws })
    const market = cat('E2E Market', '#16a34a'), resto = cat('E2E Restoran', '#f97316'), ulasim = cat('E2E Ulaşım', '#2563eb')
    const rows: Record<string, unknown>[] = []
    const add = (n: number, amount: number, date: string, c: { id: string; name: string }) => {
      for (let i = 0; i < n; i++) rows.push({
        id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId: c.id,
        description: `${c.name} ${i}`, date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
      })
    }
    add(14, 310, prev, market); add(19, 355, cur, market)
    add(6, 520, prev, resto); add(8, 552.5, cur, resto)
    add(22, 95, prev, ulasim); add(15, 93, cur, ulasim)
    await new Promise((res, rej) => {
      const t = db.transaction(['categories', 'transactions'], 'readwrite')
      for (const c of [market, resto, ulasim]) t.objectStore('categories').put(c)
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, { cur, prev })
  // Tek tam gidiş yeterli (veriyi IndexedDB'den yeniden okur); reload + goto
  // art arda yapılınca derleme sırasında ikinci gidiş iptal olabiliyordu
  await page.goto('/reports')
}

test.describe('bilgisayar', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })
  test('en çok değişen 3 kategori, sebep ve ortalama', async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    await seed(page)
    const card = page.getByTestId('category-stories')
    await expect(card).toContainText('fazla harcadın')
    const stories = card.getByTestId('category-story')
    await expect(stories).toHaveCount(3)
    await expect(stories.nth(0)).toContainText('E2E Market')
    await expect(stories.nth(0)).toContainText('5 kez daha sık harcadın')
    await expect(stories.nth(0)).toContainText('14')
    await expect(stories.nth(0)).toContainText('19')
    await expect(stories.nth(1)).toContainText('E2E Restoran')
    await expect(stories.nth(2)).toContainText('E2E Ulaşım')
    await expect(stories.nth(2)).toContainText('7 kez daha az harcadın')
    if (process.env.SHOT_DIR) await card.screenshot({ path: `${process.env.SHOT_DIR}/stories-1440.png` })

    // Gelişmiş Analiz'de "Geçen yıl" seçilince kart da geçen yılla kıyaslar:
    // geçen yıl veri yok → kart gizlenir
    await page.getByRole('button', { name: 'Geçen yıl', exact: true }).click()
    await expect(card).toHaveCount(0)
  })
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('ilk 2 kart görünür, üçüncüsü düğmeyle açılır; yatay kayma yok', async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    await seed(page)
    const card = page.getByTestId('category-stories')
    const stories = card.getByTestId('category-story')
    await expect(stories.nth(0)).toBeVisible()
    await expect(stories.nth(1)).toBeVisible()
    await expect(stories.nth(2)).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    if (process.env.SHOT_DIR) await card.screenshot({ path: `${process.env.SHOT_DIR}/stories-390.png` })
    await card.getByRole('button', { name: 'Diğer değişimi göster' }).click()
    await expect(stories.nth(2)).toBeVisible()
  })
})
