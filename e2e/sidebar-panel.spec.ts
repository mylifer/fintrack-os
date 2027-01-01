import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* "Sade" kenar çubuğunun yan paneli.

   Supabase deseni: paneli olan menü öğesine tıklamak bölümün genel sayfasına
   gider ve paneli açar; panel açıkken ana menü ikonlara daralır. Panelin en
   üstünde bölümün adı tıklanmayan bir BAŞLIKTIR — menü öğesi değil. Altında
   yalnız bölümün içeriği listelenir ("Tüm İşlemler" gibi kopya satır yok).

   Net varlık şeridi de geçen aya göre değişimi gösterir (diğer üç varyantta
   zaten vardı, bu varyantta yoktu). */

const openPanel = (page: import('@playwright/test').Page, label: string) =>
  page.locator('aside').getByRole('link', { name: label }).first().click()

const panelLinks = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const panel = [...document.querySelectorAll('div')]
    .find(d => typeof d.className === 'string' && d.className.includes('transition-[width]'))
  return panel ? [...panel.querySelectorAll('a')].map(a => (a.textContent ?? '').trim()) : []
})

test('menü öğesi bölüm sayfasına gider, panel başlığı menü öğesi değildir', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business', { opening: '25000' })
  await acc.getByRole('button', { name: 'Kaydet' }).click()
  await page.goto('/dashboard')
  const flyout = page.locator('#sidebar-flyout')
  const rail = page.locator('aside').first()

  await openPanel(page, 'Ekstre Yükle')
  await expect(page).toHaveURL(/\/ekstre-yukle$/)
  await expect(flyout.getByRole('heading', { name: 'Ekstre Yükle' })).toBeVisible()
  await expect.poll(() => panelLinks(page)).toEqual(['Yeni Ekstre', 'Yarım Kalanlar', 'Yüklenenler'])
  // Panel açıkken ana menü ikonlara daralır
  await expect.poll(() => rail.evaluate(e => e.getBoundingClientRect().width)).toBeLessThan(100)

  await openPanel(page, 'İşlemler')
  await expect(page).toHaveURL(/\/transactions$/)
  await expect.poll(() => panelLinks(page)).toEqual(['Tüm İşlemler', 'Son Eklenenler'])
  // Alt sayfadan bölümün ana sayfasına panelin ilk satırıyla dönülür
  // Fare daralmış menünün üstünde kalırsa menü panelin üstüne açılır (hover);
  // kullanıcı gibi fareyi panele götür.
  await page.mouse.move(700, 500)
  await flyout.getByRole('link', { name: 'Son Eklenenler' }).click()
  await expect(page).toHaveURL(/\/transactions\/recent$/)
  await flyout.getByRole('link', { name: 'Tüm İşlemler' }).click()
  await expect(page).toHaveURL(/\/transactions$/)
  await expect(flyout.getByRole('link', { name: 'Tüm İşlemler' })).toHaveAttribute('aria-current', 'page')

  await openPanel(page, 'Hesaplar')
  await expect(page).toHaveURL(/\/accounts$/)
  await expect.poll(() => panelLinks(page).then(l => l[0])).toBe('Tüm Hesaplar')
  await expect.poll(async () => (await panelLinks(page))[1]?.split('₺')[0]).toBe('Garanti Business')

  // Esc paneli kapatır, ana menü eski genişliğine döner
  await page.keyboard.press('Escape')
  await expect(flyout).toHaveAttribute('aria-hidden', 'true')
  await expect.poll(() => rail.evaluate(e => e.getBoundingClientRect().width)).toBeGreaterThan(200)
})

test('net varlık şeridi geçen aya göre değişimi gösterir', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business', { opening: '25000' })
  await acc.getByRole('button', { name: 'Kaydet' }).click()

  // Bu ay içinde bir harcama: geçen ay sonuna göre net varlık düşer
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^\+?\s*Ekle/ }).first().click()
  const form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await form.getByLabel('Tutar').fill('5000')
  await form.getByPlaceholder('Migros, Maaş, Kira...').fill('Bu ayın harcaması')
  // Ayın 1'inde dün geçen aya düşer
  const now = new Date()
  await form.locator('input[type=date]').first().fill(iso(now.getDate() === 1 ? now : addDays(now, -1)))
  const combos = form.getByRole('combobox')
  await combos.nth(0).click()
  await page.getByRole('option', { name: /Garanti Business/ }).click()
  await combos.nth(1).click()
  await page.getByText('Diğer Gider', { exact: true }).click()
  await form.getByRole('button', { name: /^Kaydet/ }).last().click()
  await expect(form).toBeHidden()

  // Hem oran hem tutar görünür: "ne kadar eridi" sorusu ikisi birlikteyken yanıtlanır
  const netWorth = page.locator('a[title^="Toplam net varlık"]')
  await expect(netWorth).toContainText('geçen aya göre')
  await expect(netWorth).toContainText('▼ %20,0 · −₺5.000')
})

/* Değişim sıfırken de satır basılır: hiçbir şey göstermemek "hesaplanmadı" gibi
   okunuyordu (bu ay hiç hareketi olmayan bir çalışma alanında şerit boş
   kalıyordu). */
test('bu ay hareket yoksa net varlık şeridi "değişim yok" yazar', async ({ page }) => {
  await openApp(page)
  const netWorth = page.locator('a[title^="Toplam net varlık"]')
  await expect(netWorth).toContainText('geçen aya göre')
  await expect(netWorth).toContainText('değişim yok')
})
