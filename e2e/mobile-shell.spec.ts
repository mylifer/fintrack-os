import { test, expect, openApp } from './helpers'

/* Telefon kabuğu: üst çubuk. Genel arama eskiden yalnız alt menüdeki "Diğer" (bugün "Menü")
   sayfasının içinden açılabiliyordu; bildirim zili ve gizlilik düğmesi ise
   Header'a bağlı olduğundan Header kullanmayan sayfalarda (Yatırımlar, detay
   sayfaları) mobilde hiç görünmüyordu — Header'ı olan sayfalarda ise gizlilik
   düğmesi iki kez çıkıyordu. Üçü de artık üst çubukta, her sayfada bir kez. */

test.use({ viewport: { width: 393, height: 852 } })

test('telefonda üst çubuk: arama, bildirim ve gizlilik her sayfada birer kez', async ({ page }) => {
  await openApp(page)

  for (const route of ['/dashboard', '/investments', '/transactions']) {
    await page.goto(route)
    await expect(page.getByRole('button', { name: 'Ara', exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: /^Bildirimler/ })).toHaveCount(1)
    await expect(page.getByRole('button', { name: /Tutarları (gizle|göster)/ })).toHaveCount(1)
  }

  // Arama her sayfadan tek dokunuşla açılır ve sayfalara gider
  await page.goto('/investments')
  await page.getByRole('button', { name: 'Ara', exact: true }).click()
  const palette = page.getByRole('dialog', { name: 'Genel arama' })
  await expect(palette).toBeVisible()
  await palette.getByRole('combobox').fill('kategori')
  await palette.getByRole('combobox').press('Enter')
  await expect(palette).toBeHidden()
  await expect(page).toHaveURL(/\/categories/)
})

/* Yatay kaydırma: telefonda hiçbir sayfa ekrandan taşmamalı. Üç sayfa taşıyordu
   (Raporlar 209px, Tahmin 93px, İstatistikler 69px) — hepsi tek satıra sığmayan
   seçenek şeritlerindendi. Yeni bir şerit/tablo eklenince burası kırmızıya
   düşer. İçinde kendi yatay kaydırması olan kutular (dönem sekmeleri) sayfanın
   kaydırmasına girmez; ölçülen yalnız belgenin kendisidir. */
const ROUTES = [
  '/dashboard', '/transactions', '/accounts', '/categories', '/tags', '/investments',
  '/reports', '/statistics', '/forecast', '/budgets', '/goals', '/debts', '/payments',
  '/recurring', '/subscriptions', '/kisiler',
  '/ekstre-yukle', '/settings',
]

test('telefonda hiçbir sayfa yatay kaymıyor', async ({ page }) => {
  test.setTimeout(180_000)
  await openApp(page)
  const overflowing: string[] = []
  for (const route of ROUTES) {
    await page.goto(route)
    await page.waitForTimeout(700)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    if (overflow > 0) overflowing.push(`${route} (+${overflow}px)`)
  }
  expect(overflowing, 'yatay kayan sayfalar').toEqual([])
})

/* Ayarlar bölüm gezintisi: masaüstünde kenar çubuğunun yanındaki katman, lg
   altında ise yapışkan başlığın içindeki şerit + alttan açılan liste. Eskiden
   telefonda 11 bölüm, 393px ekranda 1355px'lik yatay bir çip şeridiydi ve sayfa
   kaydırılınca tamamen kayboluyordu. */
test('telefonda ayarlar: bölüm listesi her kaydırmada elinin altında', async ({ page }) => {
  await openApp(page)
  await page.goto('/settings')
  const bar = page.getByRole('button', { name: /Bölümler/ })
  await expect(bar).toContainText('Uygulama')

  // Sayfayı aşağı kaydır: şerit yapışkan başlığın içinde olduğu için durur
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.waitForTimeout(400)
  await expect(bar).toBeVisible()

  // Listeden bir bölüme atla
  await bar.click()
  const sheet = page.getByRole('dialog').filter({ hasText: 'Ayarlar bölümleri' })
  await expect(sheet.getByRole('link')).toHaveCount(13)
  await sheet.getByRole('link', { name: 'Yedekleme' }).click()
  await expect(sheet).toBeHidden()

  // Bölüm başlığı yapışkan başlığın ALTINDA kalır (arkasına girmez) ve şerit
  // o bölümü gösterir
  const pos = await page.evaluate(() => ({
    section: Math.round(document.getElementById('yedekleme')!.getBoundingClientRect().top),
    headerBottom: Math.round(document.querySelector('header')!.getBoundingClientRect().bottom),
  }))
  expect(pos.section).toBeGreaterThanOrEqual(pos.headerBottom)
  await expect(bar).toContainText('Yedekleme')
})

/* Pencereler telefonda sağa sola kaymaz (kullanıcı, Ara 2026). İki kaynak:
   1) iOS, yazısı 16 px'ten küçük alana odaklanınca ekranı büyütür ve büyüyen
      pencere parmakla yatay kayar → telefonda yazı alanları 16 px;
   2) overflow-y:auto x eksenini de kaydırılabilir yapar → pencere ve içindeki
      kaydırma kutuları yatayda kesik (overflow-x hidden). */
test('telefonda pencereler: yazı alanları 16 px, yatay kaydırma yok', async ({ page }) => {
  await openApp(page)
  const check = async (dialog: ReturnType<typeof page.getByRole>) => {
    await expect(dialog).toBeVisible()
    const r = await dialog.evaluate(root => {
      const small: string[] = []
      const scrollX: string[] = []
      for (const el of [root as HTMLElement, ...root.querySelectorAll<HTMLElement>('*')]) {
        const cs = getComputedStyle(el)
        if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]), select, textarea')
          && el.getBoundingClientRect().width > 0 && parseFloat(cs.fontSize) < 16) small.push(`${el.tagName} ${cs.fontSize}`)
        if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) scrollX.push(el.className.toString().slice(0, 60))
      }
      return { small, scrollX }
    })
    expect(r.small, '16 px altı yazı alanı').toEqual([])
    expect(r.scrollX, 'yatay kayan kutu').toEqual([])
  }

  await page.getByRole('button', { name: 'İşlem ekle' }).click()
  const tx = page.getByRole('dialog', { name: 'İşlem Ekle' })
  await check(tx)
  await page.keyboard.press('Escape')

  await page.goto('/investments')
  await page.getByRole('button', { name: 'Al', exact: true }).first().click()
  await check(page.getByRole('dialog', { name: 'Yatırım İşlemi' }))
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Ara', exact: true }).click()
  await check(page.getByRole('dialog', { name: 'Genel arama' }))
})
