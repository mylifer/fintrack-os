import { test, expect, openApp, createAccount, iso } from './helpers'

/* Kart ödemesi (Ara 2026):
   · Ödeme Takibi, günü girilmemiş kartta kesim gününden son ödeme günü önerir;
     tek dokunuşla kaydedilir (kendiliğinden yazılmaz).
   · Kart detayında ödenmemiş son ekstre sayfada görünür; "Bu ekstreyi öde"
     Ödeme Takibi'nin ödeme penceresini açar. */
test('kart: önerilen son ödeme günü, kart sayfasında ödeme kartı ve Bu ekstreyi öde', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  // Geçen ayın 15'inde bir harcama: kesim her ayın 1'i → son ekstreye düşer
  const now = new Date()
  // (ayın 1'inde bu ayın kesimi henüz kapanmamıştır, son ekstre bir önceki)
  const spent = iso(new Date(now.getFullYear(), now.getMonth() - (now.getDate() === 1 ? 2 : 1), 15))
  const accId = await page.evaluate(async (date) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 1234.5, currency: 'TRY', accountId: acc.id, description: 'Kart Harcamasi',
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      })
      t.oncomplete = res; t.onerror = rej
    })
    return acc.id
  }, spent)
  await page.reload()
  await page.waitForTimeout(1500)

  // Gün girilmeden kart sayfası günü girmeye yönlendirir
  await page.goto(`/accounts/${accId}`)
  const due = page.getByTestId('card-due')
  await expect(due).toContainText('₺1.234,50')
  await expect(due.getByRole('link', { name: 'Son ödeme gününü gir' })).toBeVisible()

  await page.goto('/payments')
  const suggest = page.getByTestId('due-suggest')
  await expect(suggest).toHaveText('Kesim 1 → her ayın 11. günü · Kaydet')
  await suggest.click()
  await expect(page.getByTestId('due-suggest')).toHaveCount(0)
  await expect(page.getByText(/kartın son ödeme günü girilmedi/)).toHaveCount(0)

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/accounts/${accId}`)
    await expect(due).toContainText('Son ödeme')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/card-due-${width}.png` })
    await due.getByRole('link', { name: 'Bu ekstreyi öde' }).click()
    const pay = page.getByRole('dialog', { name: 'Ödeme Yap' })
    await expect(pay).toBeVisible()
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/card-pay-${width}.png` })
    await page.keyboard.press('Escape')
    await expect(pay).toHaveCount(0)
  }
})
