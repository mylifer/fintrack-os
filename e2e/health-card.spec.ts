import { test, expect, openApp, iso, addMonths } from './helpers'

/* Ana sayfa → "Durum" kartı: özgürlük ayı, aylık açık/fazla, en büyük tek
   varlık (kullanıcı seçimi E, 12 Ara 2026). Masaüstünde Bütçe + Borç satırının
   üçüncü kartı; telefonda kaydırmalı şerit. İkisi de aynı hook'tan beslenir.

   Senaryo: 60.000 ₺ nakit, son 3 tam ayın her birinde 30.000 ₺ gider ve
   10.000 ₺ gelir → özgürlük 2,0 ay (hedef 6), aylık açık −20.000 ₺.
   Yatırım yok, o yüzden üçüncü halka "yatırım yok" der. */

const SPEND = 30_000
const EARN = 10_000
/* Bakiye açılış + işlemlerden türetilir (recomputeBalances): 3 ay × (10.000
   gelir − 30.000 gider) = −60.000 ₺. Nakit 60.000 ₺ kalsın diye açılış
   120.000 ₺ verilir. */
const OPENING = 120_000   // → nakit 60.000 ₺

async function seed(page: import('@playwright/test').Page) {
  const now = new Date()
  const months = [3, 2, 1].map(i => iso(addMonths(now, -i)).slice(0, 7))
  await page.evaluate(async ({ months, cash, spend, earn }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const cats = await new Promise<{ workspaceId?: string }[]>(r => {
      const q = db.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => r(q.result)
    })
    const ws = cats[0]?.workspaceId
    const ts = new Date().toISOString()
    const bank = {
      id: crypto.randomUUID(), name: 'E2E Vadesiz', type: 'checking', currency: 'TRY',
      balance: cash, initialBalance: cash, color: '#0f766e', isArchived: false, createdAt: ts, workspaceId: ws,
    }
    const cat = { id: crypto.randomUUID(), name: 'E2E Gider', icon: '🛒', color: '#16a34a', scope: 'expense', isSystem: false, sortOrder: 999, workspaceId: ws }
    const tx = (month: string, amount: number, type: string) => ({
      id: crypto.randomUUID(), type, amount, amountTry: amount, currency: 'TRY', accountId: bank.id,
      categoryId: type === 'expense' ? cat.id : undefined, description: `E2E ${type}`,
      date: `${month}-05`, tags: [], createdAt: ts, updatedAt: ts, workspaceId: ws, isInstallment: false,
    })
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'categories', 'transactions'], 'readwrite')
      t.objectStore('accounts').put(bank)
      t.objectStore('categories').put(cat)
      for (const m of months) {
        t.objectStore('transactions').put(tx(m, spend, 'expense'))
        t.objectStore('transactions').put(tx(m, earn, 'income'))
      }
      t.oncomplete = res; t.onerror = rej
    })
  }, { months, cash: OPENING, spend: SPEND, earn: EARN })
  await page.reload()
}

test('masaüstü: Durum kartı üç göstergeyi ve uyarı sayısını gösterir', async ({ page }) => {
  await openApp(page)
  await seed(page)

  const card = page.locator('[data-slot=card]').filter({ hasText: 'Son 3 ayın ortalamasıyla' })
  await expect(card).toBeVisible()

  // 60.000 ₺ / 30.000 ₺ = 2,0 ay (hedef 6) → hedefe 6 × 30.000 − 60.000 = 120.000 ₺ eksik
  await expect(card.getByText('Özgürlük 2 ay')).toBeVisible()
  await expect(card.getByText(/hedefe.*120/)).toBeVisible()

  // 10.000 gelir − 30.000 gider = −20.000 ₺; nakit 60.000 / 20.000 = 3 ay
  await expect(card.getByText(/Aylık açık/)).toBeVisible()
  await expect(card.getByText(/nakit 3 ay sonra biter/)).toBeVisible()

  // Yatırım yok
  await expect(card.getByText('yatırım yok')).toBeVisible()

  // İki gösterge bozuk (özgürlük + açık), yoğunlaşma hesaplanamadığı için uyarı değil
  await expect(card.getByText('2 uyarı')).toBeVisible()

  // Üstteki KPI kartlarına dokunulmadı: Net Varlık hâlâ yerinde
  await expect(page.getByText('Net Varlık').first()).toBeVisible()
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('sağlık şeridi aynı sayıları gösterir ve ekranı yana kaydırmaz', async ({ page }) => {
    await openApp(page)
    await seed(page)

    const strip = page.getByTestId('mobile-health-strip')
    await expect(strip).toBeVisible()
    await expect(strip.getByText('Özgürlük')).toBeVisible()
    await expect(strip.getByText('2 ay')).toBeVisible()
    await expect(strip.getByText('Aylık açık')).toBeVisible()

    // Net varlık kartı şeridin ÜSTÜNDE kalır (kullanıcı seçimi E)
    const netWorthY = await page.getByTestId('mobile-card-strip').boundingBox()
    const stripY = await strip.boundingBox()
    expect(netWorthY!.y).toBeLessThan(stripY!.y)

    // Sayfa yatayda kaymaz (AGENTS.md: pencereler telefonda sağa sola kaymaz)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBe(0)
  })
})
