import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Alıcı / aile üyesi detayı kategori detayıyla aynı yapıda (kullanıcı, Ara
   2026: tutarlı UX): FlowOverview özeti, düzenle düğmesi, "Gelecek işlemler"
   kutusu ve sıkı tablo. */
test.use({ viewport: { width: 1440, height: 1000 } })

test('alıcı detayı: kategori detayıyla aynı özet, düzenleme ve gelecek kutusu', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const dates = [-3, -40, 10].map(n => iso(addDays(new Date(), n)))
  const pid = await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const person = { id: crypto.randomUUID(), name: 'E2E Market', role: 'recipient', createdAt: ts, isArchived: false, workspaceId: acc.workspaceId }
    const tx = (amount: number, description: string, date: string) => ({
      id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, recipientId: person.id, description,
      date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction(['people', 'transactions'], 'readwrite')
      t.objectStore('people').put(person)
      for (const r of [tx(800, 'Haftalık alışveriş', dates[0]), tx(300, 'Ekmek süt', dates[1]), tx(450, 'Gelecek sipariş', dates[2])]) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    return person.id
  }, dates)

  await page.reload()
  await page.goto(`/alicilar/${pid}`)
  const stats = page.getByTestId('person-stats')
  await expect(stats).toContainText('E2E Market')
  await expect(stats).toContainText('Alıcı')
  await expect(stats).toContainText('Toplam harcama')
  await expect(stats).toContainText('1.100,00')
  await expect(stats).toContainText('0 gelir · 2 gider')
  await expect(stats).toContainText('En büyük harcama')
  await expect(page.getByText('Aylık gider')).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/person-detail.png` })

  // Gelecek işlemler kutusu: kaldırınca gelecek tarihli satır listeden kalkar
  const future = page.getByRole('checkbox', { name: 'Gelecek işlemler' })
  await expect(future).toBeChecked()
  await expect(page.getByText('Gelecek sipariş')).toBeVisible()
  await future.uncheck()
  await expect(page.getByText('Gelecek sipariş')).toHaveCount(0)
  await future.check()

  // Düzenle: ad değişir, başlık güncellenir; Esc pencereyi kapatır
  await page.getByRole('button', { name: 'Alıcıyı düzenle' }).click()
  const modal = page.getByRole('dialog')
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  await page.getByRole('button', { name: 'Alıcıyı düzenle' }).click()
  await modal.locator('input').first().fill('E2E Süpermarket')
  await modal.getByRole('button', { name: /Kaydet/ }).click()
  await expect(stats).toContainText('E2E Süpermarket')
})
