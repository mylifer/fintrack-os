import { test, expect, openApp, createAccount } from './helpers'

/* Taksitli alımda listedeki tutar ile düzenleme penceresindeki tutar farklıdır
   ve bu kafa karıştırıyordu: defterde her taksit ayrı bir satırdır (satırın
   tutarı yalnız O TAKSİT), düzenleme penceresi ise alımı bir bütün olarak açar
   ve ALIMIN TOPLAMINI gösterir. Satır rozeti artık toplamı da yazar
   ("1/3 · ₺17.735,51"), yani iki ekrandaki rakam birbirine bağlanabiliyor. */

test('taksitli alım: satır rozetindeki toplam, düzenleme penceresindeki tutarla aynı', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business')
  await acc.getByRole('button', { name: 'Kaydet' }).click()

  await page.goto('/transactions')
  await page.getByRole('button', { name: /^\+?\s*Ekle/ }).first().click()
  const form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await form.getByLabel('Tutar').fill('17735,51')
  await form.getByPlaceholder('Migros, Maaş, Kira...').fill('Amazon')
  const combos = form.getByRole('combobox')
  await combos.nth(0).click()
  await page.getByRole('option', { name: /Garanti Business/ }).click()
  await combos.nth(1).click()
  await page.getByText('Diğer Gider', { exact: true }).click()
  await form.getByRole('button', { name: 'Taksitli' }).click()
  await form.locator('input[type=number]').fill('3')
  await form.getByRole('button', { name: /^Kaydet/ }).last().click()
  await expect(form).toBeHidden()

  await page.goto('/transactions')
  // Satırda: kaçıncı taksit + alımın toplamı (banka bölüşümü: kalan kuruş ilk taksitte)
  await expect(page.getByText('(1/3)')).toBeVisible()
  await expect(page.getByText('1/3 · Alım ₺17.735,51')).toBeVisible()
  // Satırın kendi tutarı bir taksittir
  await expect(page.getByText('5.911,85').first()).toBeVisible()

  // Düzenleme penceresi alımı bütün olarak açar: oradaki tutar rozetteki toplam
  await page.getByRole('button', { name: 'Düzenle' }).first().click()
  const edit = page.getByRole('dialog').filter({ hasText: 'İşlemi Düzenle' })
  await expect(edit.getByText('Toplam: ₺17.735,51')).toBeVisible()
  await edit.getByRole('button', { name: 'Kapat' }).first().click()

  // Telefonda (kart düzeni) aynı bilgi alt satırın BAŞINDA: dar ekranda satır
  // sonu kırpıldığında ilk kaybolan şey alımın toplamı olmamalı.
  await page.setViewportSize({ width: 393, height: 852 })
  await page.goto('/transactions')
  await expect(page.getByText(/1\/3 · ₺17\.735,51/)).toBeVisible()
})
