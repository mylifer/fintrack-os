import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount } from './helpers'

/* Veri sağlığı işareti (kullanıcı seçimi C, 19 Ara 2026): arka plan taraması
   sorun bulunca başlıkta "N sorun" düğmesi ve menüde Ayarlar'ın yanında sayı.
   Basınca Veri sağlığı açılır ve tarama kendiliğinden çalışır. "Başlıkta
   gösterme" işareti gizler. Sorun yokken hiçbir şey görünmez. */

/** Kredi kartı + 2. taksiti sapan 3 taksitli bir alım yazar. */
async function seedBadGroup(page: Page) {
  const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const p2 = (n: number) => String(n).padStart(2, '0')
    const now = new Date()
    const ts = now.toISOString()
    const amounts = [400, 1400, 400]
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      amounts.forEach((amount, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 10)
        t.objectStore('transactions').put({
          id: `e2e-health-${i}`, type: 'expense', amount, currency: 'TRY', accountId: acc.id, description: 'Teknosa',
          date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, tags: [],
          isInstallment: true, installGroupId: 'e2e-health-g', installIndex: i + 1, installTotal: 3,
          approvalStatus: 'approved', createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        })
      })
      t.oncomplete = res; t.onerror = rej
    })
  })
}

test.describe('bilgisayar', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('sorun yokken işaret yok; sapan taksitte başlıkta "1 sorun" ve Ayarlar rozeti', async ({ page }) => {
    await openApp(page)
    await page.waitForTimeout(2500)
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)

    await seedBadGroup(page)
    await page.goto('/dashboard')
    const pill = page.locator('header').getByTestId('data-health-pill')
    await expect(pill).toHaveText(/1 sorun/)
    await expect(page.getByTestId('settings-health-badge')).toHaveText('1')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-dashboard.png` })

    // İşarete basınca Veri sağlığı açılır ve tarama kendiliğinden çalışır
    await pill.click()
    await expect(page).toHaveURL(/\/settings#veri-sagligi/)
    const check = page.getByTestId('installment-anomaly-check')
    await expect(check).toContainText('1 elle kontrol')
    await expect(check).toContainText('Teknosa')
    await expect(check).toContainText('2. taksit')
    await expect(page.getByTestId('health-header-row')).toContainText('1 olası sorun')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-settings.png` })

    // "Aç" işlemi düzenleme penceresinde açar; Esc kapatır
    await check.getByRole('button', { name: 'Aç' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Başlıkta gösterme → işaret ve rozet kalkar, satır "1 gizli" der
    await page.getByTestId('health-header-row').getByRole('button', { name: 'Başlıkta gösterme' }).click()
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
    await expect(page.getByTestId('settings-health-badge')).toHaveCount(0)
    await expect(page.getByTestId('health-header-row')).toContainText('1 gizli')

    // Yeniden göster → geri gelir
    await page.getByTestId('health-header-row').getByRole('button', { name: 'Yeniden göster' }).click()
    await expect(page.locator('header').getByTestId('data-health-pill')).toHaveText(/1 sorun/)
  })
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('üst çubukta sayılı işaret, taşma yok', async ({ page }) => {
    await openApp(page)
    await seedBadGroup(page)
    await page.goto('/dashboard')
    const pill = page.getByTestId('data-health-pill').filter({ visible: true })
    await expect(pill).toHaveText('1')
    const box = (await pill.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-390.png` })

    await pill.click()
    await expect(page.getByTestId('installment-anomaly-check')).toContainText('1 elle kontrol')
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/health-settings-390.png` })
  })
})

/* Kullanıcı bildirimi (19 Ara 2026): 10 abonelik "Tek çekim girilmiş taksit"
   diye işaretlendi. "abonelik" etiketli işyeri hiç önerilmez; etiketsiz olanı
   "Taksit değil" kalıcı olarak listeden ve başlıktaki sayıdan çıkarır. */
test.describe('abonelikler taksit sanılmaz', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('etiketli abonelik önerilmez, "Taksit değil" gizler', async ({ page }) => {
    await openApp(page)
    const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
    await dlg.locator('[id="kredi-limiti"]').fill('50000')
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
      const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
        const q = db.transaction('accounts').objectStore('accounts').getAll()
        q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
      })
      const p2 = (n: number) => String(n).padStart(2, '0')
      const now = new Date()
      const ts = now.toISOString()
      await new Promise((res, rej) => {
        const t = db.transaction('transactions', 'readwrite')
        for (const [name, amount, tags] of [['Spor Salonu', 899, ['abonelik']], ['Bulut Depolama', 49.99, []]] as const) {
          for (let i = 0; i < 3; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() - 3 + i, 5)
            t.objectStore('transactions').put({
              id: `e2e-sub-${name}-${i}`, type: 'expense', amount, currency: 'TRY', accountId: acc.id, description: name,
              merchant: name.toUpperCase(), date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
              tags: [...tags], isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
            })
          }
        }
        t.oncomplete = res; t.onerror = rej
      })
    })
    await page.goto('/dashboard')
    // Yalnız etiketsiz olan (Bulut Depolama) aday
    const pill = page.locator('header').getByTestId('data-health-pill')
    await expect(pill).toHaveText(/1 sorun/)
    await pill.click()
    const row = page.getByTestId('installment-regroup')
    await expect(row).toContainText('Bulut Depolama')
    await expect(row).not.toContainText('Spor Salonu')
    if (process.env.SHOT_DIR) await row.screenshot({ path: `${process.env.SHOT_DIR}/regroup-row.png` })

    await row.getByRole('button', { name: 'Taksit değil' }).click()
    await expect(row).not.toContainText('Bulut Depolama')
    await expect(row).toContainText('1 işyeri “taksit değil” diye gizli')
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)

    // Yenilemeden sonra da gizli kalır
    await page.reload()
    await page.waitForTimeout(2500)
    await expect(page.getByTestId('data-health-pill')).toHaveCount(0)
  })
})
