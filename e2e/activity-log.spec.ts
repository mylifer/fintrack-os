import type { Page } from '@playwright/test'
import { test, expect, openApp, createAccount } from './helpers'

/* Ayarlar → Geçmiş → İşlem kaydı (kullanıcı seçimi D, 23 Ara 2026): solda
   eylemler, sağda seçilenin ayrıntısı; telefonda ayrıntı listenin yerine açılır. */

async function seed(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const all = <T,>(store: string) => new Promise<T[]>(r => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result as T[]) })
    const acc = (await all<{ id: string; name: string; workspaceId?: string }>('accounts')).find(a => a.name.startsWith('Odeabank'))!
    const cat = (await all<{ id: string; name: string }>('categories'))[0]
    const now = Date.now()
    const at = (min: number) => new Date(now - min * 60_000).toISOString()
    const base = { workspaceId: acc.workspaceId, isInstallment: false, currency: 'TRY', accountId: acc.id, type: 'expense', deleted_at: null }
    const txs = ['Migros', 'Shell', 'Kahve Dünyası'].map((description, i) => ({
      ...base, id: `log-tx-${i}`, description, amount: [1260, 580, 95.5][i], date: at(60).slice(0, 10), categoryId: cat.id,
      createdAt: at(60), updatedAt: at(60),
    }))
    const log = (o: Record<string, unknown>) => ({ entity: 'transactions', workspaceId: acc.workspaceId, partial: null, undoOf: null, device: 'Chrome · macOS', deleted_at: null, ...o })
    const rows = [
      ...txs.slice(0, 2).map((t, i) => log({
        id: `log-${i}`, at: at(60), entityId: t.id, label: t.description, action: 'create', source: 'import', batchId: 'log-b1', rowUpdatedAt: t.updatedAt,
        changes: Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'updatedAt').map(([k, v]) => [k, [null, v]])),
      })),
      log({ id: 'log-2', at: at(59), entity: 'accounts', entityId: acc.id, label: acc.name, action: 'update', source: 'import', batchId: 'log-b2', changes: { reconciliations: [null, [{}]] } }),
      log({ id: 'log-3', at: at(60 * 26), entityId: txs[2].id, label: txs[2].description, action: 'update', source: 'form', batchId: 'log-b3', rowUpdatedAt: txs[2].updatedAt, changes: { amount: [80, 95.5], notes: [null, 'Toplantı'] } }),
    ]
    // Bildirimden atlanan kart ödemeleri: kendi adı olmayan ay kayıtları
    const occ = { id: 'log-occ', targetKind: 'card', targetId: acc.id, month: '2026-11', status: 'skipped', dueDate: '2026-11-15', workspaceId: acc.workspaceId }
    rows.push(log({
      id: 'log-4', at: at(60 * 50), entity: 'payment_occurrences', entityId: occ.id, label: null, action: 'create', source: 'app', batchId: 'log-b4',
      changes: Object.fromEntries(Object.entries(occ).map(([k, v]) => [k, [null, v]])),
    }))
    const w = db.transaction(['transactions', 'activityLog'], 'readwrite')
    for (const t of txs) w.objectStore('transactions').put(t)
    // Hesabı açarken oluşan kayıt listeyi karıştırmasın
    w.objectStore('activityLog').clear()
    for (const r of rows) w.objectStore('activityLog').put(r)
    await new Promise(r => { w.oncomplete = r })
    db.close()
  })
}

async function open(page: Page) {
  await openApp(page)
  const dlg = await createAccount(page, 'Odeabank Kart')
  await dlg.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dlg).toHaveCount(0)
  await seed(page)
  await page.goto('/settings#gecmis')
  await expect(page.getByTestId('activity-log')).toBeVisible()
}
const shot = async (page: Page, name: string) => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) }

test('ekstre tek satır, ayrıntı yanında; geri alınca işaretlenir', async ({ page }) => {
  await open(page)
  const list = page.getByTestId('activity-log')
  const detail = page.getByTestId('activity-detail')
  await expect(list.getByRole('button')).toHaveCount(3)
  await expect(list.getByRole('button').first()).toContainText('Odeabank Kart ekstresi yüklendi')
  await expect(list.getByRole('button').first()).toContainText('2 işlem eklendi, bakiye bankayla tuttu')
  await expect(detail).toContainText('Migros')
  await expect(detail).toContainText('2 işlem silinir, 1 kayıt önceki hâline döner')
  await shot(page, 'activity-desktop')

  await list.getByRole('button', { name: /Kahve Dünyası/ }).click()
  await expect(detail).toContainText('Değişen işlem')
  await expect(detail).toContainText('₺95,50')
  await shot(page, 'activity-desktop-edit')

  await list.getByRole('button', { name: /Kasım 2026 ödemesi atlandı/ }).click()
  await expect(detail).toContainText('Odeabank Kart, Kasım 2026')
  await expect(detail).toContainText('Atlandı')
  await expect(detail).toContainText('para hareketlerine dokunulmaz')
  await expect(detail).not.toContainText('Adsız')
  await shot(page, 'activity-desktop-payment')

  await list.getByRole('button', { name: /ekstresi yüklendi/ }).click()
  await detail.getByRole('button', { name: 'Bu yüklemeyi geri al' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Geri al' }).click()
  await expect(page.getByRole('status')).toContainText('kayıt eski hâline döndü')
  await expect(list.getByRole('button').first()).toContainText('Geri alındı: Odeabank Kart ekstresi yüklendi')
  await expect(list.getByRole('button', { name: /^(?!Geri alındı).*ekstresi yüklendi/ })).toContainText('Geri alındı')
  await shot(page, 'activity-desktop-undone')
})

// Paylaşılan alandaki bir üye, sahibin KİŞİSEL kaydını gösteren uydurma satır
// yazabilir; geri almak o kayda dokunmamalı (güvenlik denetimi 26 Ara 2026, G1)
test('başka alandaki kaydı gösteren satır geri alınmaz', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const w = db.transaction(['transactions', 'activityLog'], 'readwrite')
    const get = (id: string) => new Promise<Record<string, unknown>>(r => { const q = w.objectStore('transactions').get(id); q.onsuccess = () => r(q.result) })
    const tx = await get('log-tx-2')
    w.objectStore('transactions').put({ ...tx, id: 'ozel-tx', description: 'Özel kayıt', workspaceId: 'ws-kisisel' })
    w.objectStore('activityLog').put({
      id: 'log-uydurma', at: new Date().toISOString(), entity: 'transactions', entityId: 'ozel-tx', label: 'Uydurma satır', action: 'update',
      source: 'form', batchId: 'log-uydurma', rowUpdatedAt: tx.updatedAt, workspaceId: tx.workspaceId, partial: null, undoOf: null, device: null, deleted_at: null,
      changes: { workspaceId: [tx.workspaceId, 'ws-kisisel'], amount: [1, 95.5] },
    })
    await new Promise(r => { w.oncomplete = r })
    db.close()
  })
  await page.reload()
  await page.getByTestId('activity-log').getByRole('button', { name: /Uydurma satır/ }).click()
  await page.getByTestId('activity-detail').getByRole('button', { name: /geri al/i }).click()
  await expect(page.getByText('Bu kayıt artık başka bir çalışma alanında; buradan geri alınamaz.')).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await shot(page, 'activity-desktop-blocked')
  const row = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const out = await new Promise<{ amount: number; workspaceId: string }>(r => { const q = db.transaction('transactions').objectStore('transactions').get('ozel-tx'); q.onsuccess = () => r(q.result) })
    db.close()
    return out
  })
  expect(row).toMatchObject({ amount: 95.5, workspaceId: 'ws-kisisel' })
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('ayrıntı listenin yerine açılır, geri dönülür', async ({ page }) => {
    await open(page)
    const list = page.getByTestId('activity-log')
    await expect(page.getByTestId('activity-detail')).toBeHidden()
    await shot(page, 'activity-phone')
    await list.getByRole('button').first().click()
    await expect(list).toBeHidden()
    await expect(page.getByTestId('activity-detail')).toContainText('Shell')
    await expect(page.getByRole('button', { name: 'Tüm kayıtlar' })).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'activity-phone-detail')
    await page.getByRole('button', { name: 'Tüm kayıtlar' }).click()
    await expect(list.getByRole('button').first()).toBeFocused()
  })
})
