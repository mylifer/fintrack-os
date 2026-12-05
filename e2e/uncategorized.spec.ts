import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Kategorisiz kayıtlar: Kategoriler sayfasındaki şerit sayıyı gösterir;
   açılan pencerede aynı açıklamanın kayıtları tek grupta durur, tek seçimle
   hepsi kategorilenir ve "Geri al" hepsini geri döndürür. */

test('kategorisiz kayıtlar gruplu listelenir, tek seçimle toplu kategorilenir', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Kart')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  // Test verisi doğrudan IndexedDB'ye (formda kategori zorunlu)
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const now = new Date().toISOString()
    const mk = (description: string, amount: number, date: string) => ({
      id: crypto.randomUUID(), type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: acc.id,
      description, date, createdAt: now, updatedAt: now, workspaceId: acc.workspaceId,
    })
    const rows = [mk('KASAP ALI', 420, dates[0]), mk('Kasap Ali', 380, dates[1]), mk('OTOPARK', 60, dates[2])]
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, [iso(addDays(new Date(), -5)), iso(addDays(new Date(), -2)), iso(addDays(new Date(), -1))])

  await page.goto('/categories')
  const strip = page.getByRole('button', { name: /3 kayıt kategorisiz/ })
  await expect(strip).toBeVisible()
  await strip.click()

  await expect(page.getByRole('dialog', { name: /Kategorisiz kayıtlar · 3/ })).toBeVisible()
  // Başlıktaki sayı değiştikçe adı da değişir: pencere içeriğiyle bulunur
  const modal = page.getByRole('dialog').filter({ hasText: 'Kategorisiz kayıtlar' })
  const groups = modal.getByTestId('uncat-group')
  await expect(groups).toHaveCount(2)
  const kasap = groups.filter({ hasText: '2 kayıt' })
  await expect(kasap).toContainText('₺800,00')

  await kasap.getByRole('combobox').click()
  await page.getByPlaceholder('Kategori ara...').fill('Market')
  await page.getByText('Market', { exact: true }).last().click()
  await kasap.getByRole('button', { name: /grubuna uygula/ }).click()

  // Grup listeden düşer; başlık sayısı güncellenir
  await expect(groups).toHaveCount(1)
  await expect(page.getByRole('dialog', { name: /Kategorisiz kayıtlar · 1/ })).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/uncategorized.png` })

  // Geri al pencerenin içinde (köşedeki bildirim açık pencerenin arkasında kalır)
  await expect(modal.getByRole('status')).toContainText('2 kayıt → Market')
  await modal.getByRole('button', { name: 'Geri al' }).click()
  await expect(groups).toHaveCount(2)
})
