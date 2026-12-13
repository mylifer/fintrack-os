import { test, expect, openApp, seedAccount } from './helpers'

/* Yüklenme iskeleti telefonda sayfayı yatay kaydırmamalı (kullanıcı kuralı:
   "Pencereler telefonda sağa sola kaymaz", 7 Ara 2026).
   Hata: .skel-beam `inset: -1px` ile taşıyıcı kartın 1 px dışına çıkıyordu;
   kart telefonda ekran genişliğinde olduğu için belge 1 px büyüyordu. İskeletler
   kaybolunca taşma da kayboluyor, bu yüzden normal taşma testi yakalamıyor —
   ölçüm iskelet **görünürken** yapılır. */

/** Sayfayı açar; iskelet (.skel-beam) ekranda olduğu her karede yatay taşmayı
 *  ölçer. Döner: kaç kez iskelet görüldü ve görülen en büyük taşma. */
async function overflowWhileSkeleton(page: import('@playwright/test').Page, route: string) {
  await page.goto(route, { waitUntil: 'commit' })
  let samples = 0
  let worst = 0
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const r = await page.evaluate(() => ({
      beams: document.querySelectorAll('.skel-beam').length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
    if (r.beams > 0) { samples++; worst = Math.max(worst, r.overflow) }
    else if (samples > 0) break
    await page.waitForTimeout(40)
  }
  return { samples, worst }
}

test.use({ viewport: { width: 390, height: 844 } })

test('telefonda iskeletler görünürken de sayfa yatay kaymıyor', async ({ page }) => {
  await openApp(page)
  const accountId = await seedAccount(page)

  /* İskeletin GÖRÜNDÜĞÜNDEN emin ol: iskelet yalnız grafik parçası
     (next/dynamic) ve veri yüklenirken durur. Parça bir kez indirildikten
     sonra ikinci sayfada anında gelir, ölçüm penceresi kapanır ve test
     "iskelet hiç görülmedi" diye düşer (CI'de 12 Ara 2026). Parça yanıtları
     geciktirilince pencere her koşuda açık kalır; ÖLÇÜLEN ŞEY (taşma) aynı. */
  await page.route('**/_next/static/chunks/**', async r => {
    await new Promise(ok => setTimeout(ok, 400))
    await r.continue().catch(() => {})
  })

  for (const route of ['/dashboard', `/accounts/${accountId}`]) {
    const { samples, worst } = await overflowWhileSkeleton(page, route)
    expect(samples, `${route}: iskelet hiç görülmedi (ölçüm geçersiz)`).toBeGreaterThan(0)
    expect(worst, `${route}: iskelet görünürken yatay taşma`).toBe(0)
  }
})
