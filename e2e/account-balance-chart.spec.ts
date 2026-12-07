import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Hesap detayında hesaba özel bakiye grafiği ve kartların boşluksuz dizilişi
   (kullanıcı talebi, Ara 2026: "tüm hesaplarda da anasayfadaki gibi hesap
   özelinde net varlık grafiği olsun"; MacBook'ta kartlar arasında boşluk). */
for (const width of [1440, 1280]) {
  test(`hesap detayı: bakiye grafiği ve kart dizilişi (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await openApp(page)
    const dlg = await createAccount(page, 'E2E Vadesiz', { opening: '50000' })
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
    const rows = Array.from({ length: 40 }, (_, i) => ({
      date: iso(addDays(new Date(), -170 + i * 4)),
      type: i % 5 === 0 ? 'income' : 'expense',
      amount: i % 5 === 0 ? 20000 : 800 + (i % 7) * 350,
    }))
    const accId = await page.evaluate(async (rows) => {
      const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
      const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
        const q = db.transaction('accounts').objectStore('accounts').getAll()
        q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Vadesiz')!)
      })
      const ts = new Date().toISOString()
      await new Promise((res, rej) => {
        const t = db.transaction('transactions', 'readwrite')
        rows.forEach((row, i) => t.objectStore('transactions').put({
          id: crypto.randomUUID(), type: row.type, amount: row.amount, currency: 'TRY', accountId: acc.id,
          description: row.type === 'income' ? `Maaş ${i}` : `Market ${i}`,
          date: row.date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
        }))
        t.oncomplete = res; t.onerror = rej
      })
      return acc.id
    }, rows)
    await page.goto(`/accounts/${accId}`)
    const card = page.getByTestId('account-balance-chart')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Bakiye')
    await card.getByRole('button', { name: 'Yıllık', exact: true }).click()
    await expect(page.getByTestId('account-real-change')).toContainText('enflasyondan arındırılmış')
    await expect(card.locator('svg.recharts-surface').first()).toBeVisible()

    // Kartlar sütun akışında: aynı sütundaki ardışık kartlar arasında 16 px'ten
    // fazla boşluk yok.
    const gaps = await page.getByTestId('account-insights').evaluate(el => {
      const boxes = [...el.children].map(c => c.getBoundingClientRect()).filter(b => b.height > 0)
      const out: number[] = []
      for (const b of boxes) {
        const above = boxes.filter(o => o !== b && Math.abs(o.left - b.left) < 2 && o.bottom <= b.top + 1)
        if (above.length) out.push(b.top - Math.max(...above.map(o => o.bottom)))
      }
      return out
    })
    for (const g of gaps) expect(g).toBeLessThanOrEqual(17)
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(1500)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/account-detail-${width}.png`, fullPage: true })
    }
  })
}
