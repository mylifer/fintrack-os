import { test, expect, openApp } from './helpers'

/* Ayarlar → "Taksitli İadelerin İşaretini Onar".

   Onarımın hesabı birim testlerde (refund-installments.test.ts, store/
   refund-sign-repair.test.ts). Burada kartın gerçek uygulamada yüklendiği,
   "Tara"nın çalıştığı ve bozuk kaydı olmayan bir veride doğru boş durumu
   yazdığı doğrulanır — kart yanlış store alanına bağlanırsa (fixRefundSignGroups
   yoksa) tıklama anında patlar ve bu test konsol hatasıyla düşer. */
test('onarım kartı taranır ve temiz veride "onarılacak iade yok" der', async ({ page }) => {
  await openApp(page)
  await page.goto('/settings#veri-sagligi')
  // Sayfa hidrasyonu bitmeden yapılan tıklama hiçbir şey yapmaz (olay bağlı değil)
  await page.waitForTimeout(2000)
  const card = page.locator('div.border-t', { hasText: 'Taksitli İadelerin İşaretini Onar' }).last()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Tara' }).click()
  await expect(page.getByText('Onarılacak iade yok')).toBeVisible()
})
