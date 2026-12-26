import { test, expect, openApp, iso, addDays } from './helpers'

/* Telefon ana sayfası (Ara 2026 mobil yeniden tasarım, yön B). Kullanıcı
   telefonda gezinmeyi zor, ekranları kalabalık buluyordu. Şimdi:
   - alt menü: Ana Sayfa · İşlemler · Bütçe · Ödemeler · Menü
   - tek ekleme yolu: üst çubuktaki "+" (yüzen düğme ve başlıktaki düğme yok)
   - ana sayfa: kaydırılabilir kart şeridi, ay özeti, "Dikkat" listesi, son işlemler */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('telefon ana sayfası: kartlar, ay özeti, dikkat listesi ve yeni alt menü', async ({ page }) => {
  await openApp(page)

  const now = new Date()
  const due = addDays(now, 5)
  await page.evaluate(async ({ today, dueDay, month }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats = await new Promise<{ workspaceId?: string }[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = cats[0]?.workspaceId
    const ts = new Date().toISOString()
    const acc = (name: string, type: string, initialBalance: number, color: string) => ({
      id: crypto.randomUUID(), name, type, currency: 'TRY', balance: initialBalance, initialBalance, color,
      isArchived: false, createdAt: ts, workspaceId: ws,
    })
    const bank = acc('E2E Vadesiz', 'checking', 50000, '#0f766e')
    const card = acc('E2E Kart', 'credit_card', 0, '#16a34a')
    const cat = { id: crypto.randomUUID(), name: 'E2E Market', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws }
    const budget = { id: crypto.randomUUID(), categoryId: cat.id, categoryName: cat.name, amount: 1000, period: 'monthly', rollover: false, alertThreshold: 80, workspaceId: ws }
    const plan = { id: crypto.randomUUID(), targetKind: 'card', targetId: card.id, dayOfMonth: dueDay, startMonth: month, isActive: true, createdAt: ts, updatedAt: ts, workspaceId: ws }
    const tx = (accountId: string, amount: number, description: string, type = 'expense') => ({
      id: crypto.randomUUID(), type, amount, currency: 'TRY', accountId, categoryId: type === 'expense' ? cat.id : undefined,
      description, date: today, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'categories', 'budgets', 'paymentPlans', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(bank); t.objectStore('accounts').put(card)
      t.objectStore('categories').put(cat); t.objectStore('budgets').put(budget); t.objectStore('paymentPlans').put(plan)
      for (const r of [tx(card.id, 1500, 'E2E Market alışverişi'), tx(bank.id, 20000, 'E2E Maaş', 'income')]) t.objectStore('transactions').put(r)
      t.oncomplete = res; t.onerror = rej
    })
    // Plan, ödemenin düştüğü aydan başlar: ay sonunda bu ay verilirse ayın 1'i "Gecikti" görünür
  }, { today: iso(now), dueDay: due.getDate(), month: iso(due).slice(0, 7) })
  await page.reload()
  await expect(page.locator('header h1').first()).toHaveText('Ana Sayfa')

  // Alt menü: dört sekme + Menü; Hesaplar ve Raporlar Menü'de
  const bottom = page.getByRole('navigation', { name: 'Ana menü' })
  for (const name of ['Ana Sayfa', 'İşlemler', 'Bütçe', 'Ödemeler']) {
    await expect(bottom.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()
  }
  await expect(bottom.getByRole('link', { name: /^(Hesaplar|Raporlar)/ })).toHaveCount(0)
  await expect(bottom.getByRole('button', { name: 'Menü', exact: true })).toBeVisible()

  // Kart şeridi: önce Toplam, sonra hesaplar; karta dokunmak hesaba götürür
  const strip = page.getByTestId('mobile-card-strip')
  await expect(strip.getByRole('link').first()).toContainText('Toplam')
  await expect(strip).toContainText('E2E Vadesiz')
  await expect(strip).toContainText('E2E Kart')

  // Ay özeti
  const stats = page.getByTestId('mobile-month-stats')
  await expect(stats).toContainText('Gelir')
  await expect(stats).toContainText('₺20.000,00')
  await expect(stats).toContainText('Kalan bütçe')

  // Dikkat: aşılan bütçe ve ~5 gün sonraki kart ödemesi (hafta sonuna denk
  // gelirse ilk iş gününe kayar: gün sayısı 5–8)
  const alerts = page.getByTestId('mobile-alerts')
  await expect(alerts).toContainText('Aşıldı')
  await expect(alerts).toContainText('E2E Market bütçesi')
  await expect(alerts.getByRole('link', { name: /E2E Kart son ödeme/ })).toContainText(/[5-8] gün/)

  // Son işlemler TransactionList ile
  await expect(page.getByText('E2E Market alışverişi').filter({ visible: true }).first()).toBeVisible()

  // Tek ekleme yolu: üst çubuktaki "+"
  await expect(page.getByRole('button', { name: 'İşlem ekle' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /İşlem Ekle$/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'İşlem ekle' }).click()
  const form = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await expect(form).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()

  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/mobile-home.png` })

  // Kart → hesap detayı
  await strip.getByRole('link', { name: /E2E Vadesiz/ }).click()
  await expect(page).toHaveURL(/\/accounts\/[\w-]+$/)

  // Ödemeler sekmesi
  await bottom.getByRole('link', { name: /^Ödemeler/ }).click()
  await expect(page).toHaveURL(/\/payments$/)
  await expect(bottom.getByRole('link', { name: /^Ödemeler/ })).toHaveAttribute('aria-current', 'page')
})
