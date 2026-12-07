import { test, expect, openApp, createAccount } from './helpers'
import type { Page } from '@playwright/test'

/* Hesaplar listesinin dönemi sayfaya ÖZEL ve her açılışta "Tüm Zamanlar":
   listedeki gelir/gider sütunları hesabın tamamını özetlesin, hareketsiz bir
   ayda hesap boş görünmesin. Diğer sayfalar global dönemi kullanmaya devam
   eder; Hesaplar'daki seçim onları bozmamalı. İşlemler de (Ara 2026) her
   açılışta Tüm Zamanlar'la başlar; global dönemi Ana Sayfa taşır.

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

  // İşlemler her açılışta Tüm Zamanlar
  await goTo(page, 'işlemler', /\/transactions$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect.poll(() => selected(page)).toBe('Yıllık')

  // Global dönemi Ana Sayfa'da Yıllık yap (İşlemler'deki seçim ona yazılmaz)
  await goTo(page, 'ana sayfa', /\/dashboard$/)
  await expect.poll(() => selected(page)).toBe('Aylık')
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect.poll(() => selected(page)).toBe('Yıllık')

  // Hesaplar yine de Tüm Zamanlar açılır
  await goTo(page, 'hesaplar', /\/accounts$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')

  // Hesaplar'da başka bir dönem seçmek global dönemi değiştirmez
  await page.getByRole('button', { name: 'Aylık', exact: true }).click()
  await expect.poll(() => selected(page)).toBe('Aylık')
  await goTo(page, 'ana sayfa', /\/dashboard$/)
  await expect.poll(() => selected(page)).toBe('Yıllık')
  // İşlemler yeniden açılınca yine Tüm Zamanlar
  await goTo(page, 'işlemler', /\/transactions$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')

  // Hesaplara dönünce yeniden Tüm Zamanlar
  await goTo(page, 'hesaplar', /\/accounts$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')

  // Tek bir hesabın detayı da aynı kuralla açılır: önce hesabın tamamı
  await page.getByRole('link', { name: /Garanti Business/ }).first().click()
  await page.waitForURL(/\/accounts\/[^/]+$/)
  await expect.poll(() => selected(page)).toBe('Tüm Zamanlar')
})

test('İstatistikler her açılışta Tüm Zamanlar', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await goTo(page, 'istatistikler', /\/statistics$/)
  const pressed = page.locator('button[aria-pressed="true"]')
  await expect(pressed).toHaveText('Tüm Zamanlar')
  await page.getByRole('button', { name: 'Bu Ay', exact: true }).click()
  await expect(pressed).toHaveText('Bu Ay')
  await goTo(page, 'ana sayfa', /\/dashboard$/)
  await goTo(page, 'istatistikler', /\/statistics$/)
  await expect(pressed).toHaveText('Tüm Zamanlar')
})
