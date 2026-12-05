import { test, expect, openApp } from './helpers'

/* Kişiler: Aile Üyeleri ve Alıcılar tek sayfada iki sekme; eski adresler
   doğru sekmeye gider, iki tür ayrı kalır. */
test('Kişiler: iki sekme, eski adresler yönlenir, türler ayrı', async ({ page }) => {
  await openApp(page)
  await page.goto('/aile-uyeleri')
  await expect(page).toHaveURL(/\/kisiler\?tur=aile$/)
  await expect(page.getByRole('tab', { name: 'Aile üyeleri' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText(/Parayı kimin harcadığı/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Yeni Üye/ })).toBeVisible()

  await page.getByRole('tab', { name: 'Alıcılar' }).click()
  await expect(page).toHaveURL(/\/kisiler\?tur=alici$/)
  await expect(page.getByText(/Paranın gittiği ya da geldiği yer/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Yeni Alıcı/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Yeni Üye/ })).toHaveCount(0)

  await page.goto('/alicilar')
  await expect(page).toHaveURL(/\/kisiler\?tur=alici$/)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/kisiler.png` })
})

/* Esc her pencereyi kapatır; iç içe katmanda yalnız en üstteki. */
test('Esc: pencereler, iç içe ikon seçici ve nakit akışı paneli kapanır', async ({ page }) => {
  await openApp(page)

  // Ortak Modal
  await page.goto('/kisiler?tur=alici')
  await page.getByRole('button', { name: /Yeni Alıcı/ }).click()
  const add = page.getByRole('dialog', { name: 'Yeni Alıcı' })
  await expect(add).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(add).toHaveCount(0)

  // İşlem ekleme penceresi
  await page.goto('/transactions')
  await page.getByRole('button', { name: /Ekle/ }).first().click()
  const tx = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await expect(tx).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tx).toHaveCount(0)

  // Kategori penceresi içindeki ikon seçici: önce seçici, sonra pencere
  await page.goto('/categories')
  await page.getByRole('button', { name: '+ Yeni Kategori' }).click()
  const cat = page.getByRole('dialog').filter({ has: page.getByTitle('İkon ve renk seç') })
  await expect(cat).toBeVisible()
  await cat.getByTitle('İkon ve renk seç').click()
  const search = page.getByPlaceholder(/İkon ara/)
  await expect(search).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(cat).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(cat).toHaveCount(0)

  // Raporlar → nakit akışı detay paneli (Radix dışı katman)
  await page.goto('/reports')
  await page.getByTitle('İşlemleri görüntüle').first().click()
  const close = page.getByRole('button', { name: 'Kapat' })
  await expect(close.first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(close).toHaveCount(0)
})
