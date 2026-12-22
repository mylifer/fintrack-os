import type { Page } from '@playwright/test'
import { test, expect, openApp } from './helpers'

/* Bunu alsam ne olur, taksit bitişleri, banka masrafları, Yıl Özeti ve
   beklenen iade (kullanıcı seçimi, 22 Ara 2026). Gün sabit: yıl sonu/başında
   test kırılmasın. */

const shot = async (page: Page, name: string) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(over, `${name}: yana kayma yok`).toBeLessThanOrEqual(1)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true })
}

async function seed(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00'))
  await openApp(page)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => { const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result) })
    const ws = cats[0]?.workspaceId
    const ts = '2026-12-01T10:00:00.000Z'
    const market = cats.find(c => /market/i.test(c.name))?.id
    const acc = (id: string, name: string, type: string, extra: object) => ({ id, name, type, currency: 'TRY', balance: 0, initialBalance: 0, color: '#16a34a', isArchived: false, createdAt: ts, workspaceId: ws, ...extra })
    let n = 0
    const tx = (date: string, amount: number, description: string, extra: object = {}) => ({
      id: `e2e-mi-${n++}`, type: 'expense', amount, currency: 'TRY', accountId: 'e2e-mi-kart', description, date, tags: [],
      createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false, ...extra,
    })
    const plan = (g: string, name: string, amount: number, dates: string[]) => dates.map((d, i) =>
      tx(d, amount, name, { isInstallment: true, installGroupId: g, installIndex: i + 1, installTotal: dates.length, approvalStatus: 'approved' }))
    const rows = [
      tx('2026-01-15', 60000, 'Maaş', { type: 'income', accountId: 'e2e-mi-banka' }),
      tx('2026-06-15', 60000, 'Maaş', { type: 'income', accountId: 'e2e-mi-banka' }),
      tx('2025-06-15', 50000, 'Maaş', { type: 'income', accountId: 'e2e-mi-banka' }),
      tx('2025-06-20', 8000, 'Migros', { merchant: 'Migros', categoryId: market }),
      tx('2026-06-20', 12000, 'Migros', { merchant: 'Migros', categoryId: market }),
      tx('2026-09-20', 7000, 'Migros', { merchant: 'Migros', categoryId: market }),
      tx('2026-03-05', 900, 'Kart Aidatı'),
      tx('2026-04-05', 120.5, 'Gecikme Faizi'),
      tx('2026-04-06', 2500, 'Muhasebe ücreti', { accountId: 'e2e-mi-banka' }),
      tx('2026-12-10', 1250, 'Trendyol ayakkabı', { id: 'e2e-mi-alim', merchant: 'Trendyol' }),
      ...plan('e2e-mi-tv', 'Televizyon', 1000, ['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10']),
      ...plan('e2e-mi-kol', 'Koltuk', 500, ['2026-12-05', '2027-01-05', '2027-02-05', '2027-03-05']),
    ]
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(acc('e2e-mi-kart', 'E2E Kart', 'credit_card', { creditLimit: 100000 }))
      t.objectStore('accounts').put(acc('e2e-mi-banka', 'E2E Vadesiz', 'checking', {}))
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  })
}

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })

    test('tahmin: deneme alımı ve taksit bitişleri', async ({ page }) => {
      await seed(page)
      await page.goto('/forecast')
      const ends = page.getByTestId('installment-ends')
      await expect(ends.getByTestId('installment-end-month')).toHaveCount(2)
      await expect(ends.getByTestId('installment-end-month').first()).toContainText('Şubat 2027')
      await expect(ends.getByTestId('installment-end-month').first()).toContainText('₺1.000,00 rahatlıyorsun')
      await expect(ends.getByTestId('installment-end-month').last()).toContainText('taksidin kalmıyor')
      await shot(page, `mi-tahmin-${name}`)

      await page.getByRole('button', { name: 'Bunu alsam ne olur?' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Tutar').fill('6000')
      await dialog.getByLabel('Taksit').click()
      await page.getByRole('option', { name: '3 taksit', exact: true }).click()
      const result = dialog.getByTestId('sim-result')
      await expect(result).toContainText('₺2.000,00')
      await expect(result.getByTestId('sim-month')).toHaveCount(3)
      await expect(result.getByTestId('sim-month').nth(1)).toContainText('₺1.500,00')
      await expect(result.getByTestId('sim-month').nth(1)).toContainText('₺3.500,00')
      await shot(page, `mi-alsam-${name}`)
      await dialog.getByLabel('Nereden ödeyeceksin?').click()
      await page.getByRole('option', { name: 'E2E Vadesiz' }).click()
      await expect(dialog.getByLabel('Taksit')).toHaveCount(0)
      await expect(result).toContainText('Hesap bakiyesi')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      const saved = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        return new Promise<number>(r => { const q = db.transaction('transactions').objectStore('transactions').count(); q.onsuccess = () => r(q.result) })
      })
      expect(saved, 'deneme hiçbir kayıt yazmaz').toBe(18)
    })

    test('raporlar: yıl özeti ve banka masrafları', async ({ page }) => {
      await seed(page)
      await page.goto('/reports')
      await expect(page.getByText('Nakit Akışı').first()).toBeVisible()
      await shot(page, `mi-raporlar-${name}`)
      await page.getByRole('link', { name: 'Yıl Özeti' }).click()
      const y = page.getByTestId('year-summary')
      await expect(y).toContainText('₺120.000,00')
      await expect(y).toContainText('Migros')
      await expect(y).toContainText('₺19.000,00')
      await expect(y).toContainText('₺1.020,50')
      await expect(y).toContainText('Haziran')
      await shot(page, `mi-yil-${name}`)
      await y.getByRole('link', { name: 'Ayrıntı' }).click()
      const f = page.getByTestId('bank-fees')
      await expect(f).toContainText('Kart aidatı')
      await expect(f).toContainText('Mart')
      await expect(f).not.toContainText('Muhasebe')
      await shot(page, `mi-banka-${name}`)
      await page.getByRole('button', { name: 'Önceki yıl' }).click()
      await expect(page.getByText('2025 yılında banka masrafı yok')).toBeVisible()
    })

    test('beklenen iade: işaretle, gecik, iade girince kapan', async ({ page }) => {
      await seed(page)
      await page.goto('/transactions')
      const openRefund = async () => {
        if (name === 'telefon') {
          await page.getByRole('button', { name: 'Trendyol ayakkabı işlemleri' }).filter({ visible: true }).first().click()
          await page.getByRole('button', { name: 'İade işle' }).click()
        } else {
          const row = page.locator('.group').filter({ hasText: 'Trendyol ayakkabı' }).first()
          await row.hover()
          await row.getByTitle('İade İşle').click()
        }
      }
      await openRefund()
      const dialog = page.getByRole('dialog').filter({ hasText: 'İade İşle' })
      await dialog.getByRole('button', { name: 'Bekliyorum' }).click()
      await shot(page, `mi-iade-${name}`)
      await dialog.getByRole('button', { name: 'İadeyi Bekle' }).click()
      await expect(dialog).toHaveCount(0)

      const bell = page.getByRole('button', { name: /^Bildirimler/ }).filter({ visible: true })
      await bell.click()
      const row = page.getByTestId('notif-refund')
      await expect(page.getByText('Beklenen iadeler — 1')).toBeVisible()
      await expect(row).toContainText('bugünden beri iade bekleniyor')
      await page.keyboard.press('Escape')

      await page.clock.setFixedTime(new Date('2027-01-10T10:00:00'))
      await page.reload()
      await bell.click()
      await expect(row).toContainText('İade gelmedi')
      await expect(row).toContainText('19 gündür')
      await shot(page, `mi-bildirim-${name}`)
      await row.getByRole('button', { name: 'İade geldi' }).click()
      await expect(dialog.getByTestId('refund-waiting')).toContainText('₺1.250,00')
      await dialog.getByRole('button', { name: 'İadeyi Onayla' }).click()
      await expect(dialog).toHaveCount(0)
      await bell.click()
      await expect(row).toHaveCount(0)
    })
  })
}
