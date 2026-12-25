import { test, expect, openApp } from './helpers'

/* Ayarlar "menü + tek bölüm" düzeni (kullanıcı seçimi, 18 Ara 2026).
   Bilgisayarda kenar çubuğunun yanındaki Ayarlar katmanında 4 başlık altında
   9 bölüm ve üstünde arama; sağda aynı anda yalnız seçilen bölüm görünür.
   Veri sağlığı'ndaki "Tümünü tara" bütün onarım kontrollerini birlikte çalıştırır. */
test('bilgisayarda ayarlar: gruplu menü, tek bölüm, arama, tümünü tara', async ({ page }) => {
  await openApp(page)
  await page.goto('/settings')
  await page.waitForTimeout(1500) // hidrasyon + store'lar
  const panel = page.getByRole('complementary', { name: 'Ayarlar bölümleri' })
  await expect(panel.getByRole('link')).toHaveCount(9)
  for (const g of ['Hesap', 'Uygulama', 'Veri', 'Sistem']) await expect(panel.getByText(g, { exact: true })).toBeVisible()

  // Varsayılan bölüm: Hesap ve güvenlik; diğerleri gizli
  await expect(page.locator('#hesap')).toBeVisible()
  await expect(page.locator('#gizlilik')).toBeHidden()
  await expect(page.getByTestId('settings-section-head')).toContainText('Hesap ve güvenlik')
  await expect(panel.getByRole('link', { name: 'Hesap ve güvenlik' })).toHaveAttribute('aria-current', 'page')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/settings-desktop.png` })

  // Menüden bölüm seç
  await panel.getByRole('link', { name: 'Veri sağlığı' }).click()
  await expect(page).toHaveURL(/#veri-sagligi$/)
  await expect(page.locator('#veri-sagligi')).toBeVisible()
  await expect(page.locator('#hesap')).toBeHidden()

  // Alt başlıklı liste (içerik seçimi 2): ara başlıklar, satırda kısa açıklama,
  // uzun metin "Daha fazla" ile açılır; taranmamış kontrol "Taranmadı" der.
  const health = page.locator('#veri-sagligi')
  for (const h of ['Taksitler', 'İşlemler', 'Yatırımlar']) await expect(health.getByRole('heading', { name: h, exact: true })).toBeVisible()
  const refund = page.getByTestId('refund-sign-repair')
  await expect(refund).toContainText('Taranmadı')
  await expect(refund).not.toContainText('ekstrede basılı')
  await refund.getByRole('button', { name: 'Daha fazla' }).click()
  await expect(refund).toContainText('ekstrede basılı')
  await refund.getByRole('button', { name: 'Daha az' }).click()

  // Tümünü tara: her kontrol kendi sonucunu yerinde yazar
  await page.getByRole('button', { name: 'Tümünü tara' }).click()
  await expect(refund).toContainText('Sorun yok')
  await expect(page.getByText('Onarılacak iade yok')).toBeVisible()
  await expect(page.getByText('Demo kalıntısı bulunamadı.')).toBeVisible()
  await expect(page.getByText(/Düzeltilecek taksitli işlem yok/)).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/settings-scan-all.png`, fullPage: true })

  // Arama: Türkçe harfsiz yazım da bulur; seçilen ayarın bölümü açılır
  const search = panel.getByTestId('settings-search')
  await search.fill('yedek')
  const results = panel.getByTestId('settings-search-results')
  await expect(results.getByRole('button', { name: /Yedek dosyası indir/ })).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/settings-search.png` })
  await results.getByRole('button', { name: /Yedek dosyası indir/ }).click()
  await expect(page).toHaveURL(/#veri-yonetimi$/)
  await expect(page.locator('#veri-yonetimi')).toBeVisible()
  await expect(search).toHaveValue('')

  await search.fill('sifre')
  await expect(panel.getByTestId('settings-search-results').getByRole('button', { name: /^Şifre/ })).toBeVisible()
  await search.fill('qqqq')
  await expect(panel.getByTestId('settings-search-empty')).toBeVisible()

  // Hesabı sil artık Tehlikeli işlemler'de
  await search.fill('')
  await panel.getByRole('link', { name: 'Tehlikeli işlemler' }).click()
  await expect(page.locator('#tehlikeli').getByRole('button', { name: 'Hesabı Sil' })).toBeVisible()
  await expect(page.locator('#ayar-tum-veriyi-sil')).toContainText('Tüm veriyi sil')
})
