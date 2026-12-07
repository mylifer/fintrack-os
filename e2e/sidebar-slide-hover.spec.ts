import { test, expect, openApp } from './helpers'

/* Kenar çubuğunda kayan hover kutusu (kullanıcı seçimi B, Ara 2026): tek bir
   kutu fare altındaki satıra kayar, menüden çıkınca söner. */
test.use({ viewport: { width: 1440, height: 900 } })

test('kenar çubuğu: hover kutusu satırdan satıra kayar', async ({ page }) => {
  await openApp(page)
  await page.goto('/dashboard')
  const nav = page.locator('aside nav').first()
  const box = nav.getByTestId('sidebar-slide')
  const rowA = nav.locator('[data-slide-row]').nth(1)
  const rowB = nav.locator('[data-slide-row]').nth(4)
  const a = (await rowA.boundingBox())!, b = (await rowB.boundingBox())!

  await page.mouse.move(a.x + 40, a.y + a.height / 2)
  await expect.poll(() => box.evaluate(e => getComputedStyle(e).opacity)).toBe('1')
  const atA = (await box.boundingBox())!
  expect(Math.abs(atA.y - a.y)).toBeLessThan(2)
  expect(Math.abs(atA.height - a.height)).toBeLessThan(2)

  // Öbür satıra geç: kutu aradan geçerek kayar (anında atlamaz)
  await page.mouse.move(b.x + 40, b.y + b.height / 2)
  await page.waitForTimeout(60)
  const mid = (await box.boundingBox())!
  expect(mid.y).toBeGreaterThan(a.y + 2)
  expect(mid.y).toBeLessThan(b.y - 2)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/slide-mid.png`, clip: { x: 0, y: 0, width: 300, height: 520 } })
  await expect.poll(async () => Math.abs((await box.boundingBox())!.y - b.y)).toBeLessThan(2)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/slide-end.png`, clip: { x: 0, y: 0, width: 300, height: 520 } })

  // Menüden çıkınca söner
  await page.mouse.move(800, 400)
  await expect.poll(() => box.evaluate(e => getComputedStyle(e).opacity)).toBe('0')
})
