import { test, expect, openApp, addDays, iso } from './helpers'
import type { Page } from '@playwright/test'

/* Yatırımlar sayfasında dönem filtresi (kullanıcı, Ara 2026): Ana Sayfa'daki
   gibi Günlük/Haftalık/Aylık/Yıllık/Tüm Zamanlar + ay gezintisi. Dönem
   seçilince K/Z o dönemin getirisi olur (alım/satım kazanç sayılmaz), geçmiş
   dönemde değer dönem sonuna göre ölçülür, işlem geçmişi döneme süzülür.
   Fiyatlar sabit: canlı gram 4.000 ₺, geçmiş seri günde 10 ₺ artar. */

const LIVE = 4000
const now = new Date()
const SERIES = Array.from({ length: 200 }, (_, i) => ({ date: iso(addDays(now, -199 + i)), price: 2000 + i * 10 }))
const priceAt = (date: string) => {
  let p: number | undefined
  for (const s of SERIES) { if (s.date > date) break; p = s.price }
  return p!
}
const tl = (v: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(Math.abs(v))
const signed = (v: number) => (v >= 0 ? '+' : '−') + tl(v)

async function trade(page: Page, qty: string, price: string, date: string) {
  await page.getByRole('button', { name: 'Al', exact: true }).first().click()
  const m = page.getByRole('dialog', { name: 'Yatırım İşlemi' })
  await m.locator('input[type=date]').fill(date)
  await m.locator('input[type=number]').first().fill(qty)
  await expect(m.getByText('Fiyat yükleniyor...')).toHaveCount(0)
  await m.locator('input[type=number]').nth(1).fill(price)
  await m.getByRole('button', { name: 'Al', exact: true }).last().click()
  await expect(m).toHaveCount(0)
}

test('yatırımlar: dönem filtresi K/Z, değer ve işlem geçmişini değiştirir', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.route('**/api/prices', route => route.fulfill({ json: {
    usdTry: 40, eurTry: 45, gbpTry: 50, goldGramTry: LIVE, prevGoldGramTry: LIVE - 50, updatedAt: Date.now(),
  } }))
  await page.route('**/api/prices/history**', route => route.fulfill({ json: SERIES }))
  // Tarayıcı Kapalıçarşı kotasyonunu ayrıca çeker ve sunucunun altınının üstüne
  // yazar (lib/turkish-gold.ts); CI'da internet var — sabit fiyat bozulmasın.
  await page.route('**/finans.truncgil.com/**', route => route.abort())
  await openApp(page)
  await page.goto('/investments')

  const monthStart = iso(new Date(now.getFullYear(), now.getMonth(), 1))
  const prevMonthStart = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1))
  const dayBefore = (d: string) => iso(addDays(new Date(d + 'T12:00:00'), -1))
  // Bu ayın içinde, bugünden önce bir gün (ayın 1'iyse bugün)
  const inMonth = iso(addDays(now, -Math.min(2, now.getDate() - 1)))

  await trade(page, '10', '2000', iso(addDays(now, -100)))
  await trade(page, '5', '3500', inMonth)

  // Özet şeridi formatCurrency ile tam tutar gösteren görünümde
  await page.getByRole('button', { name: 'Konsol', exact: true }).click()
  const strip = page.locator('div.rounded-xl', { has: page.getByText('Toplam Değer', { exact: true }) }).first()

  // Tüm Zamanlar (varsayılan): değer − maliyet
  await expect(strip).toContainText('Kar / Zarar')
  await expect(strip).toContainText(signed(15 * LIVE - (20000 + 17500)))
  await expect(strip).toContainText('2 işlem')

  // Aylık: dönem başı = geçen ayın son günündeki kapanış, ay içi alım düşülür
  await page.getByRole('button', { name: 'Aylık', exact: true }).click()
  const startP = priceAt(dayBefore(monthStart))
  await expect(strip).toContainText('Dönem K/Z')
  await expect(strip).toContainText(signed(15 * LIVE - 10 * startP - 5 * 3500))
  await expect(strip).toContainText('1 işlem')
  await expect(page.getByTestId('investment-period-note')).toContainText('alım ve satışlar kazanç sayılmaz')
  // Getiri paneli de dönemi izler
  const returns = page.locator('div.rounded-xl', { has: page.getByText(/^Getiri · /) }).first()
  await expect(returns).toContainText('Dönem K/Z')
  await expect(returns).toContainText(signed(15 * LIVE - 10 * startP - 5 * 3500))
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/inv-period.png` })

  // Önceki ay: geçmiş dönem — değer ay sonu kapanışıyla, "Bugün" yok
  await page.getByTitle('Önceki dönem').click()
  const endP = priceAt(dayBefore(monthStart))
  const prevStartP = priceAt(dayBefore(prevMonthStart))
  await expect(strip).toContainText(tl(10 * endP))
  await expect(strip).toContainText(signed(10 * endP - 10 * prevStartP))
  await expect(strip).toContainText('0 işlem')
  await expect(strip.getByText('Bugün', { exact: true })).toHaveCount(0)

  // Tüm Zamanlar'a dönünce eski tanım
  await page.getByRole('button', { name: 'Tüm Zamanlar', exact: true }).click()
  await expect(strip).toContainText('Kar / Zarar')
  await expect(strip).toContainText(signed(15 * LIVE - 37500))
})

test('yatırımlar: varlık grafikleri sayfanın dönem filtresiyle yeniden çizilir', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.route('**/api/prices', route => route.fulfill({ json: {
    usdTry: 40, eurTry: 45, gbpTry: 50, goldGramTry: LIVE, prevGoldGramTry: LIVE - 50, updatedAt: Date.now(),
  } }))
  const froms: string[] = []
  await page.route('**/api/prices/history**', route => {
    froms.push(new URL(route.request().url()).searchParams.get('from') ?? '')
    return route.fulfill({ json: SERIES })
  })
  await page.route('**/finans.truncgil.com/**', route => route.abort())
  await openApp(page)
  await page.goto('/investments')

  const monthStart = iso(new Date(now.getFullYear(), now.getMonth(), 1))
  const prevMonthStart = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1))
  const dayBefore = (d: string) => iso(addDays(new Date(d + 'T12:00:00'), -1))
  const inMonth = iso(addDays(now, -Math.min(2, now.getDate() - 1)))
  await trade(page, '10', '2000', iso(addDays(now, -100)))
  await trade(page, '5', '3500', inMonth)

  const chart = page.locator('[data-slot=card]', { has: page.getByText('Altın Portföyü', { exact: true }) }).first()
  await expect(chart).toBeVisible()
  // Grafiğin kendi dönem düğmeleri yok — sayfa filtresi yönetir
  await expect(chart.getByRole('button', { name: '3A', exact: true })).toHaveCount(0)

  // Aylık: grafik dönemi bu ay; K/Z sayfadakiyle aynı
  await page.getByRole('button', { name: 'Aylık', exact: true }).click()
  const startP = priceAt(dayBefore(monthStart))
  // Seride bugünün kapanışı da var: grafik son noktayı canlı fiyatla ezmez
  // (bkz. PriceHistoryChart chartData), K/Z bugünkü kapanışla ölçülür.
  const todayP = priceAt(iso(now))
  await expect(chart).toContainText(tl(15 * todayP - 10 * startP - 5 * 3500))
  await expect(chart).toContainText('bu dönemde K/Z')
  if (process.env.SHOT_DIR) await chart.screenshot({ path: `${process.env.SHOT_DIR}/inv-chart-month.png` })

  // Önceki ay: grafik o ayın sonunda biter, değer ay sonu kapanışı
  await page.getByTitle('Önceki dönem').click()
  const endP = priceAt(dayBefore(monthStart))
  const prevStartP = priceAt(dayBefore(prevMonthStart))
  await expect(chart).toContainText(tl(10 * endP))
  await expect(chart).toContainText(tl(10 * endP - 10 * prevStartP))
  expect(froms.some(f => f < prevMonthStart)).toBe(true)
  if (process.env.SHOT_DIR) await chart.screenshot({ path: `${process.env.SHOT_DIR}/inv-chart-prev.png` })
})
