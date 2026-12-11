import { test, expect, openApp, createAccount, memFile, trDate, addDays, iso } from './helpers'

/* Ekstre satırı yalnız AYNI GÜNDEKİ aynı tutarlı kayıtla kendiliğinden eşleşir
   (kullanıcı talebi, 11 Ara 2026). Tarihi 1–3 gün farklı, elle girilmiş kayıt
   sessizce "zaten var" sayılmaz: sorulur; "Aynı kayıt" seçilirse kaydın tarihi
   dökümdeki güne çekilir, yeni kayıt girilmez. */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('tarihi farklı elle girilmiş kayıt sorulur, seçilince tarihi düzeltilir', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Gün Bank')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      const d = addDays(new Date(), -3)
      const manual = iso(addDays(d, -1))
      await page.evaluate(async (date) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const accs = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
        })
        const acc = accs.find(a => a.name === 'E2E Gün Bank')!
        const ts = new Date().toISOString()
        await new Promise((res, rej) => {
          const t = db.transaction('transactions', 'readwrite')
          t.objectStore('transactions').put({ id: 'e2e-elle-market', type: 'expense', amount: 300, currency: 'TRY', accountId: acc.id,
            description: 'Market', date, isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId })
          t.oncomplete = res; t.onerror = rej
        })
      }, manual)
      await page.reload()

      await page.goto('/ekstre-yukle')
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', [
        'Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', `${trDate(d)};BUYUK MAGAZA ALISVERIS;300,00;;9.700,00`,
      ].join('\n')))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Gun Bank')
      await mapper.getByRole('button', { name: 'Devam et · 1 işlem' }).click()
      await expect(page.getByRole('heading', { name: 'Gun Bank · hesap dökümü' })).toBeVisible()

      // Kendiliğinden "zaten var" denmez; soru ve önerilen "aynı kayıt" görünür
      await expect(page.getByText(/Aynı kayıt \(tarihi \d+ \p{L}+ olsun\)/u).filter({ visible: true }).first()).toBeVisible()
      if (name === 'bilgisayar') await expect(page.getByText(/1 kayıt güncellenecek/).filter({ visible: true }).first()).toBeVisible()
      // Satırın ayrıntısında neden sorulduğu yazar
      await page.getByText('BUYUK MAGAZA ALISVERIS', { exact: true }).filter({ visible: true }).first().click()
      const detail = page.getByRole('dialog')
      await expect(detail.getByText(/1 gün farkla aynı tutar var/).first()).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/same-day-detail-${name}.png` })
      await page.keyboard.press('Escape')
      await expect(detail).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/same-day-${name}.png` })

      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      await page.getByRole('button', { name: /Onayla/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()

      const saved = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const txs = await new Promise<{ id: string; date: string; amount: number; deleted_at?: string | null }[]>(r => {
          const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result)
        })
        return txs.filter(t => !t.deleted_at && t.amount === 300).map(t => [t.id, t.date])
      })
      expect(saved).toEqual([['e2e-elle-market', iso(d)]])
    })
  })
}
