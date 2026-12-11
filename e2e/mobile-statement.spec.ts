import { test, expect, openApp, createAccount, memFile, trDate, addDays, pickDecision } from './helpers'
import type { Page } from '@playwright/test'

/* Telefonda ekstre yükleme, baştan sona: Diğer → Ekstre Yükle → dosya →
   sütun eşleme → önizleme → satır kararı (pencereden kategoriyle) → onay →
   işlem listesinde görünür. Her adımda sayfa yatay taşmamalı ve ana düğmeler
   ekranın içinde kalmalı — masaüstü için tasarlanan önizleme tablosu dar
   ekranda düğmeyi dışarı itiyorsa kullanıcı ekstreyi hiç onaylayamaz. */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const csv = (rows: [Date, string, string, string, string][]) =>
  ['Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', ...rows.map(r => [trDate(r[0]), ...r.slice(1)].join(';'))].join('\n')

/** Sayfa yatayda kaymıyor (gövde ekran genişliğini aşmıyor). */
async function expectNoHorizontalOverflow(page: Page, step: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(over, `${step}: sayfa yatay taşıyor`).toBeLessThanOrEqual(1)
}

/** Öğe yatayda tamamen ekranın içinde. */
async function expectInsideViewport(page: Page, locator: ReturnType<Page['getByRole']>, step: string) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  expect(box, `${step}: öğe çizilmedi`).not.toBeNull()
  expect(box!.x, `${step}: soldan taşıyor`).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width, `${step}: sağdan taşıyor`).toBeLessThanOrEqual(390 + 1)
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/mobile-statement-${name}.png` })
}

test('telefonda ekstre yükle: eşleme → önizleme → karar → onay → işlem listesi', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'Mobil Vadesiz')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  // Kullanıcının yolu: alt menü → Menü → Ekstre Yükle
  await page.getByRole('navigation', { name: 'Ana menü' }).getByRole('button', { name: 'Menü', exact: true }).click()
  await page.getByRole('dialog', { name: 'Tüm Sayfalar' }).getByRole('link', { name: /^Ekstre Yükle/ }).click()
  await expect(page).toHaveURL(/\/ekstre-yukle$/)
  // Üst çubuktaki "+" burada yok: yükleme akışının arasına yeni işlem penceresi girmesin
  await expect(page.getByRole('button', { name: 'İşlem ekle' })).toHaveCount(0)
  await expectNoHorizontalOverflow(page, 'yükleme ekranı')
  await shot(page, '1-upload')

  const d = addDays(new Date(), -3)
  await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('mobil-banka.csv', csv([
    [d, 'MOBIL MARKET KADIKOY', '750,00', '', '9.250,00'],
    [addDays(d, 1), 'ATM PARA CEKME', '500,00', '', '8.750,00'],
  ])))

  // Sütun eşleme
  const mapper = page.getByTestId('column-mapper')
  await expect(mapper.getByRole('heading', { name: 'Sütunları eşle' })).toBeVisible()
  await mapper.getByLabel('Ad (isteğe bağlı)').fill('Mobil Bank')
  await expectNoHorizontalOverflow(page, 'sütun eşleme')
  const next = mapper.getByRole('button', { name: 'Devam et · 2 işlem' })
  await expectInsideViewport(page, next, 'sütun eşleme Devam et')
  await shot(page, '2-mapper')
  await next.click()

  // Önizleme
  await expect(page.getByRole('heading', { name: 'Mobil Bank · hesap dökümü' })).toBeVisible()
  await expectNoHorizontalOverflow(page, 'önizleme')
  await shot(page, '3-preview')

  // Satır penceresi: gider + kategori
  // Telefonda satır bir kart: başlığa dokunmak ayrıntı penceresini açar
  await page.getByText('MOBIL MARKET KADIKOY', { exact: true }).first().click()
  const row = page.getByRole('dialog')
  await row.getByRole('radio', { name: 'Gider olarak gir' }).check()
  await row.getByRole('combobox').filter({ hasText: /seç(?!\p{L})/iu }).click()
  await page.getByPlaceholder('Kategori ara...').fill('Mobil Market')
  await page.getByRole('button', { name: /“Mobil Market” kategorisini ekle/ }).click()
  await expectNoHorizontalOverflow(page, 'satır penceresi')
  const ok = row.getByRole('button', { name: 'Tamam' })
  await expectInsideViewport(page, ok, 'satır penceresi Tamam')
  await shot(page, '4-row')
  await ok.click()
  await expect(row).toHaveCount(0)

  // Diğer satır girilmez
  await pickDecision(page, 'ATM para çekme', 'Girme')
  // Girilmeyecek satır kategori istemez: turuncu "Seç" kalmamalı
  await expect(page.getByText('ATM para çekme', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /ATM para çekme/ }).filter({ hasText: /seç(?!\p{L})/iu })).toHaveCount(0)

  const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
  if (await offline.isVisible()) await offline.click()
  const confirm = page.getByRole('button', { name: /Onayla ve gir · 1 kayıt/ })
  await expectInsideViewport(page, confirm, 'Onayla düğmesi')
  // Hesap açılış bakiyesi 0, banka 9.500 diyor: fark açıkça uyarılır
  await expect(page.getByRole('status').filter({ hasText: 'Hesap bakiyen onaydan sonra da bankayla tutmuyor: fark ₺9.500,00' })).toBeVisible()
  await expectNoHorizontalOverflow(page, 'karar sonrası önizleme')
  await shot(page, '5-ready')
  await confirm.click()
  await expect(page.getByText('Ekstre işlendi')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Hesap bakiyen bankayla tutmuyor: fark ₺9.500,00' })).toBeVisible()
  await expectNoHorizontalOverflow(page, 'sonuç ekranı')
  await shot(page, '6-done')

  // Girilen kayıt işlem listesinde, tutarıyla ekranın içinde
  await page.goto('/transactions')
  await expect(page.getByText('MOBIL MARKET KADIKOY').first()).toBeVisible()
  await expect(page.getByText('750,00').first()).toBeVisible()
  await expect(page.getByText(/ATM para çekme/i)).toHaveCount(0)
  await expectNoHorizontalOverflow(page, 'işlem listesi')
  await shot(page, '7-list')
})
