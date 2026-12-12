import { test, expect, openApp, createAccount, memFile, trDate, addDays, pickDecision } from './helpers'

/* Ekstre yüklerken gelen transferin kaynağı başka çalışma alanındaki hesap
   (kullanıcı talebi, 10 Ara 2026): o alanda çıkış, bu hesapta giriş yazılır. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('gelen transferde kaynak olarak diğer alandaki hesap seçilir', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Ev Hesabı')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      // İkinci çalışma alanı ve oradaki TL hesap doğrudan IndexedDB'ye
      await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const acc = await new Promise<Record<string, unknown>>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as Record<string, unknown>[]).find(a => a.name === 'E2E Ev Hesabı')!)
        })
        const ts = new Date().toISOString()
        await new Promise((res, rej) => {
          const t = db.transaction(['workspaces', 'accounts'], 'readwrite')
          t.objectStore('workspaces').put({ id: 'e2e-ws-is', name: 'İş', isDefault: false, createdAt: ts })
          t.objectStore('accounts').put({ ...acc, id: 'e2e-acc-is', name: 'Şirket Hesabı', workspaceId: 'e2e-ws-is', createdAt: ts, updatedAt: ts })
          t.oncomplete = res; t.onerror = rej
        })
      })
      await page.reload()
      await page.goto('/ekstre-yukle')
      const d = addDays(new Date(), -2)
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', [
        'Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', `${trDate(addDays(d, -1))};ATM PARA CEKME;100,00;;9.900,00`, `${trDate(d)};GELEN HAVALE SIRKET;;750,00;10.650,00`,
      ].join('\n')))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Ev Bank')
      await mapper.getByRole('button', { name: 'Devam et · 2 işlem' }).click()
      await expect(page.getByRole('heading', { name: 'Ev Bank · hesap dökümü' })).toBeVisible()

      await page.getByText('GELEN HAVALE SIRKET', { exact: true }).filter({ visible: true }).first().click()
      const row = page.getByRole('dialog')
      await row.getByRole('tab', { name: 'Transfer' }).click()
      await row.getByRole('tab', { name: 'Diğer Alan' }).click()
      // Tek diğer alan kendiliğinden seçilir; hesap seçilir
      await row.getByRole('combobox').filter({ hasText: 'Paranın çıktığı hesap' }).click()
      await page.getByRole('option', { name: 'Şirket Hesabı' }).click()
      await expect(row.getByText('Kayıt iki alanda birden yazılır')).toBeVisible()
      await expect(row.getByRole('combobox').filter({ hasText: 'Şirket Hesabı' })).toHaveAttribute('aria-invalid', 'false')
      await row.getByText('Açıklama', { exact: true }).click()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/cross-ws-source-${name}.png` })
      await row.getByRole('button', { name: 'Tamam' }).click()

      await pickDecision(page, 'ATM para çekme', 'Girme')
      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      await page.getByRole('button', { name: /Onayla ve gir · \d+ kayıt/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()

      const saved = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const txs = await new Promise<Record<string, unknown>[]>(r => { const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result as Record<string, unknown>[]) })
        return txs.filter(t => t.workspaceTransferId && !t.deleted_at)
          .map(t => [t.type, t.amount, t.accountId === 'e2e-acc-is' ? 'iş' : 'ev', t.workspaceId === 'e2e-ws-is' ? 'iş' : 'ev'])
          .sort()
      })
      expect(saved).toEqual([['expense', 750, 'iş', 'iş'], ['income', 750, 'ev', 'ev']])
    })
  })
}
