import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount, iso, addDays } from './helpers'
import { TUFE_LAST, TUFE_MONTHLY_PCT } from '../src/lib/inflation/tufe-data'

/* Net varlık grafiğinde "bugünün parasıyla" kesik çizgisi ve enflasyondan
   arındırılmış değişim (kullanıcı seçimi A, Ara 2026). */
test.use({ viewport: { width: 1440, height: 1000 } })

async function seedYear(page: Page) {
  const dlg = await createAccount(page, 'E2E Banka', { opening: '100000' })
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  // Bir yıl boyunca aylık 10.000 TL gelir → net varlık nominal olarak artar
  const dates = Array.from({ length: 12 }, (_, i) => iso(addDays(new Date(), -360 + i * 30)))
  await page.evaluate(async (dates) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const acc = await new Promise<{ id: string; workspaceId?: string }>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll()
      q.onsuccess = () => r((q.result as { id: string; name: string; workspaceId?: string }[]).find(a => a.name === 'E2E Banka')!)
    })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      dates.forEach((date, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'income', amount: 10000, currency: 'TRY', accountId: acc.id, description: `Maaş ${i}`,
        date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: acc.workspaceId, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
  }, dates)
}


test('net varlık: enflasyondan arındırılmış değişim ve ikinci çizgi', async ({ page }) => {
  await openApp(page)
  await seedYear(page)
  await page.reload()
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  const real = page.getByTestId('nw-real-change')
  await expect(real).toContainText('enflasyondan arındırılmış')
  // Nominal artış enflasyondan arındırılmış artıştan büyük olmalı (enflasyon > 0)
  const realPct = Number((await real.innerText()).match(/([+−-])%(\d+[.,]\d)/)!.slice(1).join('').replace('−', '-').replace('+', '').replace(',', '.'))
  expect(realPct).toBeLessThan(100)
  await expect(page.getByTestId('nw-legend')).toContainText('Bugünün parasıyla')
  await expect(page.getByTestId('nw-legend')).toContainText(/TÜFE \S+ \d{4}'a kadar/)
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(2200)
    await page.getByTestId('nw-legend').locator('xpath=ancestor::*[contains(@class,"rounded")][1]').screenshot({ path: `${process.env.SHOT_DIR}/nw-inflation.png` })
  }
})

/* TÜFE kendiliğinden güncellenir (Ara 2026): TCMB'den gelen yeni ay
   localStorage'da saklanır, açılışta endekse eklenir ve "TÜFE <ay>'a kadar"
   yeni ayı gösterir. Doğrulanmayan veri (ortak aylar tutmuyor) yok sayılır. */
test('net varlık: TCMB\'den gelen yeni TÜFE ayı açılışta kullanılır', async ({ page }) => {
  const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
  const add = (m: string, n: number) => { const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}` }
  const label = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
  const next = add(TUFE_LAST, 1)
  const months = [-2, -1, 0].map(k => ({ month: add(TUFE_LAST, k), pct: TUFE_MONTHLY_PCT.at(k - 1)! }))
  // TCMB'ye gerçekten gidilmesin
  await page.route('**/api/tufe', r => r.fulfill({ json: { months: [...months, { month: next, pct: 1 }] } }))

  await openApp(page)
  await seedYear(page)
  await page.reload()
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect(page.getByTestId('nw-legend')).toContainText(`TÜFE ${label(TUFE_LAST)}'a kadar`)

  // Bozuk veri (ortak aylar tutmuyor) yok sayılır
  await page.evaluate(([k, m]) => localStorage.setItem(k, m), ['fintrack.tufeExtra.v1', JSON.stringify({ months: [...months.map(x => ({ ...x, pct: x.pct + 5 })), { month: next, pct: 1 }] })])
  await page.reload()
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect(page.getByTestId('nw-legend')).toContainText(`TÜFE ${label(TUFE_LAST)}'a kadar`)

  await page.evaluate(([k, m]) => localStorage.setItem(k, m), ['fintrack.tufeExtra.v1', JSON.stringify({ months: [...months, { month: next, pct: 1 }] })])
  await page.reload()
  await page.getByRole('button', { name: 'Yıllık', exact: true }).click()
  await expect(page.getByTestId('nw-legend')).toContainText(`TÜFE ${label(next)}'a kadar`)
  if (process.env.SHOT_DIR) await page.getByTestId('nw-legend').screenshot({ path: `${process.env.SHOT_DIR}/nw-tufe-next.png` })
})
