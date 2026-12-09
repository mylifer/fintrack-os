import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount, memFile, trDate, addDays, pickDecision } from './helpers'

/* Ekstre önizlemesinde toplu düzenleme (kullanıcı talebi, 9 Ara 2026): birden
   çok satır seçilip karar, kategori ve alıcı tek seferde verilir. */

const csv = (rows: [Date, string, string, string, string][]) =>
  ['Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', ...rows.map(r => [trDate(r[0]), ...r.slice(1)].join(';'))].join('\n')

async function openPreview(page: Page) {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Vadesiz')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.goto('/ekstre-yukle')
  const d = addDays(new Date(), -5)
  await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', csv([
    [d, 'MARKET A KADIKOY', '250,00', '', '9.750,00'],
    [addDays(d, 1), 'MARKET B MODA', '130,50', '', '9.619,50'],
    [addDays(d, 2), 'MARKET C BOSTANCI', '75,00', '', '9.544,50'],
    [addDays(d, 3), 'ATM PARA CEKME', '500,00', '', '9.044,50'],
  ])))
  const mapper = page.getByTestId('column-mapper')
  await mapper.getByLabel('Ad (isteğe bağlı)').fill('E2E Bank')
  await mapper.getByRole('button', { name: /Devam et · 4 işlem/ }).click()
  await expect(page.getByRole('heading', { name: 'E2E Bank · hesap dökümü' })).toBeVisible()
}

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('seçilen satırlara karar, kategori ve alıcı birlikte verilir', async ({ page }) => {
      await openPreview(page)
      await page.getByRole('button', { name: 'Toplu düzenle' }).click()
      const bar = page.getByTestId('bulk-edit-bar')
      await expect(bar).toContainText('0 satır seçili')

      // Üç market satırı seçilir (ATM seçilmez)
      for (const t of ['MARKET A KADIKOY', 'MARKET B MODA', 'MARKET C BOSTANCI']) {
        await page.getByRole('checkbox', { name: new RegExp(`${t} seç`, 'i') }).click()
      }
      await expect(bar).toContainText('3 satır seçili')

      await bar.getByRole('button', { name: /^Gider olarak gir/ }).click()
      await expect(bar.getByRole('status')).toHaveText('3 satıra uygulandı')

      await bar.getByRole('combobox').filter({ hasText: 'Kategori seç' }).click()
      await page.getByPlaceholder('Kategori ara...').fill('E2E Market')
      await page.getByRole('button', { name: /“E2E Market” kategorisini ekle/ }).click()
      await expect(bar.getByRole('status')).toHaveText('3 satıra uygulandı')

      await bar.getByRole('button', { name: 'Alıcı seç' }).click()
      await page.getByPlaceholder('Ara...').fill('E2E Alıcı')
      await page.getByRole('button', { name: /“E2E Alıcı” (adıyla yeni )?ekle/ }).first().click()
      await expect(bar.getByRole('status')).toHaveText('3 satıra uygulandı')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/bulk-${name}.png`, fullPage: true })

      // Bitti ya da Esc toplu düzenlemeden çıkar
      if (name === 'telefon') await page.keyboard.press('Escape')
      else await bar.getByRole('button', { name: 'Bitti' }).click()
      await expect(bar).toHaveCount(0)
      // ATM satırına dokunulmadı: hâlâ karar bekliyor; girilmez
      await pickDecision(page, 'ATM para çekme', 'Girme')
      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      await page.getByRole('button', { name: /Onayla ve gir · 3 kayıt/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()

      const saved = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const all = <T,>(store: string) => new Promise<T[]>(r => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result as T[]) })
        const txs = await all<{ description: string; categoryId?: string; recipientId?: string }>('transactions')
        const cats = await all<{ id: string; name: string }>('categories')
        const people = await all<{ id: string; name: string }>('people')
        return txs.filter(t => /MARKET/i.test(t.description)).map(t => [
          cats.find(c => c.id === t.categoryId)?.name, people.find(p => p.id === t.recipientId)?.name,
        ])
      })
      expect(saved).toEqual([['E2E Market', 'E2E Alıcı'], ['E2E Market', 'E2E Alıcı'], ['E2E Market', 'E2E Alıcı']])
    })
  })
}
