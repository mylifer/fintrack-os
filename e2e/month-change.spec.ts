import { test, expect, openApp } from './helpers'

/* Yayından sonra ay değişince (1 Oca 2027): sunucunun hazırladığı sayfada eski
   ayın adı yazıyor, tarayıcı uyuşmazlık hatası verip sayfayı baştan çiziyordu.
   Uyuşmazlık hatasını `test` fikstürünün konsol denetimi yakalar. */
test('sunucudan sonra ay değişmişse sayfalar doğru ayı hatasız yazar', async ({ page }) => {
  test.setTimeout(180_000)
  const t = new Date()
  const later = new Date(t.getFullYear() + 1, t.getMonth() + 1, 15, 12)
  const month = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(later)
  await page.clock.setFixedTime(later)
  await openApp(page)
  for (const [path, label] of [
    ['/dashboard', month], ['/reports', month], ['/budgets', month], ['/reports/bank-fees', String(later.getFullYear())],
  ]) {
    await page.goto(path)
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
})
