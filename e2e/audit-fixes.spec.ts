import { test, expect, openApp, createAccount, iso, pad } from './helpers'
import type { Page } from '@playwright/test'

/* Değerlendirme (7 Ara 2026) düzeltmeleri: uygulamadan önce ödenmiş kredi
   taksitleri "Gecikti" görünmez; masaüstü ana sayfa bütçeleri gösterir. */

async function seed(page: Page, fn: (args: { ws?: string; acc: string; [k: string]: unknown }) => Record<string, unknown[]>, extra: Record<string, unknown> = {}) {
  await page.evaluate(async ({ fnSrc, extra }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const rows = (0, eval)(fnSrc)({ ws: acc.workspaceId, acc: acc.id, ...extra }) as Record<string, unknown[]>
    await new Promise((res, rej) => {
      const t = db.transaction(Object.keys(rows), 'readwrite')
      for (const [store, list] of Object.entries(rows)) for (const r of list) t.objectStore(store).put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, { fnSrc: fn.toString(), extra })
}

async function setup(page: Page) {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
}

test('kredi: borç eklenirken girilen ödenmiş taksitler gecikmiş görünmez', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await setup(page)
  // 5 ay önce başlamış 12 taksitli kredi, 5 taksit (25.000) ödenmiş, uygulamada ödeme işlemi yok
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth() - 5, Math.min(now.getDate() + 1, 28))
  await seed(page, ({ ws, acc, startDate }) => ({
    debts: [{
      id: crypto.randomUUID(), name: 'E2E Konut Kredisi', type: 'bank_loan', direction: 'owe',
      totalAmount: 60000, paidAmount: 25000, paidInstallments: 5, startDate, monthlyPayment: 5000,
      totalInstallments: 12, accountId: acc, isSettled: false, createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), workspaceId: ws,
    }],
  }), { startDate: iso(start) })
  await page.goto('/payments')
  await expect(page.locator('text=E2E Konut Kredisi >> visible=true').first()).toBeVisible()
  await expect(page.getByText('Gecikti')).toHaveCount(0)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/audit-loan-phone.png` })
  await page.goto('/dashboard')
  await page.waitForTimeout(1500)
  await expect(page.getByText(/gecik/i)).toHaveCount(0)
})

test('masaüstü ana sayfa: tanımlı bütçe "bütçe yok" demez', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await setup(page)
  const now = new Date()
  await seed(page, ({ ws, acc, day }) => {
    const ts = new Date().toISOString()
    const cat = { id: crypto.randomUUID(), name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws }
    return {
      categories: [cat],
      budgets: [{ id: crypto.randomUUID(), categoryId: cat.id, categoryName: cat.name, amount: 1000, period: 'monthly', rollover: false, alertThreshold: 80, workspaceId: ws }],
      transactions: [{ id: crypto.randomUUID(), type: 'expense', amount: 400, currency: 'TRY', accountId: acc, categoryId: cat.id,
        description: 'Market', date: day, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false }],
    }
  }, { day: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01` })
  await page.goto('/dashboard')
  await page.waitForTimeout(2000)
  await expect(page.getByText('Bu ay için bütçe tanımlı değil')).toHaveCount(0)
  await expect(page.getByText('E2E Market').first()).toBeVisible()
})

test('borç onarımı: iki cihazdan girilen ödemenin düşen kısmı geri gelir (geri alınabilir)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await setup(page)
  await seed(page, ({ ws, acc }) => {
    const ts = new Date().toISOString()
    const debtId = 'e2e-debt-1'
    const pay = (id: string, amount: number) => ({ id, type: 'transfer', amount, currency: 'TRY', accountId: acc, debtId,
      description: 'Kredi ödemesi', date: ts.slice(0, 10), isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: ws })
    return {
      debts: [{ id: debtId, name: 'E2E Taşıt Kredisi', type: 'bank_loan', direction: 'owe', totalAmount: 10000, paidAmount: 2000,
        paidInstallments: 1, startDate: ts.slice(0, 10), isSettled: false, createdAt: ts, updatedAt: ts, workspaceId: ws, accountId: acc }],
      transactions: [pay('e2e-p1', 1000), pay('e2e-p2', 2000)],
    }
  })
  // Telefonda Ayarlar bölüm bölüm açılır: Veri Yönetimi'ne doğrudan adresle
  await page.goto('/settings#veri-yonetimi')
  await page.waitForTimeout(2000) // store'lar Dexie'den yüklensin
  const card = page.locator('[data-testid="debt-paid-repair"] >> visible=true').first()
  await card.getByRole('button', { name: 'Tara' }).click()
  await expect(card).toContainText('E2E Taşıt Kredisi')
  await expect(card).toContainText('₺3.000,00')
  if (process.env.SHOT_DIR) { await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT_DIR}/audit-debt-repair-phone.png` }) }
  await card.getByRole('button', { name: 'Onar' }).click()
  await expect(card).toContainText('1 borç düzeltildi')
  const paid = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    return new Promise<number>(r => { const q = db.transaction('debts').objectStore('debts').get('e2e-debt-1'); q.onsuccess = () => r(q.result.paidAmount) })
  })
  expect(paid).toBe(3000)
  await card.getByRole('button', { name: 'Tara' }).click()
  await expect(card).toContainText('Düzeltilecek borç yok')
})

test('hesap silme: öteki hesapların bakiye değişimi önceden gösterilir', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await setup(page)
  const dlg = await createAccount(page, 'E2E Eski Kart')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const accs = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
    })
    const bank = accs.find(a => a.name === 'E2E Banka')!, card = accs.find(a => a.name === 'E2E Eski Kart')!
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      t.objectStore('transactions').put({ id: 'e2e-kart-odeme', type: 'transfer', amount: 6000, currency: 'TRY', accountId: bank.id,
        toAccountId: card.id, description: 'Kart ödemesi', date: ts.slice(0, 10), isInstallment: false, createdAt: ts, updatedAt: ts, workspaceId: bank.workspaceId })
      t.oncomplete = res; t.onerror = rej
    })
  })
  await page.reload()
  await page.getByRole('link', { name: 'E2E Eski Kart hesap detayı', exact: true }).last().click()
  await expect(page.locator('header h1').first()).toHaveText('E2E Eski Kart')
  await page.getByRole('button', { name: 'Düzenle' }).first().click()
  const form = page.getByRole('dialog', { name: 'Hesabı Düzenle' })
  await expect(form).toBeVisible()
  const del = form.getByRole('button', { name: 'Hesabı Sil' })
  await del.scrollIntoViewIfNeeded()
  await del.click()
  const impacts = page.getByTestId('account-delete-impacts')
  await expect(impacts).toContainText('E2E Banka')
  await expect(impacts).toContainText('+₺6.000,00')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/audit-account-delete.png` })
  await page.keyboard.press('Escape')
})
