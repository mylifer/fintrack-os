import { test, expect, openApp, createAccount, iso, addDays } from './helpers'

/* Transferin karşı hesabı açıklamanın yanında, aynı satırda (kullanıcı
   seçimi E, Ara 2026): ok + logo + soluk ad. */
test.use({ viewport: { width: 1440, height: 1000 } })

test('transfer: hedef hesap açıklamanın yanında', async ({ page }) => {
  await openApp(page)
  for (const name of ['E2E Vadesiz', 'Garanti Business']) {
    const dlg = await createAccount(page, name, { opening: '10000' })
    await dlg.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dlg).toHaveCount(0)
  }
  const fromId = await page.evaluate(async (date) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const accs = await new Promise<{ id: string; name: string; workspaceId?: string }[]>(r => {
      const q = db.transaction('accounts').objectStore('accounts').getAll(); q.onsuccess = () => r(q.result)
    })
    const from = accs.find(a => a.name === 'E2E Vadesiz')!, to = accs.find(a => a.name === 'Garanti Business')!
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction('transactions', 'readwrite')
      t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: 'transfer', amount: 1500, currency: 'TRY', accountId: from.id, toAccountId: to.id,
        description: 'Kredi Kartı Ödemesi', date, tags: [], createdAt: ts, updatedAt: ts, workspaceId: from.workspaceId, isInstallment: false,
      })
      t.oncomplete = res; t.onerror = rej
    })
    return from.id
  }, iso(addDays(new Date(), -3)))
  await page.goto(`/accounts/${fromId}`)
  const peer = page.getByTestId('xfer-peer').first()
  await expect(peer).toContainText('Garanti Business')
  const title = page.getByText('Kredi Kartı Ödemesi', { exact: true }).first()
  const [pb, tb] = [(await peer.boundingBox())!, (await title.boundingBox())!]
  // Aynı satırda: dikey merkezler hizalı, hesap adı açıklamanın sağında
  expect(Math.abs((pb.y + pb.height / 2) - (tb.y + tb.height / 2))).toBeLessThan(4)
  expect(pb.x).toBeGreaterThan(tb.x + tb.width)
  if (process.env.SHOT_DIR) {
    await peer.locator('xpath=ancestor::*[contains(@class,"rounded")][2]').screenshot({ path: `${process.env.SHOT_DIR}/xfer-inline.png` })
  }
  // Liste görünümünde de aynı satırda
  await page.getByRole('button', { name: 'Liste', exact: true }).click()
  const peer2 = page.getByTestId('xfer-peer').first()
  await expect(peer2).toContainText('Garanti Business')
  const [p2, t2] = [(await peer2.boundingBox())!, (await page.getByText('Kredi Kartı Ödemesi', { exact: true }).first().boundingBox())!]
  expect(Math.abs((p2.y + p2.height / 2) - (t2.y + t2.height / 2))).toBeLessThan(4)
  if (process.env.SHOT_DIR) await peer2.locator('xpath=ancestor::*[contains(@class,"rounded")][2]').screenshot({ path: `${process.env.SHOT_DIR}/xfer-inline-list.png` })

  // Ada tıklayınca o hesaba gider
  await peer.click()
  await page.waitForURL(/\/accounts\/(?!.*E2E)/)
  await expect(page.getByRole('heading', { name: 'Garanti Business' }).first()).toBeVisible()
})
