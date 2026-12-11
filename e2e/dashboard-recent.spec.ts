import { test, expect, openApp, createAccount, iso } from './helpers'

/* Bilgisayardaki Ana Sayfa "Son İşlemler" kartı eski sade listesini kullanır
   (kullanıcı talebi, 11 Ara 2026): tablo/iç çerçeve yok; satırda açıklama,
   tarih · hesap ve tutar. */

test.use({ viewport: { width: 1440, height: 1000 } })

test('ana sayfa son işlemler sade liste', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Son Hesap')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.evaluate(async (date) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const accs = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
    })
    const acc = accs.find(a => a.name === 'E2E Son Hesap')!
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      t.objectStore('transactions').put({ id: 'e2e-son-1', type: 'expense', amount: 120, currency: 'TRY', accountId: acc.id,
        description: 'Tekel', tags: ['Akşam'], date, isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId })
      t.oncomplete = res; t.onerror = rej
    })
  }, iso(new Date()))
  await page.goto('/dashboard')
  const card = page.locator('[data-slot="card"]').filter({ has: page.getByText('Son İşlemler', { exact: true }) })
  await expect(card.getByText('Tekel', { exact: true })).toBeVisible()
  await expect(card.getByText(/E2E Son Hesap/)).toBeVisible()
  await expect(card.getByText('−₺120,00')).toBeVisible()
  // Tablo başlıkları (eski ortak liste) yok
  await expect(card.getByText('Kategori', { exact: true })).toHaveCount(0)
  if (process.env.SHOT_DIR) await card.screenshot({ path: `${process.env.SHOT_DIR}/dashboard-recent.png` })
})
