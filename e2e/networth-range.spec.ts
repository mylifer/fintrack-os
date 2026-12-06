import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Ana Sayfa net varlık grafiğinde "3 Aylık" aralığı (kullanıcı talebi, Ara 2026). */
test('net varlık grafiğinde 3 Aylık aralığı', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '10000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  // Grafik için birkaç günlük geçmiş: 200, 60 ve 10 gün önce birer gider
  const dates = [-200, -60, -10].map(n => iso(addDays(new Date(), n)))
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      dates.forEach((date, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 500 * (i + 1), currency: 'TRY', accountId: acc.id, description: `Gider ${i}`,
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, dates)
  await page.reload()
  await page.goto('/dashboard')
  const btn = page.getByRole('button', { name: '3 Aylık', exact: true })
  await expect(btn).toBeVisible()
  await btn.click()
  await expect(btn).toHaveClass(/bg-primary/)
  await expect(page.getByText('son 3 ayda').first()).toBeVisible()
  if (process.env.SHOT_DIR) { await page.waitForTimeout(1200); await page.screenshot({ path: `${process.env.SHOT_DIR}/networth-3m.png` }) }
})
