import { test, expect, openApp, createAccount } from './helpers'

/* Ayarlar → İşlemleri dışa aktar: tarih aralığı (18 Ara 2026). Takvim yok;
   hazır seçenekler (Bu ay, Geçen ay…) ve "Özel" için iki ay listesi. Sayı
   seçimle değişir, indirilen dosyanın adı aralığı taşır. */
test('dışa aktarma: hazır aralık ve özel ay aralığı', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  // Bu ay 1, geçen ay 1, iki yıl önce 1 işlem
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const p2 = (n: number) => String(n).padStart(2, '0')
    const now = new Date()
    const day = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
    const dates = [day(now), day(new Date(now.getFullYear(), now.getMonth() - 1, 15)), day(new Date(now.getFullYear() - 2, 5, 10))]
    const ts = now.toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      dates.forEach((date, i) => t.objectStore('transactions').put({
        id: `e2e-exp-${i}`, type: 'expense', amount: 100 + i, currency: 'TRY', accountId: acc.id, description: `Aralık testi ${i}`,
        date, tags: [], isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  })
  await page.reload()
  await page.goto('/settings#veri-yonetimi')
  await page.waitForTimeout(1500)

  const row = page.locator('#ayar-disa-aktar')
  const ranges = row.getByRole('group', { name: 'Tarih aralığı' })
  await expect(row).toContainText('3 işlem')

  await ranges.getByRole('button', { name: 'Bu ay' }).click()
  await expect(ranges.getByRole('button', { name: 'Bu ay' })).toHaveAttribute('aria-pressed', 'true')
  await expect(row).toContainText('1 işlem')
  await expect(page.getByTestId('export-range-summary')).toBeVisible()

  await ranges.getByRole('button', { name: 'Geçen ay' }).click()
  await expect(row).toContainText('1 işlem')

  // Özel: işlemi olan aylar listelenir; en eski ay seçilince üçü de girer
  await ranges.getByRole('button', { name: 'Özel' }).click()
  const from = row.locator('[id="başlangıç-ayı"]')
  await from.click()
  await page.getByRole('option').last().click()
  await expect(row).toContainText('3 işlem')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/export-range.png` })

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('button', { name: /CSV İndir/ }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^tum-islemler-\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.csv$/)

  await ranges.getByRole('button', { name: 'Tümü' }).click()
  await expect(row).toContainText('3 işlem')
  await expect(page.getByTestId('export-range-summary')).toHaveCount(0)
})
