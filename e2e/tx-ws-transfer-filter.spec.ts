import { test, expect, openApp, iso } from './helpers'

/* Başka çalışma alanına yapılan transfer (defterde gider/gelir tipli bacak)
   "Transfer" filtresinde görünür, "Gider"de görünmez (13 Ara 2026). */

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('çalışma alanları arası transfer Transfer filtresinde', async ({ page }) => {
      await openApp(page)
      const today = iso(new Date())
      await page.evaluate(async (today) => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const cats = await new Promise<{ workspaceId?: string }[]>(r => { const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result) })
        const ws = cats[0]?.workspaceId
        const ts = new Date().toISOString()
        const acc = { id: 'e2e-wst-acc', name: 'E2E Vadesiz', type: 'checking', currency: 'TRY', balance: 0, initialBalance: 0, color: '#16a34a', isArchived: false, createdAt: ts, workspaceId: ws }
        const tx = (id: string, type: string, amount: number, description: string, extra = {}) => ({
          id, type, amount, currency: 'TRY', accountId: acc.id, description, date: today, tags: [],
          createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false, ...extra,
        })
        await new Promise((res, rej) => {
          const t = db.transaction(['accounts', 'transactions'], 'readwrite')
          t.objectStore('accounts').put(acc)
          const s = t.objectStore('transactions')
          s.put(tx('e2e-wst-1', 'expense', 750, 'Şirkete aktarım', { workspaceTransferId: 'e2e-link', peerWorkspaceId: 'baska-alan' }))
          s.put(tx('e2e-wst-2', 'expense', 40, 'Simit Sarayı'))
          t.oncomplete = res; t.onerror = rej
        })
      }, today)
      await page.goto('/transactions')
      const row = (t: string) => page.getByText(t, { exact: true }).filter({ visible: true })
      await expect(row('Şirkete aktarım')).toHaveCount(1)
      const pick = async (v: string) => {
        if (name === 'telefon') {
          await page.getByRole('button', { name: /^Filtrele/ }).click()
          const dlg = page.getByRole('dialog', { name: 'Filtrele ve sırala' })
          await dlg.getByRole('combobox').first().click()
          await page.getByRole('option', { name: v, exact: true }).click()
          await dlg.getByRole('button', { name: /işlemi göster$/ }).click()
          await expect(dlg).toHaveCount(0)
        } else {
          await page.getByRole('combobox').filter({ visible: true }).first().click()
          await page.getByRole('option', { name: v, exact: true }).click()
        }
      }
      await pick('Transfer')
      await expect(row('Şirkete aktarım')).toHaveCount(1)
      await expect(row('Simit Sarayı')).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/ws-transfer-filter-${name}.png` })
      await pick('Gider')
      await expect(row('Simit Sarayı')).toHaveCount(1)
      await expect(row('Şirkete aktarım')).toHaveCount(0)
    })
  })
}
