import { test, expect, openApp, createAccount } from './helpers'

/* Bankayla tutmayan bakiye (24 Ara 2026): ekstre onaylandıktan sonra borç
   bozulursa uygulama kendisi söyler; elle karşılaştırma gerekmez. */

for (const [name, viewport] of [['1440', { width: 1440, height: 1000 }], ['390', { width: 390, height: 844 }]] as const) {
  test.describe(`${name} px`, () => {
    test.use({ viewport })
    test('kayıt sonradan bozulunca başlıkta sorun, nedeni ve düzeltmesi', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
        })
        const iso = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
        const ts = new Date().toISOString()
        const tx = (id: string, back: number, amount: number, description: string) => ({
          id, type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: acc.id, description, date: iso(back), tags: [],
          isInstallment: false, approvalStatus: 'approved', createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        })
        await new Promise((res, rej) => {
          const t = db.transaction('transactions', 'readwrite')
          // Ekstrede 1.250; kayıt sonradan 1.000 yapılmış
          t.objectStore('transactions').put(tx('e2e-bank-1', 20, 1000, 'Teknosa'))
          t.objectStore('transactions').put(tx('e2e-bank-2', 15, 400, 'Migros'))
          t.oncomplete = res; t.onerror = rej
        })
        const line = (i: number, back: number, amount: number, description: string) => ({ index: i, card: '1234', date: iso(back), description, amount, section: 'spending' })
        const statement = {
          bank: 'E2E Bank', type: 'credit_card', cards: ['1234'], statementDate: iso(10), prevStatementDate: iso(40), dueDate: null,
          lines: [line(0, 20, 1250, 'Teknosa'), line(1, 15, 400, 'Migros')],
          summary: { previous: 0, spending: 1650, fees: 0, payments: 0, debt: 1650 }, check: { ok: true, expected: 1650, actual: 1650 },
        }
        localStorage.setItem('fintrack:stmt-drafts', JSON.stringify({ v: 2, drafts: [{
          id: '11111111-1111-4111-8111-111111111111', workspaceId: acc.workspaceId ?? null, fileName: 'ekstre.pdf', statement, accountId: acc.id,
          choices: {}, edits: {}, progress: { review: 0, pending: 0, create: 0 }, createdAt: ts, updatedAt: ts, committedAt: ts,
        }] }))
      })
      await page.goto('/dashboard')
      const pill = page.getByTestId('data-health-pill').filter({ visible: true })
      await expect(pill).toHaveText(/1/)
      await page.goto('/settings#veri-sagligi')
      const check = page.getByTestId('bank-balance-check')
      await check.getByRole('button', { name: 'Tara' }).click()
      await expect(check).toContainText('E2E Kart: ₺250,00 fark')
      await expect(check).toContainText('bankada ₺1.650,00, burada ₺1.400,00')
      await check.getByRole('button', { name: 'Nedenini göster' }).click()
      const cause = check.getByTestId('card-diff-cause')
      await expect(cause).toHaveCount(1)
      await expect(cause).toContainText('Teknosa')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      await check.scrollIntoViewIfNeeded()
      if (process.env.SHOT_DIR) await check.screenshot({ path: `${process.env.SHOT_DIR}/bank-balance-${name}.png` })

      await cause.getByRole('button', { name: 'Bankadaki tutarı yaz' }).click()
      await expect(check).toContainText('hepsi bankayla tutuyor')
    })

    /* Uygulamaya, banka uygulamasındaki toplam borçla (gelecek taksitler dahil)
       başlanan kart: o taksitler ekstrede yok, fark sayılmaz (26 Ara 2026). */
    test('açılış borcundaki gelecek taksitler fark sayılmaz', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)
      await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        type Acc = { id: string; name: string; workspaceId?: string }
        const acc = await new Promise<Acc>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as Acc[]).find(a => a.name === 'E2E Kart')!)
        })
        const at = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString()
        const iso = (back: number) => at(back).slice(0, 10)
        const ts = new Date().toISOString()
        const tx = (id: string, back: number, amount: number, description: string) => ({
          id, type: 'expense', amount, amountTry: amount, currency: 'TRY', accountId: acc.id, description, date: iso(back), tags: [],
          isInstallment: false, approvalStatus: 'approved', createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId,
        })
        await new Promise((res, rej) => {
          const t = db.transaction(['accounts', 'transactions'], 'readwrite')
          // Açılış borcu 4.000: bu ayın taksidi (3/6) + gelecek üç taksit
          t.objectStore('accounts').put({ ...acc, initialBalance: -4000, createdAt: at(45), updatedAt: ts })
          t.objectStore('transactions').put(tx('e2e-bank-1', 20, 1000, 'Teknosa'))
          t.objectStore('transactions').put(tx('e2e-bank-2', 15, 400, 'Migros'))
          t.oncomplete = res; t.onerror = rej
        })
        const line = (i: number, back: number, amount: number, description: string) => ({ index: i, card: '1234', date: iso(back), description, amount, section: 'spending' })
        const statement = {
          bank: 'E2E Bank', type: 'credit_card', cards: ['1234'], statementDate: iso(10), prevStatementDate: iso(40), dueDate: null,
          lines: [line(0, 20, 1250, 'Teknosa'), line(1, 15, 400, 'Migros'),
            { ...line(2, 22, 1000, 'Koçtaş'), installment: { index: 3, count: 6, total: 6000 } }],
          summary: { previous: 0, spending: 2650, fees: 0, payments: 0, debt: 2650 }, check: { ok: true, expected: 2650, actual: 2650 },
        }
        localStorage.setItem('fintrack:stmt-drafts', JSON.stringify({ v: 2, drafts: [{
          id: '11111111-1111-4111-8111-111111111111', workspaceId: acc.workspaceId ?? null, fileName: 'ekstre.pdf', statement, accountId: acc.id,
          choices: {}, edits: {}, progress: { review: 0, pending: 0, create: 0 }, createdAt: ts, updatedAt: ts, committedAt: ts,
        }] }))
      })
      await page.goto('/settings#veri-sagligi')
      const check = page.getByTestId('bank-balance-check')
      await check.getByRole('button', { name: 'Tara' }).click()
      // Yalnız gerçek fark (Teknosa 1.250 / 1.000) kalır; eskiden 2.750 ₺ yazardı
      await expect(check).toContainText('E2E Kart: ₺250,00 fark')
      await expect(check).toContainText('gelecek taksitler hariç: ₺3.000,00')
      await check.getByRole('button', { name: 'Nedenini göster' }).click()
      const cause = check.getByTestId('card-diff-cause')
      await expect(cause).toHaveCount(1)
      await expect(cause).toContainText('Teknosa')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      if (process.env.SHOT_DIR) await check.screenshot({ path: `${process.env.SHOT_DIR}/bank-opening-${name}.png` })
      await cause.getByRole('button', { name: 'Bankadaki tutarı yaz' }).click()
      await expect(check).toContainText('hepsi bankayla tutuyor')
    })
  })
}
