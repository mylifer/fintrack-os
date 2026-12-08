import { test, expect, openApp } from './helpers'

/* 4. grup (açılış hızı): seyrek kullanılan parçalar ihtiyaç anında yüklenir.
   · Önericinin seçtiği bir kategori ikonu (paw) tek başına yüklenir; 6000+
     ikonluk Tabler paketinin tamamı inmez.
   · Arama (Ctrl+K), bildirim paneli ve işlem formu ilk açılışta yüklenir
     ve çalışır. */

test('ikon tek başına, pencereler ihtiyaçta yüklenir', async ({ page }) => {
  test.setTimeout(180_000)
  const big: string[] = []
  page.on('response', async r => {
    if (!r.url().includes('/_next/') || !r.url().endsWith('.js')) return
    const len = Number(r.headers()['content-length'] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length
    if (len > 1_500_000) big.push(r.url())
  })
  await openApp(page)
  const catId = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const all = await new Promise<Record<string, unknown>[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result as Record<string, unknown>[])
    })
    const sample = all.find(c => c.scope === 'expense')!
    const ts = new Date().toISOString()
    const cat = { ...sample, id: crypto.randomUUID(), name: 'Evcil Hayvan', icon: 'paw', parentId: undefined, isSystem: false, isArchived: false, createdAt: ts, updatedAt: ts }
    await new Promise((res, rej) => {
      const t = db.transaction('categories', 'readwrite')
      t.objectStore('categories').put(cat)
      t.oncomplete = res; t.onerror = rej
    })
    return cat.id as string
  })
  await page.reload()
  await page.goto(`/categories/${catId}`)
  await expect(page.locator('text=Evcil Hayvan >> visible=true').first()).toBeVisible()
  // paw ikonu (svg) çizildi
  await expect(page.locator('svg.tabler-icon-paw').first()).toBeVisible({ timeout: 15_000 })
  expect(big, 'tam ikon paketi indirilmemeli').toEqual([])

  // Arama penceresi
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: 'Genel arama' })
  await expect(search).toBeVisible()
  await search.locator('input').first().fill('Evcil')
  await expect(search.getByText('Evcil Hayvan').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)

  // İşlem formu
  await page.goto('/transactions')
  await page.getByRole('button', { name: /Ekle/ }).first().click()
  const form = page.getByRole('dialog').first()
  await expect(form).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
