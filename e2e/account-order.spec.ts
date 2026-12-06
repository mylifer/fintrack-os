import { test, expect, openApp, createAccount } from './helpers'

/* Hesaplar açılır panelinde hesapların sırası sürükle-bırakla değişir ve
   sayfa yenilense de kalır (bu tarayıcıda saklanır). */
test.use({ viewport: { width: 1440, height: 1000 } })

test('hesaplar panelinde sürükle-bırak ile sıralama', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  for (const name of ['Alfa Banka', 'Beta Banka', 'Gama Banka']) {
    const dlg = await createAccount(page, name)
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
  }
  await page.goto('/dashboard')
  await page.locator('aside').getByRole('link', { name: 'Hesaplar' }).first().click()
  await expect(page).toHaveURL(/\/accounts$/)
  await page.mouse.move(700, 500)
  const rows = page.locator('#sidebar-flyout [data-testid="sidebar-account"]')
  const names = () => rows.evaluateAll(els => els.map(e => (e.textContent ?? '').split('₺')[0].trim()))
  await expect.poll(names).toHaveLength(3)
  const before = await names()

  // Sonuncuyu en üstün üst yarısına bırak → en başa geçer
  const last = before[2]
  await rows.nth(2).dragTo(rows.nth(0), { targetPosition: { x: 40, y: 6 } })
  await expect.poll(names).toEqual([last, before[0], before[1]])
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/account-order.png` })

  // Yenileyince sıra korunur
  await page.reload()
  await page.locator('aside').getByRole('link', { name: 'Hesaplar' }).first().click()
  await page.mouse.move(700, 500)
  await expect.poll(names).toEqual([last, before[0], before[1]])

  // Hesaplar sayfası ve favoriler de aynı sırayı izler (adlar baş harf avatarı
  // olmadan karşılaştırılır)
  const bare = (n: string) => n.match(/(Alfa|Beta|Gama) Banka/)?.[0]
  const order = [last, before[0], before[1]].map(bare)
  await page.keyboard.press('Escape')
  const pageNames = () => page.evaluate(() => [...document.querySelectorAll('span')]
    .filter(e => !e.closest('aside') && !e.closest('#sidebar-flyout') && /^(Alfa|Beta|Gama) Banka$/.test((e.textContent ?? '').trim()))
    .map(e => (e.textContent ?? '').trim()))
  await expect.poll(pageNames).toEqual(order)
  const favNames = () => page.evaluate(() => [...document.querySelectorAll('aside a[href^="/accounts/"]')]
    .filter(e => !e.closest('#sidebar-flyout'))
    .map(e => (e.textContent ?? '').match(/(Alfa|Beta|Gama) Banka/)?.[0]).filter(Boolean))
  await expect.poll(favNames).toEqual(order)
})
