import { test, expect, openApp } from './helpers'

/* Küçük favicon'lar beyaz bir zeminin ortasına konuyordu; koyu temada logonun
   etrafında beyaz çerçeve görünüyordu (kullanıcı, Ara 2026). Artık zemin
   logonun kenarına göre seçilir: kenarı saydamsa zemin yok, tek renkse o renk.
   Google favicon servisi sahte, küçük (32 px) PNG'lerle yanıtlanır. */
test.use({ viewport: { width: 1280, height: 900 } })

async function png(page: import('@playwright/test').Page, kind: 'rounded' | 'solid'): Promise<Buffer> {
  const b64 = await page.evaluate((kind) => {
    const c = document.createElement('canvas'); c.width = 32; c.height = 32
    const g = c.getContext('2d')!
    if (kind === 'rounded') {
      g.fillStyle = '#f07832'; g.beginPath(); g.roundRect(1, 1, 30, 30, 7); g.fill()
    } else {
      g.fillStyle = '#1428c8'; g.fillRect(0, 0, 32, 32)
    }
    g.fillStyle = '#fff'; g.fillRect(9, 14, 14, 4)
    return c.toDataURL('image/png').split(',')[1]
  }, kind)
  return Buffer.from(b64, 'base64')
}

test('küçük logolarda beyaz çerçeve yok', async ({ page }) => {
  await openApp(page)
  const rounded = await png(page, 'rounded')
  const solid = await png(page, 'solid')
  await page.route('https://www.google.com/s2/favicons**', route => {
    const body = route.request().url().includes('yuvarlak.example') ? rounded : solid
    return route.fulfill({ status: 200, contentType: 'image/png', body, headers: { 'access-control-allow-origin': '*' } })
  })

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction(['people'], 'readwrite')
      t.objectStore('people').put({ id: crypto.randomUUID(), name: 'Yuvarlak Logo', role: 'recipient', url: 'yuvarlak.example', createdAt: ts, isArchived: false })
      t.objectStore('people').put({ id: crypto.randomUUID(), name: 'Dolu Logo', role: 'recipient', url: 'dolu.example', createdAt: ts, isArchived: false })
      t.oncomplete = res; t.onerror = rej
    })
  })
  await page.reload()
  // Logo indirme gizlilik ayarıyla açılır (varsayılan kapalı)
  await page.goto('/settings')
  await page.getByRole('switch', { name: /İnternetten logo getir/ }).check()
  await page.goto('/alicilar')
  await page.evaluate(() => document.documentElement.classList.add('dark'))

  const tile = (name: string) => page.locator(`img[alt="${name}"]`).first().locator('..')
  // Saydam kenarlı logo: kutunun zemini yok, logo kutuyu doldurur, halka çizilmez
  await expect(tile('Yuvarlak Logo')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('img[alt="Yuvarlak Logo"]').first()).toHaveCSS('width', /^(2[4-9]|3\d|4\d)(\.\d+)?px$/)
  // Opak tek renk kenar: zemin logonun kendi rengi (beyaz değil)
  await expect(tile('Dolu Logo')).toHaveCSS('background-color', 'rgb(20, 40, 200)')

  if (process.env.SHOT_DIR) {
    await page.locator('img[alt="Yuvarlak Logo"]').first().locator('xpath=ancestor::*[self::a or self::li or self::div][1]').screenshot({ path: `${process.env.SHOT_DIR}/logo-rounded.png` }).catch(() => {})
    await page.screenshot({ path: `${process.env.SHOT_DIR}/logo-edge.png` })
  }
})
