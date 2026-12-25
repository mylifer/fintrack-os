import { test, expect, openApp, createAccount, trDate, addDays } from './helpers'

/* iPhone'da "Paylaş → FinTrack" (23 Ara 2026): uygulama bu sayfayı kendi içinde
   açar ve paylaşılan dosyayı verir. Burada uygulamanın yerine sahte bir köprü
   var; gerçeği ios/FinTrack/Views/StatementImportView.swift. */

test.use({ viewport: { width: 390, height: 844 } })

test('iPhone uygulamasının verdiği dosya kendiliğinden okunur', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'Orbit Vadesiz')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)

  const d = addDays(new Date(), -3)
  const csv = ['İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', `${trDate(d)};ORBIT MARKET;750,00;;9.250,00`, `${trDate(addDays(d, 1))};ORBIT KAFE;120,00;;9.130,00`].join('\n')
  await page.addInitScript(data => {
    const log: string[] = []
    const w = window as unknown as Record<string, unknown>
    w.__log = log
    w.webkit = { messageHandlers: { orbit: { postMessage: (m: { type: string; id?: string }) => {
      log.push(m.type)
      // Uygulama gibi: her 'ready'de teslim edilmemiş paketi verir (iki kez de verebilir)
      if (m.type === 'ready') for (let i = 0; i < 2; i++) {
        (w.__orbitImport as (p: unknown) => boolean)({ id: 'p1', workspaceId: null, files: [{ name: 'dokum.csv', type: 'text/csv', data }] })
      }
    } } } }
  }, Buffer.from(csv, 'utf8').toString('base64'))

  await page.goto('/ekstre-yukle')
  await expect(page.getByTestId('column-mapper')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Devam et · 2 işlem' })).toBeVisible()
  // Okuma bitince uygulamaya haber verilir; aynı paket ikinci kez okunmaz
  await expect.poll(() => page.evaluate(() => (window as unknown as { __log: string[] }).__log.filter(t => t === 'opened').length)).toBe(1)
  // Uygulamanın kendi menüsü var: sitenin alt menüsü görünmez
  await expect(page.getByRole('navigation', { name: 'Ana menü' })).toBeHidden()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/orbit-share.png` })
})
