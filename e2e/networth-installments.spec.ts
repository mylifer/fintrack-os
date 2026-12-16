import { test, expect, openApp, createAccount, iso, addMonths } from './helpers'

/* "Her şey dahil" net varlık (kullanıcı talebi, 15 Ara 2026): net varlık nerede
   görünürse görünsün kredi kartının vadesi gelmemiş taksitlerini de borç sayar.
   Eskiden yalnız kartın kendi satırı taksitleri gösteriyordu; sayfa başlığı,
   Ana Sayfa kartı, grafik ve kenar çubuğu ham bakiyeyle hesaplanıyordu —
   Hesaplar sayfası kendi kendiyle çelişiyordu (kutucuklar 38.000, başlık 48.000).

   Kurulum: 50.000 ₺ banka + 12.000 ₺ / 6 taksitlik kart harcaması, 2 ay önce
   başlamış. 3 taksit bakiyeye işlendi (−6.000), 3'ü gelecek (6.000) →
   net varlık 50.000 − 12.000 = 38.000 ₺ (ham bakiyeyle 44.000 görünürdü).

   Ayrıca: taksitin vadesi geldiği gün bakiye ve taksit yükü aynı tutarda
   azaldığı için net varlık DEĞİŞMEZ — grafik düz çizgi, "geçen aya göre"
   değişim yok. Sabit bir tutar düşülseydi geçmiş gün gün kayar ve her taksit
   gününde sahte bir düşüş görünürdü. */
test('net varlık her yerde taksitler dahil', async ({ page }) => {
  test.setTimeout(240_000)
  await openApp(page)

  const bankDlg = await createAccount(page, 'E2E Banka', { opening: '50000' })
  await bankDlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(bankDlg).toHaveCount(0)

  const cardDlg = await createAccount(page, 'E2E Kart', { type: 'Kredi Kartı' })
  await cardDlg.locator('[id="kredi-limiti"]').fill('60000')
  await cardDlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(cardDlg).toHaveCount(0)

  // 6 taksit, 2 ay önce başladı: 3'ü işlendi, 3'ü ileri tarihli
  const now = new Date()
  const dates = Array.from({ length: 6 }, (_, i) => iso(addMonths(now, i - 2)))
  await page.evaluate(async (days) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const card = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Kart')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      days.forEach((date, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'expense', amount: 2000, amountTry: 2000, currency: 'TRY',
        accountId: card.id, description: `Taksitli Alım ${i + 1}/6`, date, tags: [],
        createdAt: ts, updatedAt: ts, workspaceId: card.workspaceId,
        isInstallment: true, installTotal: 6, installIndex: i + 1, installGroupId: 'E2E-TAKSIT',
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, dates)
  await page.reload()
  await page.waitForTimeout(2000)

  // 1) Hesaplar sayfası: başlıktaki toplam ve Genel Bakış kutucuğu aynı rakam
  await page.goto('/accounts')
  await expect(page.getByText('toplam net varlık')).toBeVisible()
  const header = page.locator('span', { hasText: /^₺/ }).first()
  await expect(header).toHaveText('₺38.000,00', { timeout: 15_000 })
  await page.getByRole('button', { name: 'Genel Bakış' }).click()
  const overview = page.getByText('Net Varlık', { exact: true }).locator('..')
  await expect(overview).toContainText('₺38.000', { timeout: 15_000 })
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/nw-accounts-1440.png`, fullPage: true })

  // 2) Ana Sayfa: Net Varlık kartının büyük rakamı (grafiğin SON noktası)
  await page.goto('/dashboard')
  const nwCard = page.getByText('Net Varlık', { exact: true }).first().locator('xpath=ancestor::*[@data-slot="card"][1]')
  await expect(nwCard).toContainText('₺38.000,00', { timeout: 30_000 })
  // Ham bakiye (50.000 − 6.000) hiçbir yerde kalmamalı
  await expect(page.getByText('₺44.000,00')).toHaveCount(0)
  /* Grafik düz: taksit vadesi gelen günlerde sahte düşüş yok. Seri geçen ay
     sonunda da 38.000 verdiği için kenar çubuğundaki trend "değişim yok" yazar
     (sabit tutar düşülseydi her taksit günü düşüş görünürdü). */
  await expect(page.getByText('değişim yok')).toBeVisible({ timeout: 30_000 })
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/nw-dashboard-1440.png`, fullPage: true })

  // 3) İstatistikler → Detaylı İstatistikler: net değer hücreleri de aynı
  //    rakam (dönem "Tüm Zamanlar"; taksitler 2 ay geriye yayılı olduğu için
  //    en yüksek ve en düşük de 38.000 — seri düz)
  await page.goto('/statistics')
  await page.getByRole('button', { name: 'Tüm Zamanlar' }).first().click()
  const detay = page.getByRole('button', { name: /Detaylı İstatistikler/ })
  await expect(detay).toBeVisible({ timeout: 30_000 })
  if ((await detay.getAttribute('aria-expanded')) !== 'true') await detay.click()
  await expect(detay).toHaveAttribute('aria-expanded', 'true')
  const netCell = page.getByText('Varsayılan Net Değer').locator('..')
  await expect(netCell).toContainText('₺38.000,00', { timeout: 30_000 })
  await expect(page.getByText('En Yüksek Net Değer').locator('..')).toContainText('₺38.000,00')
  await expect(page.getByText('En Düşük Net Değer').locator('..')).toContainText('₺38.000,00')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/nw-reports-1440.png`, fullPage: true })

  // 4) Telefon (390 px): ana sayfanın net varlık şeridi de aynı rakam
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dashboard')
  const strip = page.getByTestId('mobile-card-strip')
  await expect(strip).toContainText('₺38.000,00', { timeout: 30_000 })
  // Kart telefonda da TOPLAM borcu ve banka kuralıyla kullanılabilir limiti yazar
  await expect(strip).toContainText(/[-−]₺12\.000,00/)
  await expect(strip).toContainText('kullanılabilir ₺48.000,00')
  await expect(strip).toContainText('Vadesi gelen ₺6.000,00')
  // Telefonda yatay taşma olmaz (bkz. mobile-shell.spec.ts)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/nw-dashboard-390.png`, fullPage: true })
  // Kart görünene kadar şeridi kaydır — üç satır (borç, kullanılabilir, vadesi
  // gelen) kartın yüksekliğine sığmalı
  await strip.evaluate(el => el.scrollTo({ left: el.scrollWidth }))
  await page.waitForTimeout(600)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/nw-mobile-card-390.png` })
})
