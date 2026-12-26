import { test, expect, openApp, addDays, iso } from './helpers'
import type { Page } from '@playwright/test'

/* Tek cümleyle işlem: "Migros 250 Bonus" formu doldurur, Enter kaydeder.
   Kuralın kendisi src/lib/quick-entry.test.ts'te; burada ekran ve kayıt. */

const VIEWPORTS = [['bilgisayar', { width: 1400, height: 950 }], ['telefon', { width: 390, height: 844 }]] as const
type Tx = { description: string; amount: number; type: string; accountId: string; categoryId?: string; date: string; installTotal?: number }

async function seed(page: Page) {
  await page.evaluate(async (day) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const ts = '2026-01-01T09:00:00.000Z'
    const acc = (id: string, name: string, type: string) => ({ id, name, type, currency: 'TRY', balance: 0, initialBalance: 1000, color: '#1A5CA3', isArchived: false, createdAt: ts, updatedAt: ts })
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'categories', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(acc('qs-nakit', 'Nakit', 'cash'))
      t.objectStore('accounts').put(acc('qs-bonus', 'Garanti Bonus', 'credit_card'))
      t.objectStore('accounts').put(acc('qs-vadesiz', 'Garanti Vadesiz', 'checking'))
      t.objectStore('categories').put({ id: 'qs-market', name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999 })
      t.objectStore('transactions').put({ id: 'qs-old', type: 'expense', amount: 90, currency: 'TRY', accountId: 'qs-nakit', categoryId: 'qs-market', description: 'Migros', date: day, tags: [], isInstallment: false, createdAt: ts, updatedAt: ts })
      t.objectStore('categories').put({ id: 'qs-maas', name: 'E2E Maaş', icon: '💼', color: '#16a34a', scope: 'income', isSystem: false, sortOrder: 999 })
      t.objectStore('transactions').put({ id: 'qs-old2', type: 'income', amount: 500, currency: 'TRY', accountId: 'qs-nakit', categoryId: 'qs-maas', description: 'Maaş', date: day, tags: [], isInstallment: false, createdAt: ts, updatedAt: ts })
      t.oncomplete = res; t.onerror = rej
    })
  }, iso(addDays(new Date(), -20)))
  await page.goto('/transactions')
  await page.waitForTimeout(1000)
}

const added = (page: Page): Promise<Tx[]> => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
  const all = await new Promise<(Tx & { id: string })[]>(r => { const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result) })
  return all.filter(t => !t.id.startsWith('qs-old'))
})

for (const [name, viewport] of VIEWPORTS) {
  test.describe(name, () => {
    test.use({ viewport })

    test('cümle formu doldurur, Enter kaydeder', async ({ page }) => {
      await openApp(page)
      await seed(page)
      const open = () => page.getByRole('button', { name: /^(\+ ?Ekle|İşlem ekle)$/ }).filter({ visible: true }).first().click()
      await open()
      const dlg = page.getByRole('dialog')
      const line = dlg.getByLabel('Tek cümleyle yaz')
      const desc = dlg.getByPlaceholder('Migros, Maaş, Kira...')

      // İki hesaba uyan ad: hesap seçilmez, söylenir
      await line.pressSequentially('migros 250 garanti')
      await expect(dlg.getByText(/“garanti” birden çok hesabına uyuyor/)).toBeVisible()
      await line.fill('dün migros 1.250,50 bonus')
      await expect(dlg.getByText(/birden çok hesabına/)).toHaveCount(0)
      await expect(desc).toHaveValue('Migros')
      await expect(dlg.getByText('Garanti Bonus')).toBeVisible()
      await expect(dlg.getByText('E2E Market')).toBeVisible()
      await expect(dlg.getByText('1.250,5').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/quick-${name}.png` })
      await line.press('Enter')
      await expect(dlg).toHaveCount(0)
      expect(await added(page)).toEqual([expect.objectContaining({
        description: 'Migros', amount: 1250.5, type: 'expense', accountId: 'qs-bonus', categoryId: 'qs-market', date: iso(addDays(new Date(), -1)),
      })])

      // Bir dahakine cümle alanı hazır; "dün" bu işleme taşınmaz
      await open()
      await expect(line).toBeFocused()
      await line.fill('Teknosa 6.000 3 taksit')
      await expect(dlg.getByRole('button', { name: 'Taksitli' })).toBeVisible()
      // Elle seçilen değer cümle sürerken korunur
      await desc.fill('Kulaklık')
      await line.fill('Teknosa 6.300 3 taksit')
      await expect(desc).toHaveValue('Kulaklık')
      await expect(dlg.getByText('6.300').first()).toBeVisible()
      // Cümle silinince form eski hâline döner
      await line.fill('')
      await expect(dlg.getByText('6.300')).toHaveCount(0)
      await line.fill('garanti vadesizden nakite 500')
      await line.press('Enter')
      await expect(dlg).toHaveCount(0)
      expect((await added(page)).find(t => t.type === 'transfer')).toMatchObject({
        accountId: 'qs-vadesiz', toAccountId: 'qs-nakit', amount: 500, date: iso(new Date()),
      })
    })

    test('art arda eklemede cümlenin türü ve tarihi sonrakine taşınmaz', async ({ page }) => {
      await openApp(page)
      await seed(page)
      await page.getByRole('button', { name: /^(\+ ?Ekle|İşlem ekle)$/ }).filter({ visible: true }).first().click()
      const dlg = page.getByRole('dialog')
      const line = dlg.getByLabel('Tek cümleyle yaz')
      await dlg.getByText('Art arda ekle').click()
      await line.fill('dün maaş 51000 nakit')
      await line.press('Enter')
      await expect(line).toHaveValue('')
      await expect(line).toBeFocused()
      await line.fill('migros 90')
      await line.press('Enter')
      await expect(line).toHaveValue('')
      const rows = await added(page)
      expect(rows).toHaveLength(2)
      expect(rows.find(t => t.type === 'income')).toMatchObject({ description: 'Maaş', amount: 51000, date: iso(addDays(new Date(), -1)) })
      expect(rows.find(t => t.type === 'expense')).toMatchObject({ description: 'Migros', amount: 90, accountId: 'qs-nakit', date: iso(new Date()) })
    })
  })
}
