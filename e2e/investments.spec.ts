import { test, expect, openApp, addDays, iso } from './helpers'
import type { Page } from '@playwright/test'

/* Dış fiyat servislerine bağlı kalmadan: birim fiyat elle girilir. Geriye
   tarihli satışın kârı satış ANINDAKİ ortalama maliyetle hesaplanmalı (#7). */

async function trade(page: Page, kind: 'Al' | 'Sat', qty: string, price: string, date: string) {
  await page.getByRole('button', { name: kind, exact: true }).first().click()
  const m = page.getByRole('dialog', { name: /Yatırım İşlemi|İşlemi Düzenle/ })
  if (kind === 'Sat') await m.getByRole('button', { name: 'Sat', exact: true }).first().click()
  await m.locator('input[type=date]').fill(date)
  await m.locator('input[type=number]').first().fill(qty)
  // Geçmiş fiyat isteği (varsa) bitsin, sonra fiyatı elle yaz
  await expect(m.getByText('Fiyat yükleniyor...')).toHaveCount(0)
  await m.locator('input[type=number]').nth(1).fill(price)
  await m.getByRole('button', { name: kind, exact: true }).last().click()
  await expect(m).toHaveCount(0)
}

test('al/sat penceresi: dialog rolü, Esc ve X kapatır, odak geri döner', async ({ page }) => {
  await openApp(page)
  await page.goto('/investments')
  const opener = page.getByRole('button', { name: 'Al', exact: true }).first()
  await opener.click()
  const m = page.getByRole('dialog', { name: 'Yatırım İşlemi' })
  await expect(m).toBeVisible()
  // Esc kapatır, odak açan düğmeye döner
  await page.keyboard.press('Escape')
  await expect(m).toHaveCount(0)
  await expect(opener).toBeFocused()
  // X de kapatır
  await opener.click()
  await expect(m).toBeVisible()
  await m.getByRole('button', { name: 'Kapat' }).click()
  await expect(m).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('altın: geriye tarihli satışta gerçekleşen K/Z ve getiri paneli', async ({ page }) => {
  await openApp(page)
  await page.goto('/investments')
  const d = (n: number) => iso(addDays(new Date(), -n))
  await trade(page, 'Al', '10', '1000', d(90))
  await trade(page, 'Al', '10', '3000', d(30))
  // Sonradan girilen ama 60 gün önceye tarihli satış: maliyet 1000 (sonraki alım sayılmaz)
  await trade(page, 'Sat', '5', '1500', d(60))

  const panel = page.locator('div.rounded-xl', { has: page.getByText('Getiri', { exact: true }) }).last()
  await expect(panel).toContainText('+₺2.500,00')
})

/* Fiyat grafiğinin tooltip'i kartın/tablonun dışına çizilir: kapanan pozisyon
   satırında grafikten uzun kutu alttan kesiliyordu (kullanıcı, Ara 2026). */
test('kapanan pozisyon grafiği: tooltip kesilmez, pencere içinde kalır', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // Geçmiş fiyat servisi yerine sabit seri (dış servis yok)
  await page.route('**/api/prices/history**', route => {
    const pts = Array.from({ length: 120 }, (_, i) => ({ date: iso(addDays(new Date(), -119 + i)), price: 2000 + i * 5 }))
    return route.fulfill({ json: pts })
  })
  await openApp(page)
  await page.goto('/investments')
  const d = (n: number) => iso(addDays(new Date(), -n))
  await trade(page, 'Al', '10', '2100', d(90))
  await trade(page, 'Sat', '10', '2400', d(30))

  const closed = page.locator('div.rounded-xl', { has: page.getByText('Kapanan Pozisyonlar', { exact: true }) }).first()
  await closed.locator('tbody tr').first().click()
  const chart = closed.locator('svg.recharts-surface').first()
  await expect(chart).toBeVisible()
  await chart.scrollIntoViewIfNeeded()
  // Grafiği pencerenin altına yaklaştır: kutu aşağı doğru taşmaya zorlansın
  await page.evaluate(() => {
    const svg = document.querySelectorAll('svg.recharts-surface')[0]
    const r = svg.getBoundingClientRect()
    document.querySelector('.overflow-auto')?.scrollBy(0, r.bottom - window.innerHeight + 20)
  })
  const b = (await chart.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height / 2)
  await page.mouse.move(b.x + b.width * 0.85, b.y + b.height * 0.6, { steps: 5 })
  const tip = page.getByTestId('portal-tooltip')
  await expect(tip).toBeVisible()
  await page.waitForTimeout(200)
  const r = (await tip.boundingBox())!
  expect(r.y).toBeGreaterThanOrEqual(0)
  expect(r.y + r.height).toBeLessThanOrEqual(900)
  expect(r.x + r.width).toBeLessThanOrEqual(1440)
  // Kutu içeriği tam: K/Z satırları dahil son satır görünür
  await expect(tip).toContainText('Portföy')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/inv-tip.png` })
  // İmleç grafikten çıkınca kutu kaybolur
  await page.mouse.move(5, 5)
  await expect(tip).toHaveCount(0)
})
