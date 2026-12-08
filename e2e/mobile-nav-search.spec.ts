import { test, expect, openApp, createAccount } from './helpers'

/* Mobil "Menü" sayfası ve genel arama (komut paleti). Telefon genişliğinde
   kenar çubuğu gizli; alt menüdeki "Menü" tüm sayfalara ulaştırmalı. */

test.describe('mobil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('Menü sayfası tüm gezinmeyi listeler ve gezinir', async ({ page }) => {
    await openApp(page)
    const bottom = page.getByRole('navigation', { name: 'Ana menü' })
    await expect(bottom.getByRole('link')).toHaveCount(4)

    await bottom.getByRole('button', { name: 'Menü', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Tüm Sayfalar' })
    await expect(sheet).toBeVisible()
    for (const label of ['Ayarlar', 'Borçlar', 'Ekstre Yükle', 'Hedefler', 'Abonelikler', 'Kişiler', 'Hesaplar']) {
      await expect(sheet.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
    }
    // Alt menüde zaten duranlar ve üst sayfasından açılan alt sayfalar tekrarlanmaz
    for (const label of ['Ana Sayfa', 'İşlemler', 'Bütçeler', 'Ödeme Takibi', 'Son Eklenenler', 'Yüklenenler']) {
      await expect(sheet.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveCount(0)
    }
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/menu-390.png` })

    // Esc kapatır
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    // Dış tıklama kapatır (üst kenardaki karartma)
    await bottom.getByRole('button', { name: 'Menü', exact: true }).click()
    await expect(sheet).toBeVisible()
    await page.mouse.click(200, 20)
    await expect(sheet).toBeHidden()

    // Bağlantı gezinir, sayfa kapanır, "Menü" aktif görünür
    await bottom.getByRole('button', { name: 'Menü', exact: true }).click()
    await sheet.getByRole('link', { name: /^Hedefler/ }).click()
    await expect(page).toHaveURL(/\/goals$/)
    await expect(sheet).toBeHidden()
  })

  test('Menü → Ara paleti açar, sonuçla gezinir', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: 'Menü', exact: true }).click()
    await page.getByRole('dialog', { name: 'Tüm Sayfalar' }).getByRole('button', { name: /Ara/ }).click()

    const palette = page.getByRole('dialog', { name: 'Genel arama' })
    const input = palette.getByRole('combobox')
    await expect(input).toBeFocused()
    await input.fill('odeme')
    await expect(palette.getByRole('option').first()).toContainText('Ödeme Takibi')
    await input.press('Enter')
    await expect(page).toHaveURL(/\/payments$/)
    await expect(palette).toBeHidden()

    // Boş durum
    await page.keyboard.press('Control+k')
    await expect(palette).toBeVisible()
    await palette.getByRole('combobox').fill('qqqzzz')
    await expect(palette.getByText(/için sonuç yok/)).toBeVisible()
  })
})

test('masaüstü: Ctrl+K, ok tuşları ve kenar çubuğu girişi', async ({ page }) => {
  await openApp(page)
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Genel arama' })
  const input = palette.getByRole('combobox')
  await expect(input).toBeFocused()

  await input.fill('ayar')
  await input.press('ArrowDown')
  await input.press('ArrowUp')
  await expect(palette.getByRole('option', { selected: true })).toContainText('Ayarlar')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/settings$/)

  await page.getByRole('complementary').getByRole('button', { name: /Ara…/ }).click()
  await expect(palette).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette).toBeHidden()
})

test('işlem araması düzenleme penceresini açar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openApp(page)
  const acc = await createAccount(page, 'E2E Arama Banka')
  await acc.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText('E2E Arama Banka').filter({ visible: true }).first()).toBeVisible()

  // Üst çubuktaki "+" ile tek işlem
  await page.getByRole('button', { name: 'İşlem ekle' }).click()
  // Adıyla: kapanmış açılır menüler de role=dialog olarak DOM'da kalabiliyor
  const form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await form.getByLabel('Tutar').fill('123,45')
  await form.getByPlaceholder('Migros, Maaş, Kira...').fill('Kahveci Zeynep')
  const combos = form.getByRole('combobox')
  await combos.nth(0).click()
  await page.getByRole('option', { name: /E2E Arama Banka/ }).click()
  await combos.nth(1).click()
  await page.getByText('Diğer Gider', { exact: true }).click()
  await form.getByRole('button', { name: /^Kaydet/ }).last().click()
  await expect(form).toBeHidden()

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Genel arama' })
  await palette.getByRole('combobox').fill('kahveci')
  await expect(palette.getByRole('option', { name: /Kahveci Zeynep/ })).toBeVisible()
  await palette.getByRole('combobox').press('Enter')
  await expect(palette).toBeHidden()
  // Düzenleme penceresi aynı işlemle açılır (TransactionFormModal)
  await expect(page.getByRole('dialog').getByPlaceholder('Migros, Maaş, Kira...')).toHaveValue('Kahveci Zeynep')
})
