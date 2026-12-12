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
