import { test, expect, openApp, createAccount, importCsv, memFile, trDate, addDays } from './helpers'

/* Yemeksepeti sipariş maili: restoran adı, tutarı ve tarihi uyan harcamanın
   açıklamasına yazılır (24 Ara 2026). Aynı kutudan yüklenir; onaysız yazılmaz. */

const mail = (o: { satici: string; gun: Date; no: string; toplam: string }) => `
  <p>Siparişiniz için teşekkür ederiz!</p><p>From: Yemeksepeti | no-reply@news.yemeksepeti.com</p>
  <table style="width:100%;font:13px sans-serif">
    <tr><td>Satıcı:</td><td align="right">${o.satici}</td></tr>
    <tr><td>Sipariş zamanı:</td><td align="right">${trDate(o.gun)} 12:30:00</td></tr>
    <tr><td>Sipariş numarası:</td><td align="right">${o.no}</td></tr>
    <tr><td>Ödeme Yöntemi:</td><td align="right">Online Kredi/Banka Kartı</td></tr>
    <tr><td>Teslimat Bilgileri:</td><td></td></tr>
    <tr><td>Kupon</td><td align="right">-250,00 TL</td></tr>
    <tr><td>Toplam</td><td align="right">${o.toplam} TL</td></tr>
  </table>`

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('restoran adı doğru harcamanın açıklamasına yazılır, geri alınır', async ({ page, browser }, testInfo) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Yemek Kart')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      const d = addDays(new Date(), -6)
      const row = (gun: Date, tutar: string, desc = 'Yemeksepeti') => `${trDate(gun)};${desc};Gider;${tutar};E2E Yemek Kart`
      await importCsv(page, testInfo, ['Tarih;Açıklama;Tür;Tutar;Hesap', row(d, '421,50'), row(d, '180,00'), row(addDays(d, 1), '180,00')].join('\n'), 3)

      const maker = await (await browser.newContext()).newPage()
      const pdf = async (file: string, o: Parameters<typeof mail>[0]) => {
        await maker.setContent(mail(o))
        return { name: file, mimeType: 'application/pdf', buffer: await maker.pdf() }
      }
      const files = [
        await pdf('a.pdf', { satici: 'Balıkçı İşkembecioğlu', gun: d, no: 'a-1', toplam: '421,50' }),
        await pdf('b.pdf', { satici: 'Şiş Köfte', gun: d, no: 'b-2', toplam: '180,00' }),
        await pdf('c.pdf', { satici: 'Pideci', gun: d, no: 'c-3', toplam: '77,00' }),
      ]
      await page.goto('/ekstre-yukle')
      const input = page.locator('input[type=file][accept*="application/pdf"]')
      await input.setInputFiles(files)

      const box = page.getByTestId('order-match')
      await expect(box.getByRole('heading', { name: /Kesin eşleşenler 1/ })).toBeVisible()
      await expect(box.getByRole('heading', { name: /Sana soruyorum 1/ })).toBeVisible()
      await expect(box.getByRole('heading', { name: /Eşleşmeyenler 1/ })).toBeVisible()
      await expect(box.getByTestId('order-a-1')).toContainText('Balıkçı İşkembecioğlu')
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/siparis-${name}.png`, fullPage: true })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

      // Belirsiz olan seçilmeden yazılmaz; seçilince sayıya katılır
      await expect(box.getByRole('button', { name: 'Restoran adını yaz · 1 harcama' })).toBeVisible()
      await box.getByRole('combobox').click()
      await page.getByRole('option').nth(1).click()
      await box.getByRole('button', { name: 'Restoran adını yaz · 2 harcama' }).click()
      await expect(box.getByText('2 harcamaya restoran adı yazıldı.')).toBeVisible()
      await expect(box.getByRole('heading', { name: /Restoranı zaten yazılı 2/ })).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/siparis-bitti-${name}.png`, fullPage: true })

      // Geri al: açıklamalar eski haline döner
      await page.getByRole('button', { name: 'Geri Al' }).click()
      await expect(box.getByRole('heading', { name: /Kesin eşleşenler 1/ })).toBeVisible()
      // Yeniden yazılır, işlemler listesinde restoran görünür
      await box.getByRole('button', { name: /Restoran adını yaz/ }).click()
      await expect(box.getByText(/harcamaya restoran adı yazıldı/)).toBeVisible()
      await page.goto('/transactions')
      await expect(page.getByText(/Balıkçı İşkembecioğlu/).first()).toBeVisible()
    })
  })
}

test('sipariş listesi (CSV) birlikte seçilen ekstreyi kaybetmez', async ({ page }) => {
  await openApp(page)
  await page.goto('/ekstre-yukle')
  const d = trDate(addDays(new Date(), -3))
  await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles([
    memFile('siparisler.csv', `Restoran;Tarih;Tutar;Sipariş no\nŞiş Köfte;${d};180,00;x-1`),
    memFile('dokum.csv', `Kart No;1111\nİşlem Tarihi;Açıklama;Borç;Alacak\n${d};BIR DUKKAN;150,00;`),
  ])
  await expect(page.getByTestId('order-x-1')).toContainText('Bu tutarda harcama yok')
  await page.getByRole('button', { name: 'Ekstreye geç' }).click()
  await expect(page.getByTestId('column-mapper')).toBeVisible()
})
