import { test, expect, openApp, createAccount, memFile, trDate, addDays } from './helpers'

/* Ekstre satırının penceresinde "Böl": İşlem Ekle'deki gibi birden çok kategori
   (kullanıcı talebi, 10 Ara 2026). Paylar kayda yazılır. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('ekstre satırı birden çok kategoriye bölünür', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Vadesiz')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      await page.goto('/ekstre-yukle')
      const d = addDays(new Date(), -3)
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', [
        'Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', `${trDate(d)};BUYUK MAGAZA ALISVERIS;300,00;;9.700,00`,
      ].join('\n')))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Bol Bank')
      await mapper.getByRole('button', { name: 'Devam et · 1 işlem' }).click()
      await expect(page.getByRole('heading', { name: 'Bol Bank · hesap dökümü' })).toBeVisible()

      // Bilgisayarda ayrıntı düğmesi, telefonda satırın kendisi pencereyi açar
      await page.getByText('BUYUK MAGAZA ALISVERIS', { exact: true }).filter({ visible: true }).first().click()
      const row = page.getByRole('dialog')
      await row.getByRole('radio', { name: 'Gider olarak gir' }).check()
      await row.getByRole('combobox').filter({ hasText: /seç(?!\p{L})/iu }).click()
      await page.getByPlaceholder('Kategori ara...').fill('Böl Market')
      await page.getByRole('button', { name: /“Böl Market” kategorisini ekle/ }).click()

      await row.getByRole('button', { name: 'Böl', exact: true }).click()
      await expect(row.getByText('2 kategori')).toBeVisible()
      await row.getByRole('combobox').filter({ hasText: /seç(?!\p{L})/iu }).click()
      await page.getByPlaceholder('Kategori ara...').fill('Böl Giyim')
      await page.getByRole('button', { name: /“Böl Giyim” kategorisini ekle/ }).click()
      const giyim = row.getByLabel('Böl Giyim tutarı')
      await giyim.fill('100')
      await giyim.press('Tab')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/row-split-${name}.png` })
      await row.getByRole('button', { name: 'Tamam' }).click()
      await expect(page.getByText('2 kategori').filter({ visible: true }).first()).toBeVisible()

      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      await page.getByRole('button', { name: /Onayla ve gir · 1 kayıt/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()

      const saved = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const all = <T,>(store: string) => new Promise<T[]>(r => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result as T[]) })
        const txs = await all<{ description: string; categoryId?: string; categorySplits?: { categoryId: string; amount: number }[] }>('transactions')
        const cats = await all<{ id: string; name: string }>('categories')
        const t = txs.find(x => /MAGAZA/i.test(x.description))!
        const n = (id?: string) => cats.find(c => c.id === id)?.name
        return { main: n(t.categoryId), splits: t.categorySplits?.map(s => [n(s.categoryId), s.amount]) }
      })
      expect(saved).toEqual({ main: 'Böl Market', splits: [['Böl Market', 200], ['Böl Giyim', 100]] })
    })
  })
}
