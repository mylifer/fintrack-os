import { test, expect, openApp, createAccount, memFile, trDate, addDays, iso, pad } from './helpers'
import type { Page } from '@playwright/test'

/* Daha az elle iş (Ara 2026):
   • Bütçe eklerken seçilen kategorilerin son 3 ay ortalaması önerilir.
   • Tekrarlayan şablonun son gerçek ödemesi farklı tutardaysa "Tutarı değişen"
     bölümünde sorulur; "Şablonu güncelle" tutar takvimine o aydan itibaren ekler.
   • Ekstre onayından sonra bakiye bankayla tutuyorsa mutabakat damgası
     kendiliğinden atılır; "Geri al" onu da kaldırır. */

const VIEWPORTS = [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const
const monthDay = (n: number, day: number) => { const t = new Date(); return iso(new Date(t.getFullYear(), t.getMonth() + n, day)) }

async function seed(page: Page, name: string, fill: (acc: { id: string; workspaceId?: string }) => Record<string, unknown[]>) {
  const rows = await page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    return new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === name)!)
    })
  }, name)
  await page.evaluate(async (stores) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    await new Promise((res, rej) => {
      const t = db.transaction(Object.keys(stores), 'readwrite')
      for (const [store, items] of Object.entries(stores)) for (const it of items) t.objectStore(store).put(it)
      t.oncomplete = res; t.onerror = rej
    })
  }, fill(rows))
  await page.reload()
}

async function newAccount(page: Page, name: string, opening?: string) {
  await openApp(page)
  const dlg = await createAccount(page, name, opening ? { opening } : {})
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
}

for (const [name, viewport] of VIEWPORTS) {
  test.describe(name, () => {
    test.use({ viewport })

    test('bütçe: son 3 ay ortalaması önerilir, "kullan" limiti doldurur', async ({ page }) => {
      await newAccount(page, 'E2E Bütçe Banka')
      const ts = new Date().toISOString()
      await seed(page, 'E2E Bütçe Banka', acc => {
        const cat = { id: 'e2e-cat-market', name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: acc.workspaceId }
        const tx = (amount: number, date: string) => ({
          id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId: cat.id, description: 'Market',
          date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        })
        return { categories: [cat], transactions: [tx(4000, monthDay(-3, 10)), tx(5000, monthDay(-2, 10)), tx(5500, monthDay(-1, 10)), tx(9000, monthDay(0, 1))] }
      })
      await page.goto('/budgets')
      await page.getByRole('button', { name: 'Bütçe Ekle' }).filter({ visible: true }).first().click()
      const dlg = page.getByRole('dialog')
      await dlg.getByText('E2E Market').click()
      const hint = dlg.getByTestId('budget-suggestion')
      await expect(hint).toContainText('Son 3 ay ortalaması')
      await expect(hint).toContainText('4.833')
      await hint.getByRole('button', { name: /4\.900.*kullan/ }).click()
      await expect(dlg.getByLabel('Aylık Limit')).toHaveValue(/4\.900/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/budget-suggest-${name}.png` })
      await page.keyboard.press('Escape')
      await expect(dlg).toHaveCount(0)
    })

    test('tekrarlayan: tutarı değişen ödeme sorulur, şablon güncellenir', async ({ page }) => {
      await newAccount(page, 'E2E Abonelik Banka')
      const ts = new Date().toISOString()
      const paid = iso(addDays(new Date(), -5))
      const t = new Date(), next = new Date(t.getFullYear(), t.getMonth() + 1, 1)
      await seed(page, 'E2E Abonelik Banka', acc => ({
        recurringTransactions: [{
          id: 'e2e-rec-netflix', name: 'Netflix', type: 'expense', amount: 229.99, currency: 'TRY', accountId: acc.id,
          description: 'Netflix', frequency: 'monthly', startDate: monthDay(-6, 1), nextDueDate: `${next.getFullYear()}-${pad(next.getMonth() + 1)}-01`,
          isActive: true, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        }],
        transactions: [{
          id: crypto.randomUUID(), type: 'expense', amount: 279.99, currency: 'TRY', accountId: acc.id, description: 'NETFLIX.COM 4412',
          date: paid, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        }],
      }))
      await page.goto('/recurring')
      await expect(page.getByText('Tutarı değişen · 1')).toBeVisible()
      await expect(page.getByText(/şablonda ₺229,99/)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recurring-price-${name}.png` })
      await page.getByRole('button', { name: 'Şablonu güncelle' }).click()
      await expect(page.getByText(/Tutarı değişen/)).toHaveCount(0)
      const changes = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        return new Promise<unknown>(r => {
          const q = db.transaction('recurringTransactions').objectStore('recurringTransactions').get('e2e-rec-netflix')
          q.onsuccess = () => r((q.result as { amountChanges?: unknown }).amountChanges)
        })
      })
      expect(changes).toEqual([{ from: paid.slice(0, 7), amount: 279.99 }])
    })

    /* Kullanıcı bildirimi (22 Ara 2026): iki aylık ücreti tek ödeme olarak girdi,
       "3 dönem birikti" uyarısı kalkmadı. Ödeme en eski iki dönemi kapatır. */
    test('bekleyen dönem: iki ücrete denk tek ödeme iki dönemi kapatır, Onayla yalnız kalanı üretir', async ({ page }) => {
      await newAccount(page, 'E2E Ofis Banka')
      const ts = new Date().toISOString()
      const first = iso(addDays(new Date(), -66))   // aylık: 66, ~36 ve ~5 gün önce
      await seed(page, 'E2E Ofis Banka', acc => ({
        recurringTransactions: [{
          id: 'e2e-rec-muh', name: 'Muhasebe ücreti', type: 'expense', amount: 5000, currency: 'TRY', accountId: acc.id,
          description: 'Muhasebe ücreti', frequency: 'monthly', startDate: first, nextDueDate: first,
          isActive: true, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        }],
        transactions: [{
          id: 'e2e-muh-odeme', type: 'expense', amount: 10000, currency: 'TRY', accountId: acc.id, description: 'Muhasebe ödemesi',
          date: iso(addDays(new Date(), -11)), tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        }],
      }))
      await page.goto('/recurring')
      const row = page.getByTestId('recurring-row').filter({ hasText: 'Muhasebe ücreti' })
      await expect(row).toContainText('2 dönem ödendi')
      await expect(row).toContainText('bekliyor')
      await expect(row).not.toContainText('dönem bekliyor')
      await expect(page.getByText(/Tutarı değişen/)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recurring-settled-${name}.png` })
      await page.getByRole('button', { name: /Bildirimler/ }).filter({ visible: true }).first().click()
      const panel = page.getByRole('dialog', { name: 'Bildirimler' })
      await expect(panel).toContainText('Onay bekleyen — 1')
      await expect(panel).toContainText('Muhasebe ücreti')
      await expect(panel).not.toContainText('dönem birikti')
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/recurring-notif-${name}.png` })
      await page.keyboard.press('Escape')
      await row.getByRole('button', { name: 'Onayla' }).click()
      await expect(row.getByRole('button', { name: 'Onayla' })).toHaveCount(0)
      const amounts = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        return new Promise<number[]>(r => {
          const q = db.transaction('transactions').objectStore('transactions').getAll()
          q.onsuccess = () => r((q.result as { amount: number; description: string }[]).filter(t => t.description.startsWith('Muhasebe')).map(t => t.amount).sort((a, b) => a - b))
        })
      })
      expect(amounts).toEqual([5000, 10000])
    })

    test('ekstre: bakiye bankayla tutunca mutabakat damgası atılır, geri al kaldırır', async ({ page }) => {
      await newAccount(page, 'E2E Mutabakat Banka', '10.000')
      const d = addDays(new Date(), -3)
      await page.goto('/ekstre-yukle')
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', [
        'Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', `${trDate(d)};ELEKTRIK FATURASI;300,00;;9.700,00`,
      ].join('\n')))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('Mutabakat Bank')
      await mapper.getByRole('button', { name: 'Devam et · 1 işlem' }).click()
      await expect(page.getByRole('heading', { name: 'Mutabakat Bank · hesap dökümü' })).toBeVisible()
      const offline = page.getByText(/Buluttaki en güncel kayıtlar alınamadı/)
      if (await offline.isVisible()) await offline.click()
      // Bilgisayarda tablo satırının ayrıntı düğmesi, telefonda kartın başlığı
      if (name === 'bilgisayar') await page.getByRole('button', { name: 'ELEKTRIK FATURASI ayrıntısı', exact: true }).click()
      else await page.getByText('ELEKTRIK FATURASI', { exact: true }).first().click()
      const row = page.getByRole('dialog')
      await row.getByRole('radio', { name: 'Gider olarak gir' }).check()
      await row.getByRole('combobox').filter({ hasText: /seç(?!\p{L})/iu }).click()
      await page.getByPlaceholder('Kategori ara...').fill('E2E Fatura')
      await page.getByRole('button', { name: /“E2E Fatura” kategorisini ekle/ }).click()
      await row.getByRole('button', { name: 'Tamam' }).click()
      await page.getByRole('button', { name: /Onayla ve gir · 1 kayıt/ }).click()
      await expect(page.getByText('Ekstre işlendi')).toBeVisible()
      await expect(page.getByTestId('statement-auto-stamp')).toContainText('mutabakat kaydı eklendi')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/statement-stamp-${name}.png` })

      const stamps = () => page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        return new Promise<{ through: string; balance: number; diff: number }[] | null>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as { name: string; reconciliations?: { through: string; balance: number; diff: number }[] | null }[])
            .find(a => a.name === 'E2E Mutabakat Banka')?.reconciliations ?? null)
        })
      })
      expect((await stamps())?.map(s => [s.through, s.balance, s.diff])).toEqual([[iso(d), 9700, 0]])
      await page.getByRole('button', { name: 'Geri al' }).click()
      await expect(page.getByText('Yükleme geri alındı')).toBeVisible()
      expect(await stamps()).toBeNull()
    })
  })
}
