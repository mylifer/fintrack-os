import { test, expect, openApp, createAccount, importCsv, trDate } from './helpers'

/** Bugünden n ay önce, aynı gün (kısa ayda ay sonuna kırpılır). */
function monthsAgo(n: number): Date {
  const t = new Date()
  const last = new Date(t.getFullYear(), t.getMonth() - n + 1, 0).getDate()
  return new Date(t.getFullYear(), t.getMonth() - n, Math.min(t.getDate(), last))
}

test('geçmişten tekrarlayan önerisi ve abonelik zammı', async ({ page }, testInfo) => {
  await openApp(page)
  const dlg = await createAccount(page, 'Ana Hesap')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText('Ana Hesap').first()).toBeVisible()

  await importCsv(page, testInfo, [
    'TARİH;AÇIKLAMA;TUTAR;ETİKETLER',
    `${trDate(monthsAgo(3))};EV KIRASI HAZIRAN;-15.000,00;`,
    `${trDate(monthsAgo(2))};EV KIRASI TEMMUZ;-15.000,00;`,
    `${trDate(monthsAgo(1))};EV KIRASI AGUSTOS;-15.000,00;`,
    `${trDate(monthsAgo(0))};EV KIRASI EYLUL;-15.000,00;`,
    `${trDate(monthsAgo(2))};NETFLIX.COM;-199,99;abonelik`,
    `${trDate(monthsAgo(1))};NETFLIX.COM;-199,99;abonelik`,
    `${trDate(monthsAgo(0))};NETFLIX.COM;-229,99;abonelik`,
    `${trDate(monthsAgo(0))};MIGROS;-850,00;`,
    `${trDate(monthsAgo(0))};MIGROS;-640,00;`,
  ].join('\n'), 9)

  await page.goto('/subscriptions')
  await expect(page.getByText(/aboneliğe zam geldi/)).toBeVisible()
  await expect(page.getByText('Zam +%15')).toBeVisible()

  // Abonelik detayı: kategori detayıyla aynı özet düzeni (büyük rakam + döküm + grafik)
  await page.goto(`/subscriptions/${encodeURIComponent('brand:netflix')}`)
  const subStats = page.getByTestId('subscription-stats')
  await expect(subStats).toContainText('Netflix')
  await expect(subStats).toContainText('Toplam ödeme')
  await expect(subStats).toContainText('629,97')
  await expect(subStats).toContainText('Fiyat değişimi')
  await expect(subStats).toContainText('+%15')
  await expect(page.getByText('Aylık ödeme')).toBeVisible()
  if (process.env.SHOT_DIR) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT_DIR}/subscription-detail.png` }) }

  await page.goto('/recurring')
  const row = page.locator('div', { has: page.getByRole('button', { name: 'Tekrarlayana ekle' }) }).filter({ hasText: 'EV KIRASI' }).last()
  await expect(row).toBeVisible()
  await expect(page.locator('body')).not.toContainText('MIGROS')
  await row.getByRole('button', { name: 'Tekrarlayana ekle' }).click()
  // Şablon ay adından arınmış adla aktif listede; öneri düştü
  await expect(page.locator('body')).toContainText('Aktif · 1')
  await expect(page.locator('body')).not.toContainText('EV KIRASI EYLUL')

  // Kalan öneriyi gizle → yenileyince gelmez
  await page.getByRole('button', { name: 'Gizle', exact: true }).first().click()
  await page.reload()
  await page.waitForTimeout(1500)
  await expect(page.getByRole('button', { name: 'Gizle', exact: true })).toHaveCount(0)
})

/* Abonelikler ↔ Tekrarlayan birleşmez ama birbirini gösterir (kullanıcı
   kararı, Ara 2026): aboneliğe denk gelen şablon iki sayfada da bağlantılı,
   abonelik olmayan gider şablonları Abonelikler'in altında listelenir. */
test('abonelik ve tekrarlayan birbirine bağlantı verir', async ({ page }, testInfo) => {
  await openApp(page)
  const dlg = await createAccount(page, 'Ana Hesap')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText('Ana Hesap').first()).toBeVisible()
  await importCsv(page, testInfo, [
    'TARİH;AÇIKLAMA;TUTAR;ETİKETLER',
    `${trDate(monthsAgo(1))};NETFLIX.COM;-229,99;abonelik`,
  ].join('\n'), 1)

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'Ana Hesap')!)
    })
    const ts = new Date().toISOString()
    // Yerel takvim günü: toISOString (UTC) Türkiye'de gece yarısından sonra bir gün geri kalır
    const d = new Date(); d.setDate(d.getDate() + 5)
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    await new Promise((res, rej) => {
      const t = db.transaction('recurringTransactions', 'readwrite')
      const base = { type: 'expense', currency: 'TRY', accountId: acc.id, frequency: 'monthly', startDate: next, nextDueDate: next, isActive: true, createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId }
      t.objectStore('recurringTransactions').put({ ...base, id: crypto.randomUUID(), name: 'Netflix', description: 'Netflix', amount: 229.99 })
      t.objectStore('recurringTransactions').put({ ...base, id: crypto.randomUUID(), name: 'Spor Salonu', description: 'Spor Salonu', amount: 1500 })
      t.oncomplete = res; t.onerror = rej
    })
  })
  await page.reload()
  await page.waitForTimeout(1500)

  await page.goto('/subscriptions')
  await expect(page.getByTestId('subscription-recurring-badge')).toContainText('Tekrarlayan')
  // Yenileme günü satırda ve takvimde (25 Ara 2026); tarih şablondan (5 gün sonra)
  await expect(page.getByTestId('subscription-next')).toContainText('5 gün sonra')
  const cal = page.getByTestId('subscription-calendar')
  const item = cal.getByTestId('subscription-calendar-item').filter({ hasText: '5 gün sonra' })
  for (let i = 0; i < 2 && !(await item.count()); i++) await cal.getByRole('button', { name: 'Sonraki ay' }).click()
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('Netflix')
  await cal.getByRole('button', { name: /: Netflix/ }).last().click()
  await expect(cal.getByRole('button', { name: 'Tüm ay' })).toBeVisible()
  await expect(cal.getByTestId('subscription-calendar-item')).toHaveCount(1)
  const others = page.getByTestId('subscriptions-recurring')
  await expect(others).toContainText('Spor Salonu')
  await expect(others).not.toContainText('Netflix')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/subs-link.png`, fullPage: true })

  await page.goto('/recurring')
  const link = page.getByTestId('recurring-subscription-link')
  await expect(link).toHaveCount(1)
  await link.click()
  await expect(page).toHaveURL(/\/subscriptions\/brand%3Anetflix$/)
})
