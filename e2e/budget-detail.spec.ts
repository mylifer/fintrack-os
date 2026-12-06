import { test, expect, openApp, createAccount, iso } from './helpers'

/* Bütçe detayı kategori detayıyla aynı özet düzeninde (kullanıcı, Ara 2026:
   tutarlı UX): büyük rakam + limit, döküm, 12 aylık grafik; düzenle düğmesi
   başlıkta. Grafikte bir aya tıklamak o ayı seçer. */
test.use({ viewport: { width: 1440, height: 1000 } })

test('bütçe detayı: ortak özet, aylık grafik ve ay seçimi', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const now = new Date()
  const thisMonth = iso(new Date(now.getFullYear(), now.getMonth(), 1))
  const prevMonth = iso(new Date(now.getFullYear(), now.getMonth() - 1, 15))
  const bid = await page.evaluate(async ({ thisMonth, prevMonth }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const ws = acc.workspaceId
    const cat = { id: crypto.randomUUID(), name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws }
    const budget = { id: crypto.randomUUID(), categoryId: cat.id, categoryName: cat.name, amount: 1000, period: 'monthly', rollover: false, alertThreshold: 80, workspaceId: ws }
    const tx = (amount: number, description: string, date: string) => ({
      id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId: cat.id, description,
      date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction(['categories', 'budgets', 'transactions'], 'readwrite')
      t.objectStore('categories').put(cat)
      t.objectStore('budgets').put(budget)
      for (const r of [tx(400, 'Bu ay alışveriş', thisMonth), tx(1500, 'Geçen ay büyük alışveriş', prevMonth)]) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    return budget.id
  }, { thisMonth, prevMonth })

  await page.reload()
  await page.goto(`/budgets/${bid}`)
  const stats = page.getByTestId('budget-stats')
  await expect(stats).toContainText('E2E Market')
  await expect(stats).toContainText('harcaması')
  await expect(stats).toContainText('400,00')
  await expect(stats).toContainText('Aylık limit')
  await expect(stats).toContainText('Kalan')
  await expect(stats).toContainText('600,00')
  await expect(stats).toContainText('1 / 12')        // geçen ay limit aşıldı
  await expect(page.getByText('Aylık harcama · kesik çizgi limit')).toBeVisible()
  await page.waitForTimeout(1500)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/budget-detail.png` })

  // Grafikte geçen aya tıkla → o ay seçilir, aşım gösterilir
  const chart = page.getByRole('img', { name: 'Son 12 ay bütçe harcaması grafiği' })
  const box = (await chart.boundingBox())!
  // 12 nokta: sondan ikinci nokta ≈ genişliğin 10/11'i (sağdaki eksen payı hariç)
  const plotW = box.width - 48 - 16
  const px = box.x + 4 + 8 + plotW * (10 / 11), py = box.y + box.height / 2
  await page.mouse.move(px, py)
  await page.mouse.move(px + 1, py)
  await page.mouse.click(px + 1, py)
  await expect(stats).toContainText('Aşım')
  await expect(stats).toContainText('1.500,00')

  // Düzenle düğmesi başlıkta; Esc pencereyi kapatır
  await page.getByRole('button', { name: 'Bütçeyi düzenle' }).click()
  const modal = page.getByRole('dialog')
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()

  if (process.env.SHOT_DIR) {
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.screenshot({ path: `${process.env.SHOT_DIR}/budget-detail-dark.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(800)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/budget-detail-mobile.png` })
  }
})
