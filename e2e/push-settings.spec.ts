import { test, expect, openApp } from './helpers'

test('Ayarlar → Bildirimler kartı görünür; sunucu ayarı yoksa açıklama gösterir', async ({ page }) => {
  await openApp(page)
  await page.goto('/settings#bildirimler')
  const card = page.getByTestId('push-settings')
  await expect(card).toBeVisible()
  await expect(card.getByText('Telefon bildirimleri')).toBeVisible()
  // E2E ortamında VAPID anahtarı yok → buton yerine açıklama
  await expect(card.getByTestId('push-unavailable')).toContainText('Bildirim sunucusu henüz ayarlanmadı')
  if (process.env.SHOT_DIR) await card.screenshot({ path: `${process.env.SHOT_DIR}/push-settings.png` })
})

test('zamanlayıcı ucu gizli anahtar olmadan reddeder', async ({ request }) => {
  const res = await request.get('/api/push/send')
  expect(res.status()).toBe(401)
  const bad = await request.get('/api/push/send', { headers: { authorization: 'Bearer yanlis' } })
  expect(bad.status()).toBe(401)
})
