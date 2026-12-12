import { test, expect, openApp, createAccount } from './helpers'

/* Yüklenen Ekstreler hesaba göre gruplanır (kullanıcı seçimi E, 12 Ara 2026):
   her hesap kendi kutusunda, başlıkta ad · banka · kaç belge · son tutar;
   içeride dönem satırları. İkincil işlemler satırdaki ⋯ menüsünde (Esc ile
   kapanır). Eskiden her ekstre ayrı kart ve dört düğmeydi. */

const draft = (id: string, accountId: string, o: { file: string; end: string; prev: string; due: string; debt: number; lines: number; made: number; at: string }) => ({
  id, workspaceId: null, fileName: o.file, accountId, choices: {}, edits: {},
  progress: { review: 0, pending: 0, create: 0 },
  createdAt: '2026-11-01T10:00:00Z', updatedAt: o.at, committedAt: o.at,
  createdTxIds: Array.from({ length: o.made }, (_, k) => `${id}-tx${k}`),
  statement: {
    bank: 'garanti', bankLabel: 'Garanti BBVA', type: 'credit_card', currency: 'TRY', cards: ['9010'],
    statementDate: o.end, dueDate: o.due, prevStatementDate: o.prev,
    nextStatementDate: null, nextDueDate: null, provisional: false,
    summary: { previous: 0, spending: 0, fees: 0, payments: 0, debt: o.debt, minPayment: null },
    lines: Array.from({ length: o.lines }, (_, k) => ({ index: k, date: o.end, description: 'X', amount: 10, bonus: null, installment: null, foreign: null, kind: 'purchase' })),
    check: { ok: true, computed: 0, expected: 0, diff: 0, issues: [] },
  },
})

for (const [name, viewport] of [['bilgisayar', { width: 1440, height: 1000 }], ['telefon', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport })
    test('yüklenen ekstreler hesaba göre gruplanır, işlemler ⋯ menüsünde', async ({ page }) => {
      await openApp(page)
      const dlg = await createAccount(page, 'E2E Grup Kart', { type: 'Kredi Kartı' })
      await dlg.locator('[id="kredi-limiti"]').fill('50000')
      await dlg.getByRole('button', { name: 'Kaydet' }).click()
      await expect(dlg).toHaveCount(0)

      const accountId = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
        const accs = await new Promise<{ id: string; name: string }[]>(r => {
          const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
        })
        return accs.find(a => a.name === 'E2E Grup Kart')!.id
      })
      await page.evaluate(([acc, mk]) => {
        const fn = new Function('return ' + mk)() as (id: string, a: string, o: Record<string, unknown>) => unknown
        localStorage.setItem('fintrack:stmt-drafts', JSON.stringify({ v: 2, drafts: [
          fn('e2e-kasim', acc, { file: 'kasim.pdf', end: '2026-11-18', prev: '2026-10-18', due: '2026-11-28', debt: 18940.5, lines: 73, made: 31, at: '2026-11-20T09:05:00Z' }),
          fn('e2e-ekim', acc, { file: 'ekim.pdf', end: '2026-10-18', prev: '2026-09-18', due: '2026-10-28', debt: 12420, lines: 64, made: 28, at: '2026-10-19T08:40:00Z' }),
        ] }))
      }, [accountId, draft.toString()] as const)

      await page.goto('/ekstre-yukle/yuklenenler')

      // Tek hesap kutusu: başlıkta ad, banka ve belge sayısı; sağda son tutar
      const head = page.getByText('Garanti BBVA · 2 belge').locator('..')
      await expect(head).toContainText('E2E Grup Kart')
      await expect(page.getByText('son dönem borcu')).toBeVisible()

      // İki dönem satırı, her biri kendi tutarıyla
      await expect(page.getByText('19 Eki – 18 Kas 2026')).toBeVisible()
      await expect(page.getByText('19 Eyl – 18 Eki 2026')).toBeVisible()
      await expect(page.getByText(/73 satır · 31 kayıt girildi/)).toBeVisible()
      await expect(page.getByText(/64 satır · 28 kayıt girildi/)).toBeVisible()
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/grup-${name}.png`, fullPage: true })

      // İkincil işlemler menüde; Esc ile kapanır (AGENTS kuralı)
      const menuButton = page.getByRole('button', { name: 'Ekstre işlemleri' }).first()
      await menuButton.click()
      await expect(page.getByRole('menuitem', { name: 'Satırlar ve kararlar' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Listeden kaldır' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menuitem', { name: 'Satırlar ve kararlar' })).toHaveCount(0)

      // Satıra tıklamak ekstrenin işlemlerini açar
      await page.getByText('19 Eki – 18 Kas 2026').click()
      await expect(page.getByRole('tab', { name: /Bu ekstreden girilenler/ })).toBeVisible()
    })
  })
}
