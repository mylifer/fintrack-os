import { test as base, expect, type Locator, type Page } from '@playwright/test'

/* Ortak yardımcılar. `test` fikstürü her testte konsol hatalarını ve hata
   sınırını ("Bir şeyler ters gitti") izler; test sonunda ikisi de boş olmalı. */

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [async ({ page }, use) => {
    const errors: string[] = []
    page.on('console', m => {
      if (m.type() !== 'error') return
      const t = m.text()
      // Beklenen gürültü: hidrasyon uyarısı, girişsiz kipte buluta ulaşamayan
      // eşitleme / fiyat istekleri (placeholder Supabase, CI'da dış ağ)
      if (/A tree hydrated|Failed to fetch|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|net::|supabase|\[sync|\[prices|status of 5\d\d|status of 4\d\d/i.test(t)) return
      errors.push(t.slice(0, 300))
    })
    page.on('pageerror', e => errors.push(`[pageerror] ${e.message.slice(0, 300)}`))
    await use(errors)
    await expect(page.getByText('Bir şeyler ters gitti')).toHaveCount(0)
    expect(errors, 'konsol hataları').toEqual([])
  }, { auto: true }],
})

export { expect }

export const pad = (n: number) => String(n).padStart(2, '0')
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** Banka dökümü biçimi: 25.09.2026 */
export const trDate = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
export function addDays(d: Date, n: number): Date { const x = new Date(d); x.setDate(x.getDate() + n); return x }
export function addMonths(d: Date, n: number): Date { const x = new Date(d); x.setMonth(x.getMonth() + n); return x }

export const SUPABASE_HOST = 'e2e-placeholder.supabase.co'
export const USER_ID = '00000000-0000-4000-8000-000000000001'

/** Bulutu taklit eden testler için sahte oturum çerezi (sb-e2e-placeholder-auth-token) */
export function fakeSessionCookie(): string {
  const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const jwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: USER_ID, exp, role: 'authenticated', aal: 'aal1' })}.sig`
  const session = {
    access_token: jwt, refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600, expires_at: exp,
    user: { id: USER_ID, aud: 'authenticated', role: 'authenticated', email: 'e2e@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  }
  return 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
}

/** Uygulamayı açar ve ilk yükleme (Dexie + store'lar) bitene kadar bekler. */
export async function openApp(page: Page) {
  await page.goto('/dashboard')
  await expect(page.locator('header h1').first()).toBeVisible()
  await page.waitForTimeout(1500)
}

export async function createAccount(page: Page, name: string, opts: { type?: string; opening?: string } = {}) {
  await page.goto('/accounts')
  await page.getByRole('button', { name: /Yeni Hesap/ }).first().click()
  const dlg = page.getByRole('dialog')
  await dlg.locator('[id="hesap-adı"]').fill(name)
  if (opts.type) {
    await dlg.getByRole('combobox').first().click()
    await page.getByRole('option', { name: opts.type }).click()
  }
  if (opts.opening) await dlg.locator('[id="açılış-bakiyesi"]').fill(opts.opening)
  return dlg
}

/** Dosyayı diske yazmadan seçtirir. testInfo.outputPath test başlığından
 *  türetilir ("dökümden içe aktarma → …"); Türkçe karakterli/→ içeren yoldan
 *  verilen dosyada sistem Chrome'u (PW_CHANNEL=chrome) change olayını hiç
 *  tetiklemiyordu — içe aktarma penceresi yükleme adımında kalıyordu. */
export function memFile(name: string, content: string, mimeType = 'text/csv') {
  return { name, mimeType, buffer: Buffer.from(content, 'utf8') }
}

/** CSV'yi Ayarlar → İçe aktar'dan önizleyerek içe aktarır. */
export async function importCsv(page: Page, _testInfo: { outputPath: (n: string) => string }, csv: string, rows: number) {
  await page.goto('/settings#veri-yonetimi')
  await page.getByRole('button', { name: /Dosya Yükle/ }).click()
  await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles(memFile('import.csv', csv))
  await page.getByRole('button', { name: /Önizle/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`${rows} İşlemi İçe Aktar`) }).click()
  await expect(page.getByText(new RegExp(`${rows} işlem`)).first()).toBeVisible()
}

/** Ekstre önizlemesinde satırın karar seçenekleri: önerisi olmayan satırda zaten
 *  açıktır, önerilenle doldurulanda "Değiştir"le açılır. */
export async function decisionOptions(page: Page, title: string): Promise<Locator> {
  const group = page.getByRole('group', { name: `${title} için karar`, exact: true })
  if (!(await group.isVisible())) await page.getByRole('button', { name: `${title} kararını değiştir`, exact: true }).click()
  await expect(group).toBeVisible()
  return group
}

/** Satırın kararını seçer (adında `label` geçen ilk seçenek) */
export async function pickDecision(page: Page, title: string, label: string) {
  const group = await decisionOptions(page, title)
  await group.getByRole('button', { name: label }).first().click()
  await expect(group).toBeHidden()
}

/** Satırın seçili kararı (karar sütunundaki metin) */
export function decisionCell(page: Page, title: string): Locator {
  return page.getByRole('button', { name: `${title} kararını değiştir`, exact: true }).locator('..')
}

/** Hesabı (ve istenirse birkaç işlemi) doğrudan IndexedDB'ye yazar; hesabın
 *  id'sini döner. Arayüzden hesap açmak yavaş; yalnız "bir hesap detay sayfası
 *  lazım" diyen testler bunu kullanır. Grafik kartları ancak işlem varken
 *  çizildiği için varsayılan olarak 12 işlem de yazılır. workspaceId yazılmaz:
 *  hesap varsayılan alana ait sayılır. */
export async function seedAccount(page: Page, name = 'E2E Iskelet', opts: { opening?: number; txCount?: number } = {}): Promise<string> {
  const opening = opts.opening ?? 50000
  const txCount = opts.txCount ?? 12
  const dates = Array.from({ length: txCount }, (_, i) => iso(addDays(new Date(), -(txCount - i) * 7)))
  return page.evaluate(async ({ name, opening, dates }) => {
    const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('fintrack-os'); q.onsuccess = () => r(q.result) })
    const id = crypto.randomUUID()
    const ts = new Date().toISOString()
    await new Promise((res, rej) => {
      const t = db.transaction(['accounts', 'transactions'], 'readwrite')
      t.objectStore('accounts').put({
        id, name, type: 'checking', currency: 'TRY', initialBalance: opening, balance: opening,
        color: '#1A5CA3', isArchived: false, createdAt: ts, updatedAt: ts, deleted_at: null,
      })
      dates.forEach((date, i) => t.objectStore('transactions').put({
        id: crypto.randomUUID(), type: i % 4 === 0 ? 'income' : 'expense',
        amount: i % 4 === 0 ? 18000 : 900 + (i % 5) * 400, currency: 'TRY', accountId: id,
        description: i % 4 === 0 ? `Maaş ${i}` : `Market ${i}`,
        date, tags: [], createdAt: ts, updatedAt: ts, isInstallment: false,
      }))
      t.oncomplete = res; t.onerror = rej
    })
    return id
  }, { name, opening, dates })
}
