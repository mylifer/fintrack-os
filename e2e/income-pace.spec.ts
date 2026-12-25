import { test, expect, openApp } from './helpers'
import type { Page } from '@playwright/test'

/* Tahmin sayfası: gelirine göre harcama hızı (24 Ara 2026). Tarih sabittir:
   15 Aralık; 62.000 gelir, 18.000 kira + 15 × 1.500 harcama → ay sonu 64.500. */

async function seed(page: Page, day: string) {
  await page.clock.setFixedTime(new Date(`${day}T14:00:00+03:00`))
  await openApp(page)
  await page.evaluate(async last => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const ts = '2026-12-01T06:00:00Z'
    const acc = { id: crypto.randomUUID(), name: 'E2E Vadesiz', type: 'checking', currency: 'TRY', balance: 90000, initialBalance: 90000, color: '#0f766e', isArchived: false, createdAt: ts }
    const tx = (d: number, amount: number, description: string, type = 'expense') => ({
      id: crypto.randomUUID(), type, amount, amountTry: amount, currency: 'TRY', accountId: acc.id, description,
      date: `2026-12-${String(d).padStart(2, '0')}`, tags: [], createdAt: ts, updatedAt: ts, isInstallment: false,
    })
    const rec = { id: crypto.randomUUID(), name: 'Site aidatı', description: 'Site aidatı', type: 'expense', amount: 1850, currency: 'TRY', accountId: acc.id, frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2027-01-05', isActive: true, createdAt: ts, updatedAt: ts }
    const rows = [tx(1, 62000, 'Maaş', 'income'), tx(1, 18000, 'Kira')]
    for (let d = 1; d <= last; d++) rows.push(tx(d, 1500, 'Market'))
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'transactions', 'recurringTransactions'], 'readwrite')
      t.objectStore('accounts').put(acc)
      t.objectStore('recurringTransactions').put(rec)
      rows.forEach(r => t.objectStore('transactions').put(r))
      t.oncomplete = res; t.onerror = rej
    })
  }, Number(day.slice(8)))
  await page.goto('/forecast')
}

for (const [name, viewport] of [['1440', { width: 1440, height: 1000 }], ['390', { width: 390, height: 844 }]] as const) {
  test.describe(`${name} px`, () => {
    test.use({ viewport })
    test('ay sonu tahmini, günlük sınır ve gün gün toplam', async ({ page }) => {
      await seed(page, '2026-12-15')
      const card = page.getByTestId('income-pace')
      await expect(card).toContainText('Bu hızla gelirini ₺2.500 aşarsın')
      await expect(card).toContainText('Bugün ₺40.500')
      await expect(card).toContainText('Aralık · 15/31 gün')
      // Bilgisayarda Bakiye Projeksiyonu ile yan yana ve eşit; telefonda altında
      const a = (await page.getByTestId('forecast-projection').boundingBox())!
      const c = (await card.boundingBox())!
      if (viewport.width > 1000) {
        expect(Math.abs(a.width - c.width)).toBeLessThan(2)
        expect(Math.abs(a.y - c.y)).toBeLessThan(2)
        expect(Math.abs(a.height - c.height)).toBeLessThan(2)
        expect(c.x).toBeGreaterThan(a.x + a.width)
      } else expect(c.y).toBeGreaterThan(a.y + a.height)
      await card.scrollIntoViewIfNeeded()
      await expect(card).toContainText('≈ ₺64.500')
      await expect(card).toContainText('Kalan 16 günde günlük ₺1.344 sınırını geçmezsen')

      const svg = card.locator('svg')
      const b = (await svg.boundingBox())!
      const tip = page.getByTestId('income-pace-tip')
      for (const f of [0.02, 0.5, 0.99]) {
        await page.mouse.move(b.x + b.width * f, b.y + 100)
        const t = (await tip.boundingBox())!
        expect(t.x).toBeGreaterThanOrEqual(0)
        expect(t.x + t.width).toBeLessThanOrEqual(viewport.width)
      }
      await expect(tip).toContainText('31 Aralık · ≈ ₺64.500')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/income-pace-${name}.png` })
      // Öbür görünümlerde yok
      await page.getByRole('button', { name: 'Takvim', exact: true }).click()
      await expect(page.getByTestId('forecast-projection')).toHaveCount(0)
      await expect(card).toHaveCount(0)
    })
  })
}

test('ilk haftada tahmin yok; Ana Sayfa düzeni değişmedi', async ({ page }) => {
  await seed(page, '2026-12-04')
  const card = page.getByTestId('income-pace')
  await expect(card).toContainText('Bu ay gelirinden ₺38.000 kaldı')
  await expect(card).toContainText("Ay sonu tahmini ayın 8'inde başlar")
  await expect(card).not.toContainText('≈')
  if (process.env.SHOT_DIR) await card.screenshot({ path: `${process.env.SHOT_DIR}/income-pace-ilk.png` })
  await page.goto('/dashboard')
  await expect(page.getByText('Nakit Akışı').first()).toBeVisible()
  await expect(page.getByTestId('income-pace')).toHaveCount(0)
})
