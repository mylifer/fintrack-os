import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Net varlık grafiğinin tooltip'i uzun günlerde kartın sınırında kesiliyordu:
   kart overflow-hidden'dı ve tooltip grafiğin görünüm kutusundan çıkamıyordu.
   Artık kartın üstüne taşabiliyor — kalem listesi kırpılmamalı. */

test('tooltip kartın dışına taşabiliyor, kalem listesi kırpılmıyor', async ({ page }) => {
  test.setTimeout(300_000)
  await openApp(page)
  const acc = await createAccount(page, 'Garanti Business', { opening: '500000' })
  await acc.getByRole('button', { name: 'Kaydet' }).click()

  // Aynı güne çok kalemli bir liste: tooltip kartın altından taşacak kadar uzun
  const day = iso(addDays(new Date(), -1))
  const items: [string, string][] = [
    ['6300', 'Duru Veteriner'], ['888', 'Paula Kafe'], ['655', 'Yemeksepeti'],
    ['611', 'Makademya Fındığı'], ['560', 'Kuruyemişçi'], ['410', 'The Liquor Pub'],
    ['152', 'Dönem Faizi'], ['47', 'KKDF + BSMV'], ['45', 'Uber Eats'],
  ]
  for (const [amount, desc] of items) {
    await page.goto('/transactions')
    await page.getByRole('button', { name: /^\+?\s*Ekle/ }).first().click()
    const form = page.getByRole('dialog', { name: 'İşlem Ekle' })
    await form.getByLabel('Tutar').fill(amount)
    await form.getByPlaceholder('Migros, Maaş, Kira...').fill(desc)
    await form.locator('input[type=date]').first().fill(day)
    const combos = form.getByRole('combobox')
    await combos.nth(0).click()
    await page.getByRole('option', { name: /Garanti Business/ }).first().click()
    await combos.nth(1).click()
    await page.getByText('Diğer Gider', { exact: true }).last().click()
    await form.getByRole('button', { name: /^Kaydet/ }).last().click()
    await expect(form).toBeHidden()
  }

  await page.goto('/dashboard')
  await page.waitForTimeout(2000)
  const box = await page.locator('.recharts-surface').nth(1).boundingBox()
  expect(box, 'net varlık grafiği').not.toBeNull()

  let tip: { rows: number; clippedBy: string } | null = null
  for (const frac of [0.2, 0.35, 0.5, 0.7, 0.9]) {
    await page.mouse.move(box!.x + box!.width * frac, box!.y + box!.height * 0.5, { steps: 4 })
    await page.waitForTimeout(400)
    tip = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.recharts-tooltip-wrapper div')]
        .find(d => (d.textContent ?? '').includes('Duru Veteriner'))
      if (!el) return null
      const r = el.getBoundingClientRect()
      // Tooltip'i kırpan bir ata var mı (overflow görünür değil ve kutusu taşıyor)?
      let clippedBy = ''
      for (let p: Element | null = el.parentElement; p; p = p.parentElement) {
        const style = getComputedStyle(p)
        if (style.overflow !== 'visible' && style.overflow !== '') {
          const pr = p.getBoundingClientRect()
          if (r.bottom > pr.bottom + 1 || r.right > pr.right + 1) clippedBy = p.tagName
          break
        }
      }
      return { rows: el.querySelectorAll('div').length, clippedBy }
    })
    if (tip) break
  }

  expect(tip, 'kalemleri gösteren tooltip').not.toBeNull()
  expect(tip!.clippedBy, 'tooltip kırpılıyor').toBe('')
  // Dokuz işlem + blok sarmalayıcıları: liste kısaltılmadan basılmalı
  expect(tip!.rows).toBeGreaterThanOrEqual(9)
})
