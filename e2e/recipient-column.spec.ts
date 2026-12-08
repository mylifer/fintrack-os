import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* İşlem listesinin varsayılan (ekstre) görünümünde "Alıcı" sütunu var:
   alıcılı satırda alıcının adı (alıcı sayfasına bağlantı), alıcısız
   satırda "—". Telefonda alıcı satırın alt bilgisinde görünür. */

test('işlem listesinde alıcı görünür', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '10000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const date = iso(addDays(new Date(), -2))
  await page.evaluate(async (date) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const pid = crypto.randomUUID()
    await new Promise((res, rej) => {
      const t = db.transaction(['people', 'transactions'], 'readwrite')
      t.objectStore('people').put({ id: pid, name: 'Kasap Ali', role: 'recipient', createdAt: ts, workspaceId: acc.workspaceId })
      const tx = (description: string, recipientId?: string) => ({
        id: crypto.randomUUID(), type: 'expense', amount: 250, currency: 'TRY', accountId: acc.id, description,
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false, recipientId,
      })
      t.objectStore('transactions').put(tx('Et alisverisi', pid))
      t.objectStore('transactions').put(tx('Nakit cekim'))
      t.oncomplete = res; t.onerror = rej
    })
  }, date)
  await page.reload()

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/transactions')
  await expect(page.getByText('Alıcı', { exact: true }).first()).toBeVisible()
  const link = page.locator('a[href^="/alicilar/"]', { hasText: 'Kasap Ali' }).first()
  await expect(link).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recipient-1440.png` })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/transactions')
  await expect(page.locator('text=Kasap Ali >> visible=true').first()).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recipient-390.png` })
})
