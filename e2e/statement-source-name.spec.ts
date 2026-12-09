import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount, memFile, trDate, addDays } from './helpers'

/* Ekstre yükleme önizlemesinde düzenlenmiş başlığın ("Amazon") altında
   ekstredeki asıl ad küçük yazıyla görünür (kullanıcı talebi, 9 Ara 2026). */

const csv = (rows: [Date, string, string, string, string][]) =>
  ['Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', ...rows.map(r => [trDate(r[0]), ...r.slice(1)].join(';'))].join('\n')

async function openPreview(page: Page) {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Vadesiz')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.goto('/ekstre-yukle')
  const d = addDays(new Date(), -5)
  await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', csv([
    [d, 'AMAZON.COM.TR ISTANBUL TR', '1.250,00', '', '8.750,00'],
    [addDays(d, 1), 'HEPSIBURADA.COM 0850 252 4000', '430,50', '', '8.319,50'],
    [addDays(d, 2), 'ATM PARA CEKME', '500,00', '', '7.819,50'],
  ])))
  const mapper = page.getByTestId('column-mapper')
  await mapper.getByLabel('Ad (isteğe bağlı)').fill('E2E Bank')
  await mapper.getByRole('button', { name: /Devam et · 3 işlem/ }).click()
  await expect(page.getByRole('heading', { name: 'E2E Bank · hesap dökümü' })).toBeVisible()
}

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('başlığın altında ekstredeki asıl ad', async ({ page }) => {
      await openPreview(page)
      const names = page.getByTestId('stmt-source-name')
      const texts = await names.allInnerTexts()
      console.log(name, 'source names:', JSON.stringify(texts))
      // Başlığı asıl adla aynı (yalnız harf farkı) olan satırda tekrar yazılmaz
      expect(texts).not.toContain('ATM PARA CEKME')
      for (const t of texts) expect(['AMAZON.COM.TR ISTANBUL TR', 'HEPSIBURADA.COM 0850 252 4000']).toContain(t)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/source-name-${name}.png`, fullPage: true })
    })
  })
}
