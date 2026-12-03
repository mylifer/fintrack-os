import { test, expect, openApp, createAccount } from './helpers'
import type { Page } from '@playwright/test'

/* Hesaplar listesinin dönemi sayfaya ÖZEL ve her açılışta "Tüm Zamanlar":
   listedeki gelir/gider sütunları hesabın tamamını özetlesin, hareketsiz bir
   ayda hesap boş görünmesin. Diğer sayfalar global dönemi kullanmaya devam
   eder; Hesaplar'daki seçim onları bozmamalı.

   Gezinme komut paletiyle yapılır: `page.goto` tam sayfa yeniden yüklemesidir
   ve bellekteki global dönemi zaten sıfırlar — sayfalar arası taşımayı ancak
   uygulama içi gezinme sınar. */

const selected = (page: Page) => page.evaluate(() => {
  const labels = ['Günlük', 'Haftalık', 'Aylık', 'Yıllık', 'Tüm Zamanlar']
  const tabs = [...document.querySelectorAll('button')].filter(b => labels.includes((b.textContent ?? '').trim()))
  return tabs.find(b => b.className.includes('bg-secondary text-foreground'))?.textContent?.trim() ?? '(yok)'
})

async function goTo(page: Page, query: string, url: RegExp) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Genel arama' })
  await palette.getByRole('combobox').fill(query)
  await palette.getByRole('combobox').press('Enter')
  await expect(palette).toBeHidden()
  await page.waitForURL(url)
}

test('Hesaplar her açılışta Tüm Zamanlar, seçim global dönemi bozmaz', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business')
  await acc.getByRole('button', { name: 'Kaydet' }).click()

  // Global dönemi İşlemler'de Yıllık yap
  await goTo(page, 'işlemler', /\/transactions$/)
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect.poll(() => selected(page)).toBe('Yıllık')

  // Hesaplar yine de Tüm Zamanlar açılır
  await goTo(page, 'hesaplar', /\/accounts$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')

  // Hesaplar'da başka bir dönem seçmek global dönemi değiştirmez
  await page.getByRole('button', { name: 'Aylık', exact: true }).click()
  await expect.poll(() => selected(page)).toBe('Aylık')
  await goTo(page, 'işlemler', /\/transactions$/)
  await expect.poll(() => selected(page)).toBe('Yıllık')

  // Hesaplara dönünce yeniden Tüm Zamanlar
  await goTo(page, 'hesaplar', /\/accounts$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')

  // Tek bir hesabın detayı da aynı kuralla açılır: önce hesabın tamamı
  await page.getByRole('link', { name: /Garanti Business/ }).first().click()
  await page.waitForURL(/\/accounts\/[^/]+$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')
})
