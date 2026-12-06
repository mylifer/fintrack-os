import { test, expect, openApp, createAccount, iso, addMonths } from './helpers'

/* Tahmin: aralığa giren taksitler ayrı kutuda, alım alım. 6 aylık ufukta
   Teknosa'nın 3 taksidi aralıkta, 2'si sonrasında; geçmiş taksit sayılmaz. */
test.use({ viewport: { width: 1440, height: 1000 } })

test('tahmin: aralıktaki taksitler alım alım listelenir', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const now = new Date()
  // Teknosa 6 × 1.000: 1. taksit geçen ay, 2–6 önümüzdeki 1., 2., 3., 7., 8. aylar
  const offsets = [-1, 1, 2, 3, 7, 8]
  const tek = offsets.map((m, i) => ({ date: iso(addMonths(now, m)), i: i + 1 }))
  const ikea = [1, 2].map(i => ({ date: iso(addMonths(now, i)), i }))
  await page.evaluate(async ({ tek, ikea }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const ts = new Date().toISOString()
    const mk = (name: string, group: string, total: number, amount: number) => ({ date, i }: { date: string; i: number }) => ({
      id: crypto.randomUUID(), type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: acc.id,
      description: `${name} (${i}/${total})`, date, isInstallment: true, installGroupId: group, installTotal: total, installIndex: i,
      createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
    })
    const rows = [...tek.map(mk('Teknosa', 'g-tek', 6, 1000)), ...ikea.map(mk('IKEA', 'g-ikea', 2, 750.5))]
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, { tek, ikea })

  await page.goto('/forecast')
  await page.getByRole('button', { name: '6 Ay', exact: true }).click()
  const card = page.getByTestId('forecast-installments')
  await expect(card).toBeVisible()
  await expect(card).toContainText('2 alım')
  await expect(card).toContainText('₺4.501,00')
  const rows = card.getByTestId('forecast-installment')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Teknosa')
  await expect(rows.first()).toContainText('taksit 2–4 / 6')
  await expect(rows.first()).toContainText('3 × ₺1.000,00')
  await expect(rows.first()).toContainText('Aralıktan sonra 2 taksit daha: ₺2.000,00')
  await expect(rows.nth(1)).toContainText('IKEA')
  await expect(rows.nth(1)).toContainText('₺1.501,00')
  // Düzen (Ara 2026, sayfa çok uzundu): bakiye + toplamlar tek kartta;
  // geniş ekranda taksitler yaklaşan işlemlerin YANINDA (sağ sütun), altında değil
  const summary = page.getByTestId('forecast-summary')
  await expect(summary).toContainText('Toplam gelir')
  await expect(summary).toContainText('Net')
  const upcoming = await page.getByTestId('forecast-upcoming').boundingBox()
  const inst = await card.boundingBox()
  expect(inst!.x).toBeGreaterThan(upcoming!.x + upcoming!.width - 1)
  expect(inst!.y).toBeLessThan(upcoming!.y + upcoming!.height)
  await card.scrollIntoViewIfNeeded()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/forecast-inst.png` })

  // 12 ayda bütün taksitler aralıkta
  await page.getByRole('button', { name: '12 Ay', exact: true }).click()
  await expect(card).toContainText('₺6.501,00')
  await expect(rows.first()).not.toContainText('Aralıktan sonra')

  // Ay ay yük yana kaydırmadan görünür (kullanıcı, Ara 2026): kartta ve ay
  // listesinde yatay taşma yok — geniş ekranda da telefonda da
  await expect(card.getByTestId('forecast-installment-months')).toBeVisible()
  const noOverflow = () => card.evaluate(el => [el, ...el.querySelectorAll('*')]
    .every(e => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).overflowX === 'visible'))
  expect(await noOverflow()).toBe(true)
  await card.scrollIntoViewIfNeeded()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/forecast-inst-12.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await card.scrollIntoViewIfNeeded()
  expect(await noOverflow()).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/forecast-inst-mobile.png` })
})
