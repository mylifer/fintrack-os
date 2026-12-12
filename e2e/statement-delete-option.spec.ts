import { test, expect, openApp, createAccount, memFile, trDate, addDays, iso, decisionCell, pickDecision } from './helpers'

/* "Sistemden sil" her satırda (kullanıcı talebi, 12 Ara 2026): ekstreyle
   eşleşip "zaten var" denen satırda da sistemdeki kayıt silinebilir. Eskiden
   silme yalnız "ekstrede karşılığı yok" satırında, orada da yalnız borçsuz /
   taksitsiz kayıtta çıkıyordu; yanlış girilmiş bir kayıt ekstreden silinemiyordu.
   Ayrıca karar bekleyen satırın GEREKÇESİ artık satırda yazar (eskiden yalnız
   fareyle üstüne gelince çıkan ipuçtaydı). */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('"zaten var" satırında sistemdeki kayıt silinebilir', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Sil Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)

      const d = addDays(new Date(), -5)
      // İki kayıt: biri ekstredeki satırın karşılığı, öteki ekstrede olmayan
      // (taksitli → eskiden silme seçeneği hiç çıkmıyordu)
      await page.evaluate(async ([date, orphanDate]) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const accs = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
        })
        const acc = accs.find(a => a.name === 'E2E Sil Kart')!
        const ts = new Date().toISOString()
        await new Promise((res, rej) => {
          const t = db.transaction('transactions', 'readwrite')
          t.objectStore('transactions').put({
            id: 'e2e-silinecek', type: 'expense', amount: 150, amountTry: 150, currency: 'TRY', accountId: acc.id,
            description: 'SILINECEK DUKKAN', merchant: 'SILINECEK DUKKAN', date, isInstallment: false,
            createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
          })
          t.objectStore('transactions').put({
            id: 'e2e-ekstrede-yok', type: 'expense', amount: 90, amountTry: 90, currency: 'TRY', accountId: acc.id,
            description: 'EKSTREDE YOK', merchant: 'EKSTREDE YOK', date: orphanDate,
            isInstallment: true, installIndex: 1, installTotal: 3, installGroupId: 'e2e-grup',
            createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
          })
          t.oncomplete = res; t.onerror = rej
        })
      }, [iso(d), iso(addDays(d, 2))])
      await page.reload()

      await page.goto('/ekstre-yukle')
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('kart.csv', [
        'Kart No;1234', 'İşlem Tarihi;Açıklama;Borç;Alacak',
        `${trDate(d)};SILINECEK DUKKAN;150,00;`,
        `${trDate(addDays(d, 4))};BASKA DUKKAN;40,00;`,
      ].join('\n')))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Sil Bank')
      await mapper.getByRole('button', { name: /Devam et · 2 işlem/ }).click()
      await expect(page.getByRole('heading', { name: /Sil Bank/ })).toBeVisible()

      // Ekstrede karşılığı olmayan kayıt: gerekçe satırda yazar ve silinebilir
      const nedenler = page.getByText(/Bu kayıt kartta, ekstre dönemi içinde duruyor ama ekstrede karşılığı yok/)
      await expect(nedenler.first()).toBeVisible()
      await expect(page.getByRole('group', { name: 'EKSTREDE YOK için karar', exact: true })
        .getByRole('button', { name: /Sistemden sil/ })).toBeVisible()
      await page.mouse.wheel(0, 500)
      await page.waitForTimeout(400)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/ekstrede-yok-${name}.png` })

      // "Zaten sistemde" bölümü kapalı gelir: açılır
      await page.getByRole('heading', { name: /Zaten sistemde/ }).click()

      // "Zaten var" satırında da karar hücresi ve "Değiştir" var
      await expect(decisionCell(page, 'SILINECEK DUKKAN')).toContainText('Sistemdeki kayıt kalsın')
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sil-secenegi-${name}.png`, fullPage: true })

      await pickDecision(page, 'SILINECEK DUKKAN', 'Sistemden sil')
      await expect(decisionCell(page, 'SILINECEK DUKKAN')).toContainText('Sistemden sil')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

      // Ekstredeki öteki satır karar bekliyor: girme
      await pickDecision(page, 'Baska Dukkan', 'Girme')
      await pickDecision(page, 'EKSTREDE YOK', 'Sistemden sil')

      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      await page.getByRole('button', { name: /Onayla/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()

      // Kayıt gerçekten silindi
      await page.goto('/transactions')
      await expect(page.getByText('SILINECEK DUKKAN')).toHaveCount(0)
      await expect(page.getByText('EKSTREDE YOK')).toHaveCount(0)
    })
  })
}
