import { test, expect, openApp, createAccount, iso, addDays } from './helpers'
import type { Page } from '@playwright/test'

/* 3. grup hızlı düzeltmeler (Ara 2026):
   · Gelecek işlemler varsayılan olarak yalnız önümüzdeki 30 gün; gerisi
     "Tümünü göster" ile açılır.
   · Yeni işlem formu son kullanılan hesapla açılır.
   · Masaüstü başlığı "Ana Sayfa"; Raporlar'da etiketli gider yoksa etiket
     kartları hiç çizilmez. */

async function seed(page: Page, rows: { offset: number; desc: string }[]) {
  const items = rows.map(r => ({ ...r, date: iso(addDays(new Date(), r.offset)) }))
  await page.evaluate(async (items) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      items.forEach(it => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 100, currency: 'TRY', accountId: acc.id, description: it.desc,
        date: it.date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, items)
}

test('gelecek işlemler 30 günle sınırlı, Tümünü göster açar', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await expect(page.locator('header h1').first()).toHaveText('Ana Sayfa')
  const dlg = await createAccount(page, 'E2E Banka', { opening: '10000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await seed(page, [
    { offset: -3, desc: 'Gecmis Market' },
    { offset: 5, desc: 'Yakin Fatura' },
    { offset: 60, desc: 'Uzak Taksit' },
    { offset: 120, desc: 'Cok Uzak Taksit' },
  ])
  await page.reload()

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/transactions')
    await expect(page.locator('text=Yakin Fatura >> visible=true')).toHaveCount(1)
    await expect(page.locator('text=Gecmis Market >> visible=true')).toHaveCount(1)
    await expect(page.locator('text=Uzak Taksit >> visible=true')).toHaveCount(0)
    const toggle = page.locator('[data-testid=future-toggle] >> visible=true')
    await expect(toggle).toHaveText('Tümünü göster (+2)')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/future-${width}.png` })
    await toggle.click()
    await expect(page.locator('text=Cok Uzak Taksit >> visible=true')).toHaveCount(1)
    await expect(toggle).toHaveText('Yalnız 30 günü göster')
  }
})

test('yeni işlem formu son kullanılan hesapla açılır', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  for (const name of ['E2E Birinci', 'E2E Ikinci']) {
    const dlg = await createAccount(page, name)
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
  }
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^\+?\s*Ekle/ }).first().click()
  let form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await form.getByLabel('Tutar').fill('42')
  await form.getByPlaceholder('Migros, Maaş, Kira...').fill('Kahve')
  const combos = form.getByRole('combobox')
  await combos.nth(0).click()
  await page.getByRole('option', { name: /E2E Ikinci/ }).click()
  await combos.nth(1).click()
  await page.getByText('Diğer Gider', { exact: true }).click()
  await form.getByRole('button', { name: /^Kaydet/ }).last().click()
  await expect(form).toBeHidden()

  // Sayfa yenilense de hatırlanır
  await page.reload()
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: /^\+?\s*Ekle/ }).first().click()
  form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await expect(form.getByRole('combobox').nth(0)).toContainText('E2E Ikinci')
})

test('raporlarda etiketli gider yoksa etiket kartları çizilmez', async ({ page }) => {
  await openApp(page)
  await page.goto('/reports')
  await expect(page.getByText('Nakit Akışı').first()).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('tag-analytics')).toHaveCount(0)
  await expect(page.getByText('Etiket Dağılımı')).toHaveCount(0)
})
