import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount } from './helpers'

/* Kart farkını açıklama (kullanıcı seçimi A, Ara 2026): kartın son yüklenen
   ekstresi sistemle tutmuyorsa kart sayfası farkın nedenlerini listeler;
   kesin olanlar tek tıkla düzeltilir, eksik satır işlem formunu doldurup açar. */

async function seed(page: Page): Promise<string> {
  const dlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const accId = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const ts = new Date().toISOString()
    const ws = acc.workspaceId
    const tx = (p: Record<string, unknown>) => ({
      id: crypto.randomUUID(), type: 'expense', currency: 'TRY', accountId: acc.id, tags: [],
      createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false, ...p,
    })
    const mm = (i: number, date: string) => tx({ description: 'MediaMarkt', merchant: 'MEDIAMARKT', amount: 750, date, isInstallment: true, installGroupId: 'e2e-mm', installIndex: i, installTotal: 6 })
    const rows = [
      tx({ description: 'Eski borç', amount: 9250, date: '2026-10-01' }),
      mm(2, '2026-10-13'), mm(3, '2026-11-16'), mm(4, '2026-12-16'),
      tx({ description: 'Trendyol', merchant: 'TRENDYOL', amount: 1483, date: '2026-11-02' }),
      tx({ description: 'Migros', merchant: 'MIGROS', amount: 412.5, date: '2026-11-03' }),
      tx({ description: 'Migros', merchant: 'MIGROS', amount: 412.5, date: '2026-11-03' }),
      tx({ description: 'A101', merchant: 'A101', amount: 100, date: '2026-11-05' }),
    ]
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      for (const r of rows) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    const line = (index: number, p: Record<string, unknown>) => ({ index, date: null, description: '', amount: 0, bonus: null, installment: null, foreign: null, kind: 'purchase', ...p })
    const lines = [
      line(0, { description: 'ÖNCEKİ DÖNEMDEN DEVİR', amount: 10000, kind: 'carry' }),
      line(1, { date: '2026-11-02', description: 'TRENDYOL', amount: -1483, kind: 'refund' }),
      line(2, { date: '2026-11-03', description: 'MIGROS', amount: 412.5 }),
      line(3, { date: '2026-08-16', description: 'MEDIAMARKT', amount: 750, installment: { index: 3, count: 6, total: 4500 } }),
      line(4, { description: 'FAIZ + BSMV', amount: 48.25, kind: 'fee' }),
      line(5, { date: '2026-11-05', description: 'A101', amount: 100 }),
    ]
    const statement = {
      bank: 'garanti', bankLabel: 'Garanti BBVA', type: 'credit_card', currency: 'TRY', cards: ['1234'],
      statementDate: '2026-11-14', dueDate: '2026-11-24', prevStatementDate: '2026-10-14', nextStatementDate: null, nextDueDate: null,
      summary: { previous: 10000, spending: 1310.75, fees: 48.25, payments: 1483, debt: 9827.75, minPayment: null },
      lines, check: { ok: true, computed: 9827.75, expected: 9827.75, diff: 0, issues: [] },
    }
    localStorage.setItem('fintrack:stmt-drafts', JSON.stringify({ v: 2, drafts: [{
      id: 'e2e-diff', workspaceId: ws ?? null, fileName: 'ekstre.pdf', statement, accountId: acc.id, choices: {}, edits: {},
      progress: { done: 6, total: 6 }, createdAt: ts, updatedAt: ts, committedAt: ts, createdTxIds: [],
    }] }))
    return acc.id
  })
  await page.goto(`/accounts/${accId}`)
  return accId
}

const live = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
  return new Promise<{ description: string; amount: number; date: string; installIndex?: number }[]>(r => {
    const q = db.transaction('transactions').objectStore('transactions').getAll()
    q.onsuccess = () => r((q.result as { description: string; amount: number; date: string; deleted_at?: string | null; installIndex?: number }[]).filter(t => !t.deleted_at))
  })
})

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('nedenler listelenir, kesinler tek tıkla düzeltilir, eksik satır formu doldurur', async ({ page }) => {
      test.setTimeout(180_000)
      await openApp(page)
      await seed(page)

      const box = page.getByTestId('card-diff')
      await expect(box).toContainText('fark ₺2.580,25')
      await box.getByRole('button', { name: 'Farkı açıkla' }).click()
      const causes = box.getByTestId('card-diff-cause')
      await expect(causes).toHaveCount(4)
      await expect(causes.nth(0)).toContainText('Ters yönde iade')
      await expect(causes.nth(0)).toContainText('+₺2.966,00')
      await expect(causes.nth(1)).toContainText('Kaymış taksit')
      await expect(causes.nth(2)).toContainText('İki kez girilmiş')
      await expect(causes.nth(3)).toContainText('Eksik satır')
      await expect(box).toContainText('farkın tamamını açıklıyor')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/card-diff-${viewport.width}.png` })
      if (viewport.width < 500) expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

      await box.getByRole('button', { name: 'Kesin olan 3 nedeni düzelt' }).click()
      await expect(box.getByText('Düzeltildi')).toHaveCount(3)
      await expect(box).toContainText('fark ₺48,25')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/card-diff-fixed-${viewport.width}.png` })

      const txs = await live(page)
      expect(txs.find(t => t.description === 'Trendyol')?.amount).toBe(-1483)
      expect(txs.filter(t => t.description === 'Migros')).toHaveLength(1)
      expect(txs.find(t => t.description === 'MediaMarkt' && t.installIndex === 3)?.date).toBe('2026-11-14')
      expect(txs.find(t => t.description === 'MediaMarkt' && t.installIndex === 4)?.date).toBe('2026-12-14')

      // Eksik satır: işlem formu bankanın satırıyla dolu açılır; Esc kapatır
      await causes.nth(3).getByRole('button', { name: 'Ekle' }).click()
      const dlg = page.getByRole('dialog')
      await expect(dlg).toBeVisible()
      await expect(dlg.locator('input[value="FAIZ + BSMV"]')).toHaveCount(1)
      await expect(dlg.locator('input[value="48,25"]')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(dlg).toHaveCount(0)
    })

    test('ana sayfa farkı haber verir; "Bu değil" tahmini gizler ve hatırlanır', async ({ page }) => {
      test.setTimeout(180_000)
      await openApp(page)
      const accId = await seed(page)
      await expect(page.getByTestId('card-diff')).toContainText('fark ₺2.580,25')

      await page.goto('/dashboard')
      const alert = viewport.width < 500
        ? page.getByTestId('mobile-alerts').getByRole('link', { name: /E2E Kart bankayla tutmuyor/ })
        : page.getByTestId('bank-diff-alert').getByRole('link', { name: /E2E Kart · fark ₺2\.580,25/ })
      await expect(alert).toBeVisible()
      if (viewport.width < 500) await expect(alert).toContainText('fark ₺2.580,25 · 14 Kas ekstresi')
      if (process.env.SHOT_DIR) {
        await alert.evaluate(el => el.scrollIntoView({ block: 'center' }))
        await page.screenshot({ path: `${process.env.SHOT_DIR}/diff-alert-${viewport.width}.png` })
      }
      await alert.click()
      await expect(page).toHaveURL(new RegExp(`/accounts/${accId}\\?fark=1`))

      // Uyarıdan gelince açıklama açık gelir
      const box = page.getByTestId('card-diff')
      const causes = box.getByTestId('card-diff-cause')
      await expect(causes).toHaveCount(4)
      // Yalnız olası neden gizlenebilir (eksik satır); kesinlerde bağlantı yok
      await expect(box.getByTestId('card-diff-dismiss')).toHaveCount(1)
      await causes.nth(3).getByTestId('card-diff-dismiss').click()
      await expect(causes).toHaveCount(3)
      await expect(box.getByTestId('card-diff-unexplained')).toContainText('−₺48,25')
      await expect(box.getByTestId('card-diff-hidden')).toContainText('1 tahmini')
      await expect(box).toContainText('fark ₺2.580,25')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/diff-dismissed-${viewport.width}.png` })
      if (viewport.width < 500) expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

      // Sayfa yenilense de hatırlanır; "Geri getir" geri koyar
      await page.reload()
      await expect(causes).toHaveCount(3)
      await box.getByRole('button', { name: 'Geri getir' }).click()
      await expect(causes).toHaveCount(4)
      await expect(box.getByTestId('card-diff-unexplained')).toHaveCount(0)
    })
  })
}
