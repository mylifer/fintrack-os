import { test, expect, openApp, createAccount, iso } from './helpers'

/* Raporlar KPI kartlarında karşılaştırma dönemine göre değişim ve
   enflasyondan arındırılmış ("gerçekte") değişim (kullanıcı seçimi A, Ara 2026). */
test.use({ viewport: { width: 1440, height: 1000 } })

test('raporlar: KPI kartlarında önceki döneme göre ve gerçek değişim', async ({ page }) => {
  await openApp(page)
  const dlg = await createAccount(page, 'E2E Banka', { opening: '1000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  const now = new Date()
  const thisMonth = iso(new Date(now.getFullYear(), now.getMonth(), 1))
  // Süren ay, önceki ayın aynı geçen günleriyle kıyaslanır (1–10 ↔ 1–10): ayın 1'i
  const lastMonth = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1))
  const lastYear = iso(new Date(now.getFullYear() - 1, now.getMonth(), 1))
  await page.evaluate(async ([a, b, c]) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(x => x.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    const tx = (type: string, amount: number, date: string, description: string) => ({
      id: crypto.randomUUID(), type, amount, currency: 'TRY', accountId: acc.id, description,
      date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      for (const r of [tx('income', 13000, a, 'Maaş'), tx('expense', 5000, a, 'Market'), tx('income', 10000, b, 'Maaş'), tx('expense', 4000, b, 'Market'), tx('income', 10000, c, 'Maaş'), tx('expense', 4000, c, 'Market')]) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
  }, [thisMonth, lastMonth, lastYear])
  await page.reload()
  await page.goto('/reports')
  const changes = page.getByTestId('kpi-change')
  await expect(changes.first()).toContainText('önceki döneme göre +%30')
  // Geçen yılın aynı ayıyla kıyasta aradaki enflasyon bilinir → "gerçekte" görünür
  // ve nominal artıştan (+%30) küçüktür
  await page.getByRole('button', { name: 'Geçen yıl', exact: true }).click()
  await expect(changes.first()).toContainText('geçen yıla göre +%30')
  await expect(changes.first()).toContainText('gerçekte')
  const real = Number((await changes.first().innerText()).match(/gerçekte ([+−])%(\d+(?:\.\d)?)/)!.slice(1).join('').replace('−', '-'))
  expect(real).toBeLessThan(30)
  await expect(page.getByText('oran, enflasyondan etkilenmez')).toBeVisible()
  if (process.env.SHOT_DIR) await changes.first().locator('xpath=ancestor::div[contains(@class,"grid-cols-2")][1]').screenshot({ path: `${process.env.SHOT_DIR}/reports-kpi.png` })
})
