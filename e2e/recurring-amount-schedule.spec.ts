import { test, expect, openApp, createAccount, pad } from './helpers'
import type { Page } from '@playwright/test'

/* Tekrarlayan işlemler (kullanıcı seçimi A, Ara 2026): solda liste, sağda
   düzenleme paneli; "X aydan itibaren tutar değişir" tutar takvimi. */

const ym = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
const monthFrom = (n: number) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth() + n, 1) }

async function seedRent(page: Page) {
  await openApp(page)
  const dlg = await createAccount(page, 'Kira Hesabı')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const start = monthFrom(-3), next = monthFrom(1)
  await page.evaluate(async ({ start, next }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'Kira Hesabı')!)
    })
    await new Promise((res, rej) => {
      const t = db.transaction('recurringTransactions', 'readwrite')
      t.objectStore('recurringTransactions').put({
        id: crypto.randomUUID(), name: 'Ev kirası', type: 'expense', amount: 25000, currency: 'TRY', accountId: acc.id,
        description: 'Ev kirası', frequency: 'monthly', startDate: start, nextDueDate: next, isActive: true,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), workspaceId: acc.workspaceId,
      })
      t.oncomplete = res; t.onerror = rej
    })
  }, { start: `${ym(start)}-01`, next: `${ym(next)}-01` })
}

test('tekrarlayan: panelden düzenlenir, X aydan itibaren tutar değişikliği eklenir', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await seedRent(page)
  await page.goto('/recurring')

  const panel = page.getByTestId('recurring-panel')
  await expect(panel).toContainText('Ev kirası')
  const steps = panel.getByTestId('amount-step')
  await expect(steps).toHaveCount(1)
  await expect(steps.first()).toContainText('₺25.000,00')
  await expect(steps.first()).toContainText('şu an')

  // 3 ay sonrasından itibaren 32.500
  const change = monthFrom(3)
  await panel.getByRole('button', { name: '+ Tutar değişikliği' }).click()
  const form = panel.getByTestId('amount-change-form')
  // Ay her tarayıcıda aynı ay takviminden seçilir (type=month Firefox/Safari'de düz yazıydı)
  await form.getByRole('button', { name: 'Hangi aydan itibaren' }).click()
  const picker = page.getByTestId('month-picker')
  const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
  while (Number(await picker.locator('span.tabular-nums').textContent()) < change.getFullYear()) {
    await picker.getByRole('button', { name: 'Sonraki yıl' }).click()
  }
  await picker.getByRole('button', { name: `${AYLAR[change.getMonth()]} ${change.getFullYear()}` }).click()
  await expect(picker).toHaveCount(0)
  await expect(form.getByRole('button', { name: 'Hangi aydan itibaren' })).toContainText(`${AYLAR[change.getMonth()]} ${change.getFullYear()}`)
  if (process.env.SHOT_DIR) {
    await form.getByRole('button', { name: 'Hangi aydan itibaren' }).click()
    await page.screenshot({ path: `${process.env.SHOT_DIR}/month-picker.png` })
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
  }
  await form.getByLabel('Yeni tutar').fill('32500')
  await form.getByLabel('Not (isteğe bağlı)').fill('kira artışı')
  await form.getByRole('button', { name: 'Ekle' }).click()
  await expect(form).toHaveCount(0)

  await expect(steps).toHaveCount(2)
  await expect(steps.nth(1)).toContainText('₺32.500,00')
  await expect(steps.nth(1)).toContainText('+%30')
  await expect(steps.nth(1)).toContainText('kira artışı')
  // Listede etiket, panelde 12 aylık toplam: 2 ay eski, 10 ay yeni tutar. Kira ayın
  // 1'inde ve bu ayınki ödenmiş: bugün ayın 1'iyse gelecek yılın 1'i pencereye girmez
  const total = new Date().getDate() === 1 ? '9 × ₺32.500,00 = ₺342.500,00' : '10 × ₺32.500,00 = ₺375.000,00'
  const row = page.getByTestId('recurring-row').filter({ hasText: 'Ev kirası' })
  await expect(row).toContainText('₺32.500,00')
  await expect(panel.getByTestId('recurring-next12')).toContainText(`2 × ₺25.000,00 + ${total}`)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recurring-a.png` })

  // Yenileyince kalıcı (IndexedDB)
  await page.reload()
  await expect(page.getByTestId('recurring-panel').getByTestId('amount-step')).toHaveCount(2)

  // Yerinde düzenleme: ad
  await panel.getByLabel('Ad').fill('Ev kirası (Kadıköy)')
  await panel.getByRole('button', { name: 'Kaydet', exact: true }).click()
  await expect(page.getByTestId('recurring-row').filter({ hasText: 'Ev kirası (Kadıköy)' })).toBeVisible()

  // Değişikliği sil → tek adım kalır, etiket kalkar
  await steps.nth(1).getByRole('button', { name: 'Sil' }).click()
  await expect(steps).toHaveCount(1)
  await expect(page.getByTestId('recurring-row').first()).not.toContainText('₺32.500,00')
})

test('tekrarlayan: telefonda panel pencerede açılır, Esc ile kapanır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedRent(page)
  await page.goto('/recurring')
  await expect(page.getByTestId('recurring-panel')).toHaveCount(0)
  await page.getByTestId('recurring-row').filter({ hasText: 'Ev kirası' }).click()
  const dlg = page.getByRole('dialog', { name: 'Ev kirası' })
  await expect(dlg.getByTestId('amount-schedule')).toBeVisible()
  const sw = await page.evaluate(() => document.querySelector('[role=dialog] .overflow-y-auto')!.scrollWidth - document.querySelector('[role=dialog] .overflow-y-auto')!.clientWidth)
  expect(sw).toBeLessThanOrEqual(0)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recurring-a-mobile.png` })

  // Pencere içinde ay takvimi: seçim çalışır; Esc önce yalnız takvimi kapatır
  await dlg.getByRole('button', { name: '+ Tutar değişikliği' }).click()
  const trigger = dlg.getByRole('button', { name: 'Hangi aydan itibaren' })
  await trigger.click()
  const picker = page.getByTestId('month-picker')
  await expect(picker).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/month-picker-390.png` })
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(dlg).toBeVisible()
  await trigger.click()
  await picker.getByRole('button', { name: 'Sonraki yıl' }).click()
  const y = Number(await picker.locator('span.tabular-nums').textContent())
  await picker.getByRole('button', { name: `Haziran ${y}` }).click()
  await expect(trigger).toContainText(`Haziran ${y}`)

  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
})
