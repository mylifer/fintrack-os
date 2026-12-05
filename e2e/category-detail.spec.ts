import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Kategori detayı: etiket sayfasıyla aynı özet (FlowOverview) — büyük rakam,
   gelir/gider/net dökümü, aylık çubuklar; alt kategori seçimi ve sıkı tablo. */
test.use({ viewport: { width: 1440, height: 1000 } })

test('kategori detayı: özet dökümü, alt kategoriler ve sıkı tablo', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const dates = [-3, -35, -70, 12].map(n => iso(addDays(new Date(), n)))
  const ids = await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const all = <T,>(store: string) => new Promise<T[]>(r => {
      const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result as T[])
    })
    const acc = (await all<{ id: string; name: string; workspaceId?: string }>('accounts')).find(a => a.name === 'E2E Banka')!
    const sample = (await all<Record<string, unknown>>('categories')).find(c => c.scope === 'expense')!
    const ts = new Date().toISOString()
    const parent = { ...sample, id: crypto.randomUUID(), name: 'E2E Seyahat', parentId: undefined, isSystem: false, isArchived: false, createdAt: ts, updatedAt: ts }
    const child = { ...sample, id: crypto.randomUUID(), name: 'E2E Konaklama', parentId: parent.id, isSystem: false, isArchived: false, createdAt: ts, updatedAt: ts }
    const tx = (amount: number, categoryId: string, description: string, date: string) => ({
      id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId, description,
      date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
    })
    const rows = [tx(1500, child.id, 'Otel', dates[0]), tx(400, parent.id, 'Otobüs', dates[1]), tx(250, parent.id, 'Müze', dates[2]), tx(900, parent.id, 'Gelecek otel', dates[3])]
    await new Promise((res, rej) => {
      const t = db.transaction(['categories', 'transactions'], 'readwrite')
      t.objectStore('categories').put(parent); t.objectStore('categories').put(child)
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    return { parent: parent.id as string }
  }, dates)

  await page.reload()
  await page.goto(`/categories/${ids.parent}`)
  const stats = page.getByTestId('category-stats')
  await expect(stats).toContainText('E2E Seyahat')
  await expect(stats).toContainText('Toplam harcama')
  await expect(stats).toContainText('2.150,00')
  await expect(stats).toContainText('0 gelir · 3 gider')
  await expect(stats).toContainText('En büyük harcama')
  await expect(stats).toContainText('Otel')
  // Alt kategori seçimi duruyor
  await expect(page.getByText('Alt kategoriler · 1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'E2E Konaklama' })).toBeVisible()
  // Sıkı tablo
  await expect(page.getByText('Tutar', { exact: true }).first()).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/category-detail.png` })
  // Düzenle düğmesi özet başlığında; düzenleme bandı açılır
  await page.getByRole('button', { name: 'Kategoriyi düzenle' }).click()
  await expect(page.locator('input[value="E2E Seyahat"]')).toBeVisible()
  await page.getByRole('button', { name: 'İptal' }).click()
  // Gelecek işlemler kutusu (varsayılan açık): gelecek tarihli satır listede,
  // özete girmez; kutu kaldırılınca listeden de kalkar
  const future = page.getByRole('checkbox', { name: 'Gelecek işlemler' })
  await expect(future).toBeChecked()
  await expect(page.getByText('Gelecek otel')).toBeVisible()
  await future.uncheck()
  await expect(page.getByText('Gelecek otel')).toHaveCount(0)
  await future.check()
  await expect(page.getByText('Gelecek otel')).toBeVisible()
  // Alt kategoriye geçiş: özet yalnız o kategorinin payını gösterir
  await page.getByRole('button', { name: 'E2E Konaklama' }).click()
  await expect(page.getByTestId('category-stats')).toContainText('1.500,00')
  await expect(page.getByTestId('category-stats')).toContainText('E2E Konaklama')
})
