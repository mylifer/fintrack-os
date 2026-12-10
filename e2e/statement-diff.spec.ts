import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount, memFile, trDate, addDays, pickDecision } from './helpers'

/* Fark açıklaması: onaydan ÖNCE ekstre yükleme ekranında ve vadesiz hesap
   dökümünde (kullanıcı talebi, 9 Ara 2026). Kart tarafı: card-diff.spec.ts. */

const csv = (rows: [Date, string, string, string, string][]) =>
  ['Hesap No;TR00 0000', 'İşlem Tarihi;Açıklama;Borç;Alacak;Bakiye', ...rows.map(r => [trDate(r[0]), ...r.slice(1)].join(';'))].join('\n')

async function vadesiz(page: Page) {
  const dlg = await createAccount(page, 'E2E Vadesiz', { opening: '10000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
}

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })

    test('onaydan önce: girilmeyen satır farkı açıklar, "Satırı aç" kararı açar', async ({ page }) => {
      test.setTimeout(180_000)
      await openApp(page)
      await vadesiz(page)
      await page.goto('/ekstre-yukle')
      const d = addDays(new Date(), -5)
      await page.locator('input[type=file][accept*="application/pdf"]').setInputFiles(memFile('banka.csv', csv([
        [d, 'MARKET A KADIKOY', '250,00', '', '9.750,00'],
        [addDays(d, 3), 'ATM PARA CEKME', '500,00', '', '9.250,00'],
      ])))
      const mapper = page.getByTestId('column-mapper')
      await mapper.getByLabel('Ad (isteğe bağlı)').fill('E2E Bank')
      await mapper.getByRole('button', { name: /Devam et · 2 işlem/ }).click()
      await expect(page.getByRole('heading', { name: 'E2E Bank · hesap dökümü' })).toBeVisible()

      await page.getByRole('button', { name: 'Toplu düzenle' }).click()
      const bar = page.getByTestId('bulk-edit-bar')
      await page.getByRole('checkbox', { name: /MARKET A KADIKOY seç/i }).click()
      await bar.getByRole('button', { name: /^Gider olarak gir/ }).click()
      await bar.getByRole('button', { name: 'Bitti' }).click()
      await pickDecision(page, 'ATM para çekme', 'Girme')

      // Kategorisiz gider onaya yazılmaz: fark onu da eksik sayar ve nedenini söyler
      const box = page.getByTestId('card-diff')
      await expect(box).toContainText('fark ₺750,00')
      await box.getByRole('button', { name: 'Farkı açıkla' }).click()
      const blocked = box.getByTestId('card-diff-blocked')
      await expect(blocked).toHaveCount(1)
      await expect(blocked).toContainText('Bu satır şu an girilmeyecek: kategori seçilmedi')
      await expect(box.getByTestId('card-diff-cause').filter({ has: page.getByTestId('card-diff-blocked') })).toContainText('Eksik bilgi')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/diff-blocked-${viewport.width}.png` })

      // Kategori verilince satır girilecek olur: uyarı kalkar, fark ATM'ye iner
      await page.getByRole('button', { name: 'Toplu düzenle' }).click()
      await page.getByRole('checkbox', { name: /MARKET A KADIKOY seç/i }).click()
      await bar.getByRole('combobox').filter({ hasText: 'Kategori seç' }).click()
      await page.getByPlaceholder('Kategori ara...').fill('E2E Market')
      await page.getByRole('button', { name: /“E2E Market” kategorisini ekle/ }).click()
      await expect(bar.getByRole('status')).toHaveText('1 satıra uygulandı')
      await bar.getByRole('button', { name: 'Bitti' }).click()

      await expect(box).toContainText('Hesap bakiyen onaydan sonra da bankayla tutmuyor: fark ₺500,00')
      await expect(blocked).toHaveCount(0)
      const cause = box.getByTestId('card-diff-cause')
      await expect(cause).toHaveCount(1)
      await expect(cause).toContainText('Eksik satır')
      await expect(cause).toContainText('+₺500,00')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/diff-preview-${viewport.width}.png` })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

      await cause.getByRole('button', { name: 'Satırı aç' }).click()
      const dlg = page.getByRole('dialog')
      await expect(dlg).toBeVisible()
      await expect(dlg).toContainText(/ATM/i)
      await page.keyboard.press('Escape')
      await expect(dlg).toHaveCount(0)

    })

    test('vadesiz hesap sayfası: dökümle tutmayan bakiye, iki kez girilen kayıt silinir', async ({ page }) => {
      test.setTimeout(180_000)
      await openApp(page)
      await vadesiz(page)
      const accId = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll()
          q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Vadesiz')!)
        })
        const ts = new Date().toISOString()
        const tx = () => ({
          id: crypto.randomUUID(), type: 'expense', amount: 250, currency: 'TRY', accountId: acc.id, description: 'Market',
          merchant: 'MARKET', date: '2026-11-05', tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        })
        await new Promise((res, rej) => {
          const t = db.transaction('transactions', 'readwrite')
          t.objectStore('transactions').put(tx()); t.objectStore('transactions').put(tx())
          t.oncomplete = res; t.onerror = rej
        })
        const statement = {
          bank: 'custom', bankLabel: 'E2E Bank', type: 'checking', currency: 'TRY', cards: [],
          statementDate: '2026-11-30', dueDate: null, prevStatementDate: null, nextStatementDate: null, nextDueDate: null, summary: null,
          lines: [{ index: 0, date: '2026-11-05', description: 'MARKET', amount: 250, bonus: null, installment: null, foreign: null, kind: 'debit', balance: 9750 }],
          check: { ok: true, computed: 0, expected: 0, diff: 0, issues: [] },
          account: { iban: '', owner: '', periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: 10000, closingBalance: 9750 },
        }
        localStorage.setItem('fintrack:stmt-drafts', JSON.stringify({ v: 2, drafts: [{
          id: 'e2e-vadesiz', workspaceId: acc.workspaceId ?? null, fileName: 'dokum.pdf', statement, accountId: acc.id, choices: {}, edits: {},
          progress: { done: 1, total: 1 }, createdAt: ts, updatedAt: ts, committedAt: ts, createdTxIds: [],
        }] }))
        return acc.id
      })
      await page.goto(`/accounts/${accId}`)

      const box = page.getByTestId('card-diff')
      await expect(box).toContainText('Hesap bakiyen bankayla tutmuyor: fark ₺250,00')
      await box.getByRole('button', { name: 'Farkı açıkla' }).click()
      const cause = box.getByTestId('card-diff-cause')
      await expect(cause).toHaveCount(1)
      await expect(cause).toContainText('İki kez girilmiş')
      await expect(cause).toContainText('Dökümde bir kez')
      await expect(cause).toContainText('−₺250,00')
      if (process.env.SHOT_DIR) await box.screenshot({ path: `${process.env.SHOT_DIR}/diff-checking-${viewport.width}.png` })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

      await cause.getByRole('button', { name: 'Birini sil' }).click()
      await expect(box).toContainText('Hesap bakiyen artık bankayla birebir tutuyor')
      await expect(cause).toContainText('Düzeltildi')
    })
  })
}
