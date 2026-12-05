import { test, expect, openApp, createAccount, iso, addDays } from './helpers'
import type { Page } from '@playwright/test'

/* Hesap detayının widget'ları banka logosunun renkleriyle boyanır
   (useAccountPalette). Garanti logosu yeşil, Akbank kırmızı: dağılım
   çubuğunun ilk dilimi ve aylık grafik o tonda olmalı, eski sabit mor
   (#5b4cff) olmamalı. */
test.use({ viewport: { width: 1800, height: 1100 } })

async function seed(page: Page, account: string) {
  const dates = [-2, -5, -9].map(n => iso(addDays(new Date(), n)))
  await page.evaluate(async ({ account, dates }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const all = <T,>(store: string) => new Promise<T[]>(r => {
      const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result as T[])
    })
    const acc = (await all<{ id: string; name: string; workspaceId?: string }>('accounts')).find(a => a.name === account)!
    const cats = (await all<{ id: string; scope: string; parentId?: string }>('categories')).filter(c => c.scope === 'expense' && !c.parentId)
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      ;[900, 500, 200].forEach((amount, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount, currency: 'TRY', accountId: acc.id, categoryId: cats[i].id,
        description: `Harcama ${i + 1}`, date: dates[i], tags: [], createdAt: ts, updatedAt: ts,
        workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, { account, dates })
}

/** rgb(...) → ton (derece) */
const hueOf = (rgb: string) => {
  const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map(n => Number(n) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  if (d === 0) return -1
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}

const firstSlice = (page: Page) => page.locator('[aria-label="Kategorilere göre harcama dağılımı"] span').first()
  .evaluate(e => getComputedStyle(e).backgroundColor)

for (const [name, lo, hi] of [['Garanti Business', 90, 170], ['Akbank Kart', 340, 370]] as const) {
  test(`${name}: widget renkleri banka logosundan`, async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    const dlg = await createAccount(page, name)
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
    await seed(page, name)
    await page.reload()
    await page.goto('/accounts')
    await page.getByRole('link', { name: new RegExp(name) }).first().click()
    await page.waitForURL(/\/accounts\/[^/]+$/)
    await expect(page.getByRole('heading', { name: 'Nereye gitti?' })).toBeVisible()

    // Logo okunup palet gelene kadar bekle (ilk karede yedek renk olabilir)
    await expect.poll(async () => {
      const h = hueOf(await firstSlice(page))
      return h >= lo && h <= hi || (h + 360 >= lo && h + 360 <= hi)
    }).toBe(true)
    expect(await firstSlice(page)).not.toBe('rgb(91, 76, 255)')
    // Palet tarayıcıda saklanır: aynı logo bir daha okunmaz
    const stored = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('fintrack-palette-')))
    expect(stored.length).toBeGreaterThan(0)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/palette-${name.split(' ')[0]}.png` })
  })
}
