import { test, expect, openApp, createAccount } from './helpers'
import { cardCycle } from '../src/lib/payments/card-cycles'

/* Kart Takvimi Ödeme Takibi'ne katıldı: kartın ekstre günleri "takip ayarları"
   penceresinde, aya özel kesim tarihi o ayın ödeme penceresinde. */

const pad = (n: number) => String(n).padStart(2, '0')
const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

async function newCard(page: import('@playwright/test').Page, name: string) {
  await openApp(page)
  const dlg = await createAccount(page, name, { type: 'Kredi Kartı' })
  await dlg.locator('[id="kredi-limiti"]').fill('50000')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
}

test('kart ayarları: kesim girilince son ödeme kendiliğinden; aya özel kesim ve varsayılana dönüş', async ({ page }) => {
  await newCard(page, 'Test Kartı')

  // Eski adres Ödeme Takibi'ne gider
  await page.goto('/kart-takvimi')
  await expect(page).toHaveURL(/\/payments$/)

  await page.getByRole('button', { name: /Test Kartı.*ödeme gününü gir/ }).click()
  const settings = page.getByRole('dialog', { name: /Test Kartı · takip ayarları/ })
  await expect(settings).toBeVisible()
  // Kesim 24 → son ödeme günü kendiliğinden 4 (kesim + 10 gün)
  await settings.getByLabel('Kesim günü', { exact: true }).fill('24')
  await expect(settings.getByLabel('Son ödeme günü', { exact: true })).toHaveValue('4')
  await expect(settings.getByLabel('Fark (gün)', { exact: true })).toHaveValue('10')
  await expect(settings.getByText(/Diğer banka kuralı/)).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/card-settings.png` })
  await settings.getByRole('button', { name: 'Kaydet' }).click()
  await expect(settings).toHaveCount(0)

  // Bu ayın ödemesi: kural kesim + 10, hafta sonu/tatilde ilk iş günü
  const want = cardCycle({ statementDay: 24, dueDay: 4, gapDays: 10, holidayRule: 'due' }, monthKey(new Date()))
  const openMonth = async () => {
    await page.getByRole('button', { name: 'Test Kartı düzenle' }).first().click()
    const d = page.getByRole('dialog', { name: /Test Kartı · / })
    await expect(d).toBeVisible()
    return d
  }
  let edit = await openMonth()
  const kesim = () => edit.getByLabel('Ekstre kesim tarihi', { exact: true })
  await expect(kesim()).toHaveValue(want.closing)
  await expect(edit.getByLabel('Son ödeme tarihi', { exact: true })).toHaveValue(want.dueDate!)

  // Banka bu ay kesimi bir gün öne aldı → yalnız bu ay
  const [y, mo, d] = want.closing.split('-').map(Number)
  const earlier = new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10)
  await kesim().fill(earlier)
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/card-month.png` })
  await edit.getByRole('button', { name: 'Kaydet' }).click()
  await expect(edit).toHaveCount(0)

  edit = await openMonth()
  await expect(kesim()).toHaveValue(earlier)
  await edit.getByRole('button', { name: /^Varsayılana al/ }).click()
  await expect(kesim()).toHaveValue(want.closing)
  await edit.getByRole('button', { name: 'Kaydet' }).click()
  await expect(edit).toHaveCount(0)

  edit = await openMonth()
  await expect(kesim()).toHaveValue(want.closing)
  await expect(edit.getByRole('button', { name: /^Varsayılana al/ })).toHaveCount(0)
})

test('kart ayarları: olağan dışı kesim/son ödeme çifti uyarılır ve tek tıkla düzeltilir', async ({ page }) => {
  await newCard(page, 'Garanti Deneme')
  await page.goto('/payments')
  await page.getByRole('button', { name: /Garanti Deneme.*ödeme gününü gir/ }).click()
  const settings = page.getByRole('dialog', { name: /Garanti Deneme · takip ayarları/ })

  await settings.getByLabel('Kesim günü', { exact: true }).fill('11')
  // Elle 16 girilir: kesimden 5 gün — yasal 10 günün altı (fark silinir)
  await settings.getByLabel('Son ödeme günü', { exact: true }).fill('16')
  await expect(settings.getByLabel('Fark (gün)', { exact: true })).toHaveValue('')
  await expect(settings.getByText(/kesimden 5 gün sonra görünüyor/)).toBeVisible()
  await expect(settings.getByText(/Garanti BBVA kuralı/)).toBeVisible()

  await settings.getByRole('button', { name: 'Kesim 6 olsun' }).click()
  await expect(settings.getByLabel('Kesim günü', { exact: true })).toHaveValue('6')
  await expect(settings.getByLabel('Son ödeme günü', { exact: true })).toHaveValue('16')
  await expect(settings.getByText(/görünüyor/)).toHaveCount(0)
  await settings.getByLabel('Asgari ödeme %', { exact: true }).fill('40')
  await settings.getByRole('button', { name: 'Kaydet' }).click()
  await expect(settings).toHaveCount(0)

  // Kayıtlı: ayın penceresinden "Kart ayarları" ile yeniden açılır
  await page.getByRole('button', { name: 'Garanti Deneme düzenle' }).first().click()
  const edit = page.getByRole('dialog', { name: /Garanti Deneme · / })
  await edit.getByRole('button', { name: 'Kart ayarları' }).click()
  const again = page.getByRole('dialog', { name: /Garanti Deneme · takip ayarları/ })
  await expect(again.getByLabel('Kesim günü', { exact: true })).toHaveValue('6')
  await expect(again.getByLabel('Son ödeme günü', { exact: true })).toHaveValue('16')
  await expect(again.getByLabel('Asgari ödeme %', { exact: true })).toHaveValue('40')
})
