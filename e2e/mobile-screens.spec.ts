import { test, expect, openApp, iso, addDays } from './helpers'

/* Telefon ekranları, 2. parça (Ara 2026 mobil yeniden tasarım, yön B):
   - Bütçeler: üstte "kalan" kartı, altında iki sütunlu halka ızgarası
   - Ödemeler: bugünden başlayan hafta şeridi + üç kutulu özet
   - Hesap detayı: hesabın renginde kart başlığı */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('telefonda bütçe halkaları, ödeme haftası ve hesap kartı', async ({ page }) => {
  await openApp(page)

  const now = new Date()
  const due = addDays(now, 2)
  const ids = await page.evaluate(async ({ today, dueDay, month }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats0 = await new Promise<{ workspaceId?: string }[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = cats0[0]?.workspaceId
    const ts = new Date().toISOString()
    const card = {
      id: crypto.randomUUID(), name: 'E2E Kart', type: 'credit_card', currency: 'TRY', balance: 0, initialBalance: 0,
      color: '#16a34a', creditLimit: 10000, isArchived: false, createdAt: ts, workspaceId: ws,
    }
    const cat = (name: string) => ({ id: crypto.randomUUID(), name, icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws })
    const market = cat('E2E Market'), cafe = cat('E2E Kafe')
    const budget = (c: { id: string; name: string }, amount: number) => ({ id: crypto.randomUUID(), categoryId: c.id, categoryName: c.name, amount, period: 'monthly', rollover: false, alertThreshold: 80, workspaceId: ws })
    const plan = { id: crypto.randomUUID(), targetKind: 'card', targetId: card.id, dayOfMonth: dueDay, amount: 2500, startMonth: month, isActive: true, createdAt: ts, updatedAt: ts, workspaceId: ws }
    const tx = (c: { id: string }, amount: number) => ({
      id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: card.id, categoryId: c.id,
      description: 'E2E harcama', date: today, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'categories', 'budgets', 'paymentPlans', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(card)
      t.objectStore('categories').put(market); t.objectStore('categories').put(cafe)
      t.objectStore('budgets').put(budget(market, 1000)); t.objectStore('budgets').put(budget(cafe, 2000))
      t.objectStore('paymentPlans').put(plan)
      for (const r of [tx(market, 1200), tx(cafe, 500)]) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    return { card: card.id }
  }, { today: iso(now), dueDay: due.getDate(), month: iso(now).slice(0, 7) })
  await page.reload()
  await expect(page.locator('header h1').first()).toBeVisible()

  // ── Bütçeler ──
  await page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: /^Bütçe/ }).click()
  await expect(page).toHaveURL(/\/budgets$/)
  const summary = page.getByTestId('mobile-budget-summary')
  await expect(summary).toContainText('kaldı')
  await expect(summary).toContainText('₺1.300,00')       // 3.000 − 1.700
  const rings = page.getByTestId('budget-rings')
  await expect(rings.getByRole('link')).toHaveCount(2)
  await expect(rings.getByRole('link', { name: /E2E Market: %120/ })).toBeVisible()
  await expect(rings.getByRole('link', { name: /E2E Kafe: %25/ })).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/mobile-budgets.png`, fullPage: true })

  // Halka → detay; silme düzenle penceresinde
  await rings.getByRole('link', { name: /E2E Kafe/ }).click()
  await expect(page).toHaveURL(/\/budgets\/[\w-]+$/)
  await page.getByRole('button', { name: 'Düzenle' }).first().click()
  const edit = page.getByRole('dialog', { name: 'Bütçeyi Düzenle' })
  await edit.getByRole('button', { name: 'Bütçeyi sil' }).click()
  await expect(page).toHaveURL(/\/budgets$/)
  await expect(rings.getByRole('link')).toHaveCount(1)

  // ── Ödemeler ──
  await page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: /^Ödemeler/ }).click()
  await expect(page).toHaveURL(/\/payments$/)
  const week = page.getByTestId('payment-week')
  await expect(week.getByRole('listitem')).toHaveCount(7)
  await expect(week.locator('[aria-current="date"]')).toHaveCount(1)
  // Ödeme günü (hafta sonuysa ilk iş gününe kayar; yine de yedi gün içinde)
  await expect(week.locator('[aria-label$=": 1 ödeme"]')).toHaveCount(1)
  const pay = page.getByTestId('payment-summary-mobile')
  await expect(pay).toContainText('Ödenen')
  await expect(pay).toContainText('Kalan')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/mobile-payments.png`, fullPage: true })

  // ── Hesap detayı ──
  await page.goto(`/accounts/${ids.card}`)
  const card = page.getByTestId('account-card-mobile')
  await expect(card).toContainText('E2E Kart')
  await expect(card).toContainText('Borç')
  await expect(card).toContainText('Kullanılabilir')
  await expect(page.getByRole('button', { name: 'Düzenle' })).toHaveCount(1)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/mobile-account.png` })
})
