import type { Page } from '@playwright/test'
import { test, expect, openApp } from './helpers'

/* Uygulama kilidi (PIN): 5 yanlıştan sonra bekleme (güvenlik denetimi 26 Ara 2026, S2) */

const shot = async (page: Page, name: string) => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) }

for (const [name, viewport] of [['bilgisayar', { width: 1400, height: 950 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('5 yanlış PIN bekletir, yenilemek sıfırlamaz, süre dolunca açılır', async ({ page }) => {
      await openApp(page)
      await page.goto('/settings#gizlilik')
      await page.getByRole('button', { name: 'PIN Belirle' }).click()
      await page.getByLabel('Yeni PIN (4–8 rakam)').fill('4829')
      await page.getByLabel('Yeni PIN tekrar').fill('4829')
      await page.getByRole('button', { name: 'Kaydet' }).click()
      await page.getByRole('button', { name: 'Şimdi Kilitle' }).click()

      const lock = page.getByRole('dialog', { name: 'Uygulama kilitli' })
      const open = lock.getByRole('button', { name: 'Kilidi Aç' })
      const alert = lock.getByRole('alert')
      for (let i = 1; i <= 5; i++) {
        await lock.getByLabel('PIN').fill('1111')
        await open.click()
        await expect(alert).toContainText(i < 5 ? 'PIN hatalı.' : 'Çok fazla yanlış deneme.')
      }
      await shot(page, `app-lock-${viewport.width}`)
      await lock.getByLabel('PIN').fill('4829')
      await expect(open).toBeDisabled()

      await page.reload()
      await expect(alert).toContainText('Çok fazla yanlış deneme.')
      await expect(alert).toHaveCount(0, { timeout: 40_000 })
      await lock.getByLabel('PIN').fill('4829')
      await open.click()
      await expect(lock).toHaveCount(0)
    })
  })
}
