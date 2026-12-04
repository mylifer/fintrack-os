import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* "Sade" kenar çubuğunun yan paneli.

   Paneli olan bir menü öğesine tıklamak bölümün genel sayfasına gider VE
   paneli açar; panelin başlığı da o sayfaya bağlantıdır. Bu yüzden panelde
   "Tüm İşlemler / Tüm Hesaplar" gibi menü öğesini tekrar eden bir ilk satır
   yoktur — panel yalnız bölümün içeriğini (alt sayfalar, hesaplar) listeler.

   Net varlık şeridi de geçen aya göre değişimi gösterir (diğer üç varyantta
   zaten vardı, bu varyantta yoktu). */

const openPanel = (page: import('@playwright/test').Page, label: string) =>
  page.locator('aside').getByRole('link', { name: label, exact: true }).click()

const panelLinks = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const panel = [...document.querySelectorAll('div')]
    .find(d => typeof d.className === 'string' && d.className.includes('transition-[width]'))
  return panel ? [...panel.querySelectorAll('a')].map(a => (a.textContent ?? '').trim()) : []
})

test('menü öğesi bölüm sayfasına gider, panel "Tüm …" satırı içermez', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business', { opening: '25000' })
  await acc.getByRole('button', { name: 'Kaydet' }).click()
  await page.goto('/dashboard')

  // İlk bağlantı panel başlığıdır (bölüm sayfası), ardından yalnız alt sayfalar
  await openPanel(page, 'Ekstre Yükle')
  await expect(page).toHaveURL(/\/ekstre-yukle$/)
  await expect.poll(() => panelLinks(page)).toEqual(['Ekstre Yükle', 'Yarım Kalanlar', 'Yüklenenler'])

  await openPanel(page, 'İşlemler')
  await expect(page).toHaveURL(/\/transactions$/)
  await expect.poll(() => panelLinks(page)).toEqual(['İşlemler', 'Son Eklenenler'])

  await openPanel(page, 'Hesaplar')
  await expect(page).toHaveURL(/\/accounts$/)
  await expect.poll(async () => (await panelLinks(page)).slice(0, 2).map(t => t.split('₺')[0])).toEqual(['Hesaplar', 'Garanti Business'])

  // Açık panelin öğesine tekrar tıklamak paneli kapatır, sayfa değişmez
  await openPanel(page, 'Hesaplar')
  await expect(page.locator('#sidebar-flyout')).toHaveAttribute('aria-hidden', 'true')
  await expect(page).toHaveURL(/\/accounts$/)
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
  await form.locator('input[type=date]').first().fill(iso(addDays(new Date(), -1)))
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
