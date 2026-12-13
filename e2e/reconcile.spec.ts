import { test, expect, openApp, iso, addDays } from './helpers'

/* Hesap mutabakatı (12 Ara 2026): "şu tarih itibarıyla bakiye şuydu ve tuttu".
   Fark sıfır olsa bile damga düşer; damga fark analizinde aramanın başlangıç
   noktasıdır. Ekstre kapsaması yüklenmiş ekstrelerden türetilir.

   Senaryo: 50.000 ₺ açılış, 60 gün önce 10.000 ₺ gider → bakiye 40.000 ₺.
   Hiç mutabakat yok, hiç ekstre yok → "Mutabakat yok". */

const OPENING = 50_000
const SPEND = 10_000

async function seed(page: import('@playwright/test').Page) {
  const spendDate = iso(addDays(new Date(), -60))
  const id = await page.evaluate(async ({ opening, spend, spendDate }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats = await new Promise<{ workspaceId?: string }[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = cats[0]?.workspaceId
    const ts = new Date().toISOString()
    const bank = {
      id: crypto.randomUUID(), name: 'E2E Mutabakat', type: 'checking', currency: 'TRY',
      balance: opening, initialBalance: opening, color: '#0f766e', isArchived: false, createdAt: ts, workspaceId: ws,
    }
    const tx = {
      id: crypto.randomUUID(), type: 'expense', amount: spend, amountTry: spend, currency: 'TRY',
      accountId: bank.id, description: 'E2E eski gider', date: spendDate, tags: [],
      createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    }
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(bank)
      t.objectStore('transactions').put(tx)
      t.oncomplete = res; t.onerror = rej
    })
    return bank.id
  }, { opening: OPENING, spend: SPEND, spendDate })
  return { id, spendDate }
}

test('hesap detayı: mutabakat yoksa söyler, fark yoksa yalnız damga atar', async ({ page }) => {
  await openApp(page)
  const { id, spendDate } = await seed(page)

  await page.goto(`/accounts/${id}`)
  const panel = page.getByTestId('reconcile-panel')
  await expect(panel).toBeVisible()

  // Hiç doğrulama yok
  await expect(panel.getByTestId('reconcile-line')).toContainText('Mutabakat yok')
  await expect(panel.getByText('henüz yapılmadı')).toBeVisible()
  await expect(panel.getByText('onaylanmış ekstre yok')).toBeVisible()

  // Son işlem tarihi mutabakattan bağımsız durur (60 gün önceki gider)
  const day = Number(spendDate.slice(8, 10))
  await expect(panel.getByText(new RegExp(`${day}\\s`))).toBeVisible()

  // Mutabakat yap → gerçek bakiye uygulamadakiyle AYNI (fark yok)
  await panel.getByRole('button', { name: 'Mutabakat Yap' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByPlaceholder('0,00').fill('40.000,00')
  await expect(page.getByTestId('reconcile-no-diff')).toBeVisible()
  await dialog.getByRole('button', { name: 'Mutabakatı Kaydet' }).click()
  await expect(dialog).toBeHidden()

  // Damga düştü: bugün tarihli, fark yok
  await expect(panel.getByTestId('reconcile-line')).not.toContainText('Mutabakat yok')
  await expect(page.getByTestId('reconcile-log')).toBeVisible()
  await expect(page.getByTestId('reconcile-log').getByText('fark yok')).toBeVisible()
  await expect(panel.getByTestId('reconcile-line')).toContainText('bugün')
})

test('hesap listesinde mutabakat satırı görünür', async ({ page }) => {
  await openApp(page)
  await seed(page)

  await page.goto('/accounts')
  await expect(page.getByTestId('reconcile-line').first()).toBeVisible()
  await expect(page.getByTestId('reconcile-line').first()).toContainText('Mutabakat')
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('mutabakat bloğu telefonda da görünür ve ekranı yana kaydırmaz', async ({ page }) => {
    await openApp(page)
    const { id } = await seed(page)

    await page.goto(`/accounts/${id}`)
    await expect(page.getByTestId('reconcile-panel')).toBeVisible()

    // Yüklenme iskeletleri bitince ölç: iskeletin ışık halkası (.skel-beam,
    // inset:-1px) kartın 1 px dışına çıkıyor ve yüklenirken geçici taşma
    // yaratıyor — bu ölçüm sayfanın kendi genişliğini denetlemeli.
    await expect(page.locator('.skel-beam')).toHaveCount(0)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBe(0)
  })
})

/* Mutabakat kaydı silme (13 Ara 2026): yanlış tarihe ya da yanlış bakiyeye
   atılmış damga, sonraki her fark analizini yanlış günden başlatır.
   Fark varken yazılan düzeltme işlemi de birlikte silinebilir ve tek "geri al"
   ikisini birlikte geri getirir. */
test('mutabakat kaydı silinebilir; düzeltme işlemi de birlikte gider ve geri alınır', async ({ page }) => {
  await openApp(page)
  const { id } = await seed(page)

  await page.goto(`/accounts/${id}`)
  const panel = page.getByTestId('reconcile-panel')
  await expect(panel).toBeVisible()

  // Fark YARATAN bir mutabakat: gerçek bakiye 39.500 ₺ (uygulamada 40.000 ₺)
  await panel.getByRole('button', { name: 'Mutabakat Yap' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('0,00').fill('39.500,00')
  await dialog.getByRole('button', { name: 'Eşitle ve Kaydet' }).click()
  await expect(dialog).toBeHidden()

  const log = page.getByTestId('reconcile-log')
  await expect(log).toBeVisible()
  const balanceAfterReconcile = await page.evaluate(async (accountId: string) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const rows = await new Promise<{ accountId?: string; systemKind?: string; amount: number }[]>(r => {
      const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result)
    })
    return rows.filter(t => t.accountId === accountId && t.systemKind === 'reconciliation').length
  }, id)
  expect(balanceAfterReconcile).toBe(1)   // düzeltme satırı yazıldı

  // Sil → düzeltme de silinsin (varsayılan işaretli)
  await log.getByTestId('reconcile-stamp-delete').first().click()
  const confirm = page.getByTestId('reconcile-stamp-delete-dialog')
  await expect(confirm).toBeVisible()
  await expect(confirm.getByRole('checkbox')).toBeChecked()
  await confirm.getByRole('button', { name: 'Sil' }).click()

  // Defter kalktı, "Mutabakat yok"a döndü, düzeltme satırı tombstone'landı
  await expect(page.getByTestId('reconcile-log')).toBeHidden()
  await expect(panel.getByTestId('reconcile-line')).toContainText('Mutabakat yok')
  await expect.poll(async () => page.evaluate(async (accountId: string) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const rows = await new Promise<{ accountId?: string; systemKind?: string; deleted_at?: string | null }[]>(r => {
      const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result)
    })
    return rows.filter(t => t.accountId === accountId && t.systemKind === 'reconciliation' && !t.deleted_at).length
  }, id)).toBe(0)

  // Geri al → damga ve düzeltme birlikte döner
  await page.getByRole('button', { name: 'Geri Al' }).click()
  await expect(page.getByTestId('reconcile-log')).toBeVisible()
  await expect(panel.getByTestId('reconcile-line')).not.toContainText('Mutabakat yok')
  await expect.poll(async () => page.evaluate(async (accountId: string) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const rows = await new Promise<{ accountId?: string; systemKind?: string; deleted_at?: string | null }[]>(r => {
      const q = db.transaction('transactions').objectStore('transactions').getAll(); q.onsuccess = () => r(q.result)
    })
    return rows.filter(t => t.accountId === accountId && t.systemKind === 'reconciliation' && !t.deleted_at).length
  }, id)).toBe(1)
})

/* Kredi kartı mutabakatı KALAN LİMİT üzerinden sorulur (kullanıcı talebi,
   13 Ara 2026): banka uygulaması borcu değil kalan limiti gösteriyor.
   Senaryo: 60.000 ₺ limit, 12.000 ₺ borç → uygulamada kalan limit 48.000 ₺.
   Bankada 47.500 ₺ görünüyor ⇒ 500 ₺ daha fazla harcanmış, borç 12.500 ₺. */
test('kredi kartında mutabakat kalan limit sorar', async ({ page }) => {
  await openApp(page)
  const id = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats = await new Promise<{ workspaceId?: string }[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = cats[0]?.workspaceId
    const ts = new Date().toISOString()
    const card = {
      id: crypto.randomUUID(), name: 'E2E Kart', type: 'credit_card', currency: 'TRY',
      balance: -12000, initialBalance: -12000, creditLimit: 60000,
      color: '#7c3aed', isArchived: false, createdAt: ts, workspaceId: ws,
    }
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts'], 'readwrite')
      t.objectStore('accounts').put(card); t.oncomplete = res; t.onerror = rej
    })
    return card.id
  })

  await page.goto(`/accounts/${id}`)
  const panel = page.getByTestId('reconcile-panel')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'Mutabakat Yap' }).click()

  const dialog = page.getByRole('dialog')
  // Borç değil, kalan limit sorulur; referans satırı da kalan limiti gösterir
  await expect(dialog.getByText('Bankadaki Kalan Limit')).toBeVisible()
  await expect(dialog.getByText('Uygulamadaki Kalan Limit')).toBeVisible()
  await expect(dialog.getByText('₺48.000,00')).toBeVisible()
  await expect(dialog.getByText('Gerçek Güncel Borç')).toBeHidden()

  // Bankada 47.500 ₺ kalmış → 500 ₺ gider düzeltmesi
  await dialog.getByPlaceholder('0,00').fill('47.500,00')
  await expect(dialog.getByText('Düşülecek düzeltme (Gider)')).toBeVisible()
  await dialog.getByRole('button', { name: 'Eşitle ve Kaydet' }).click()
  await expect(dialog).toBeHidden()

  // Borç 12.500 ₺ oldu (bakiye −12.500), damga bu bakiyeyi taşır
  await expect.poll(async () => page.evaluate(async (accountId: string) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const rows = await new Promise<{ id: string; reconciliations?: { balance: number }[] }[]>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
    })
    return rows.find(a => a.id === accountId)?.reconciliations?.[0]?.balance ?? null
  }, id)).toBe(-12500)

  // Aynı mutabakat tekrar yapılırsa fark kalmaz
  await panel.getByRole('button', { name: 'Mutabakat Yap' }).click()
  await dialog.getByPlaceholder('0,00').fill('47.500,00')
  await expect(page.getByTestId('reconcile-no-diff')).toBeVisible()
})

/* "Mutabakattan bu yana" raporu ve hesaplar sayfasındaki genel görünüm
   (kullanıcı talebi, 13 Ara 2026). Rapor bir uyarı değil, istenince açılan bir
   ekran: damga bir çapadır, çapa + sonraki hareket bugünkü bakiyeyi vermiyorsa
   mutabakat gününden ÖNCEKİ kayıtlar değişmiş demektir. */
test('mutabakattan bu yana raporu: tutarsa temiz, geçmiş değişirse fark gösterir', async ({ page }) => {
  await openApp(page)
  const { id } = await seed(page)

  await page.goto(`/accounts/${id}`)
  const panel = page.getByTestId('reconcile-panel')
  await expect(panel).toBeVisible()
  // Doğrulanmış tarih yokken rapor düğmesi çıkmaz
  await expect(page.getByTestId('reconcile-review-open')).toBeHidden()

  // Mutabakat yap (fark yok) → çapa oluşur
  await panel.getByRole('button', { name: 'Mutabakat Yap' }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('0,00').fill('40.000,00')
  await dialog.getByRole('button', { name: 'Mutabakatı Kaydet' }).click()
  await expect(dialog).toBeHidden()

  // Rapor: hiçbir şey değişmedi → tutuyor
  await page.getByTestId('reconcile-review-open').click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Mutabakattan bu yana' })).toBeVisible()
  await expect(page.getByTestId('review-clean')).toBeVisible()
  await expect(page.getByTestId('review-drift')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Mutabakattan ÖNCEKİ tarihe geriye dönük bir gider ekle → çapa bozulur
  await page.evaluate(async (accountId: string) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const accounts = await new Promise<{ id: string; workspaceId?: string }[]>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = accounts.find(a => a.id === accountId)?.workspaceId
    const ts = new Date().toISOString()
    const old = new Date(); old.setDate(old.getDate() - 90)
    await new Promise((res, rej) => {
      const t = db.transaction(['transactions'], 'readwrite')
      t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 250, amountTry: 250, currency: 'TRY',
        accountId, description: 'Geriye dönük gider', date: old.toISOString().slice(0, 10),
        tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
      })
      t.oncomplete = res; t.onerror = rej
    })
  }, id)
  await page.reload()

  await page.getByTestId('reconcile-review-open').click()
  await expect(page.getByTestId('review-drift')).toBeVisible()
  await expect(page.getByTestId('review-drift')).toContainText('Açıklanamayan fark')
  await expect(page.getByTestId('review-clean')).toBeHidden()
})

test('hesaplar sayfasındaki mutabakat genel görünümü', async ({ page }) => {
  await openApp(page)
  const { id } = await seed(page)

  await page.goto('/accounts')
  const box = page.getByTestId('reconcile-overview')
  await expect(box).toBeVisible()
  // Hiç mutabakatı olmayan hesap bekleyenler arasında
  await expect(box).toContainText('mutabakat bekliyor')
  await expect(box.getByText('E2E Mutabakat')).toBeVisible()
  await expect(box.getByText('Mutabakat yok').first()).toBeVisible()

  // "Mutabakat" düğmesi pencereyi açar
  await box.getByRole('button', { name: 'Mutabakat', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // "tümü" tüm hesapları gösterir
  await box.getByTestId('reconcile-overview-toggle').click()
  await expect(box).toContainText('yalnız bekleyenler')
  void id
})
