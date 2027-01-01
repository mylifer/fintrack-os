import type { Page, Locator } from '@playwright/test'
import { test, expect, openApp, createAccount, iso } from './helpers'

/* Raporlar → kategoriye tıklayınca işlemleri pencerede açılır, sütun
   başlıklarına tıklayınca sıralanır (kullanıcı talebi, 19 Ara 2026). */

async function seed(page: Page) {
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const now = new Date()
  // Geçen ay: bu ayın günleri ayın 1'inde aynı güne düşüp tarih sırasını bozuyordu
  const d = (day: number) => iso(new Date(now.getFullYear(), now.getMonth() - 1, day))
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const ws = acc.workspaceId
    const market = { id: crypto.randomUUID(), name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws }
    const rows = [
      ['Bakkal', 250, dates[0]],
      ['Carrefour', 900, dates[1]],
      ['Asya Gıda', 40, dates[2]],
    ].map(([description, amount, date]) => ({
      id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId: market.id,
      description, date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    }))
    await new Promise((res, rej) => {
      const t = db.transaction(['categories', 'transactions'], 'readwrite')
      t.objectStore('categories').put(market)
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, [d(3), d(1), d(2)])
  await page.goto('/reports')
  await page.getByTitle('Önceki dönem').click()
}

/** Penceredeki açıklamaların ekrandaki sırası. */
async function order(dialog: Locator) {
  const names = ['Bakkal', 'Carrefour', 'Asya Gıda']
  const list = dialog.getByTestId('drilldown-list')
  const ys = await Promise.all(names.map(async n => (await list.getByText(n, { exact: true }).first().boundingBox())!.y))
  return names.map((n, i) => [n, ys[i]] as const).sort((a, b) => a[1] - b[1]).map(([n]) => n)
}

async function openDrilldown(page: Page) {
  // Sayfa veriyi yüklerken seçim sıfırlanabiliyor: pencere açılana dek tekrar dene.
  const legend = page.getByRole('button', { name: /E2E Market.*%/ }).first()
  const dialog = page.getByTestId('category-drilldown')
  await expect(async () => {
    if (!(await dialog.isVisible())) await legend.click()
    await expect(dialog).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(dialog.getByRole('heading', { name: 'E2E Market' })).toBeVisible()
  await expect(dialog).toContainText('3 işlem')
  return dialog
}

test.describe('bilgisayar', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })
  test('kategori penceresi açılır, başlıktan sıralanır, Esc ile kapanır', async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    await seed(page)
    const dialog = await openDrilldown(page)

    // Özet (seçim C): işlem sayısı, ortalama, en büyük, son 6 ay
    const summary = dialog.getByTestId('drilldown-summary')
    await expect(summary).toContainText('İşlem3')
    await expect(summary).toContainText('Ortalama₺396,67')
    await expect(summary).toContainText('En büyük₺900,00Carrefour')
    await expect(summary).toContainText('Son 6 ay')

    // Varsayılan: yeni tarih önce
    await expect.poll(() => order(dialog)).toEqual(['Bakkal', 'Asya Gıda', 'Carrefour'])

    const amount = dialog.getByRole('button', { name: 'Tutar' })
    await amount.click()
    await expect.poll(() => order(dialog)).toEqual(['Carrefour', 'Bakkal', 'Asya Gıda'])
    await amount.click()
    await expect.poll(() => order(dialog)).toEqual(['Asya Gıda', 'Bakkal', 'Carrefour'])

    await dialog.getByRole('button', { name: 'Açıklama' }).click()
    await expect.poll(() => order(dialog)).toEqual(['Asya Gıda', 'Bakkal', 'Carrefour'])
    await dialog.getByRole('button', { name: 'Açıklama' }).click()
    await expect.poll(() => order(dialog)).toEqual(['Carrefour', 'Bakkal', 'Asya Gıda'])

    await dialog.getByRole('button', { name: 'Tarih' }).click()
    await expect.poll(() => order(dialog)).toEqual(['Bakkal', 'Asya Gıda', 'Carrefour'])
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/drilldown-1440.png` })

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('pencere sığar, sıralama düğmeleri çalışır', async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    await seed(page)
    const dialog = await openDrilldown(page)
    // Telefonda özetin yalnız ilk iki kartı
    const summary = dialog.getByTestId('drilldown-summary')
    await expect(summary.getByText('Ortalama')).toBeVisible()
    await expect(summary.getByText('En büyük')).toBeHidden()
    await expect(summary.getByText('Son 6 ay')).toBeHidden()
    await dialog.getByRole('button', { name: 'Tutar' }).click()
    await expect.poll(() => order(dialog)).toEqual(['Carrefour', 'Bakkal', 'Asya Gıda'])
    const box = (await dialog.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/drilldown-390.png` })
    await dialog.getByRole('button', { name: 'Kapat' }).click()
    await expect(dialog).toHaveCount(0)
  })
})
