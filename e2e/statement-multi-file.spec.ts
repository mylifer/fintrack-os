import { test, expect, openApp, createAccount, memFile, trDate, addDays } from './helpers'

/* Çoklu belge yükleme (kullanıcı seçimi B, 12 Ara 2026): birden çok belge
   birlikte seçilir, sıraya alınır ve tek tek önizlemeden geçer. Üstte kaçıncı
   belgede olduğun yazar; biri bitince "Sıradaki belge" ile öteki açılır. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('iki belge birlikte yüklenince sıraya girer', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Sıra Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)

      const d = addDays(new Date(), -5)
      const csv = (card: string, desc: string, gun: Date) => [
        `Kart No;${card}`, 'İşlem Tarihi;Açıklama;Borç;Alacak',
        `${trDate(gun)};${desc};150,00;`,
      ].join('\n')

      await page.goto('/ekstre-yukle')
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles([
        memFile('bir.csv', csv('1111', 'BIRINCI DUKKAN', d)),
        memFile('iki.csv', csv('2222', 'IKINCI DUKKAN', addDays(d, 1))),
      ])

      // 1. belge: sütun eşleme → önizleme, üstte "belge 1/2"
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Sıra Bank')
      await mapper.getByRole('button', { name: /Devam et · 1 işlem/ }).click()
      await expect(page.getByText('belge 1/2')).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sira-1-${name}.png` })

      // Kapatınca sıra durur: sıradaki belge gösterilir
      await page.getByRole('button', { name: 'Kapat' }).click()
      await expect(page.getByText('iki.csv')).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sira-bekleyen-${name}.png` })
      await page.getByRole('button', { name: /Sıradaki belge \(2\/2\)/ }).click()

      // 2. belge: eşleme hatırlanır, önizlemede "belge 2/2"
      await expect(mapper).toBeVisible()
      await mapper.getByRole('button', { name: /Devam et · 1 işlem/ }).click()
      await expect(page.getByText('belge 2/2')).toBeVisible()
      await expect(page.getByRole('button', { name: /Sıradaki belge/ })).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sira-2-${name}.png` })
    })
  })
}
