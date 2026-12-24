import { foldText } from '@/lib/auto-category'
import { formatCurrency } from '@/lib/utils/currency'
import { toMinor } from '@/lib/utils/money'
import type { Transaction } from '@/types'
import type { FoodOrder } from './order-mail'

/* ── Sipariş ↔ kayıtlı harcama ──────────────────────────────────────────────
   "Kesin" ancak hepsi doğruysa: tutar kuruşu kuruşuna aynı, harcama sipariş
   günü ya da en çok 3 gün sonrası, kayıt o uygulamanın harcaması ve İKİ YÖNDE
   de tek aday. Yakın tutar eşleşme sayılmaz; birden çok aday varsa sorulur. */

/** Banka harcamayı sipariş gününden en çok bu kadar gün sonra yazar */
export const MAX_DAYS = 3

export type OrderStatus =
  | 'sure'    // tek aday: baştan seçili
  | 'ask'     // birden çok aday ya da uygulamanın adı kayıtta geçmiyor: kullanıcı seçer
  | 'done'    // restoran adı zaten yazılı
  | 'none'    // uyan harcama yok

export interface OrderMatch {
  order: FoodOrder
  status: OrderStatus
  /** sure/done: tek; ask: tarihe yakından uzağa adaylar */
  candidates: Transaction[]
  /** Kullanıcı açıklamayı kendisi yazmış: baştan seçilmez */
  handwritten: boolean
  note: string | null
}

const alnum = (s: string) => foldText(s).replace(/[^a-z0-9]/g, '')
const days = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** Uygulamanın kayıtta görünebilecek adları (bankalar keser, bitiştirir) */
function platformKeys(platform: string): string[] {
  const p = alnum(platform)
  return p.startsWith('yemeksep') ? ['yemeksep', 'yemekpay'] : p ? [p] : []
}

export function matchOrders(input: readonly FoodOrder[], transactions: readonly Transaction[], personName: (id: string) => string | undefined): OrderMatch[] {
  // Aynı mail iki kez seçildiyse bir kez sayılır
  const orders = [...new Map(input.map(o => [o.id, o])).values()].sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? ''))
  const pool = transactions.filter(t => t.type === 'expense' && t.amount > 0 && t.currency === 'TRY' && !t.isInstallment && !t.debtId && !t.workspaceTransferId)
  const text = (t: Transaction) => alnum([t.description, t.merchant, t.recipientId ? personName(t.recipientId) : ''].filter(Boolean).join(' '))
  const isPlatform = (t: Transaction, o: FoodOrder) => { const s = text(t); return platformKeys(o.platform).some(k => s.includes(k)) }
  const inWindow = (t: Transaction, o: FoodOrder) => { const d = days(o.date, t.date); return d >= 0 && d <= MAX_DAYS }
  const near = (o: FoodOrder) => (a: Transaction, b: Transaction) => days(o.date, a.date) - days(o.date, b.date)

  // 1) Adı zaten yazılmış kayıtlar: sipariş de kayıt da eşleştirmeden çıkar
  const taken = new Set<string>()
  const doneOf = new Map<string, Transaction>()
  for (const o of orders) {
    const hit = pool.filter(t => !taken.has(t.id) && toMinor(t.amount) === toMinor(o.total) && inWindow(t, o)
      && alnum(o.restaurant) !== '' && alnum(t.description).includes(alnum(o.restaurant))).sort(near(o))[0]
    if (hit) { taken.add(hit.id); doneOf.set(o.id, hit) }
  }

  // 2) Kalanlar: tutar + tarih uyan adaylar
  const open = orders.filter(o => !doneOf.has(o.id))
  const cands = new Map(open.map(o => {
    const all = pool.filter(t => !taken.has(t.id) && toMinor(t.amount) === toMinor(o.total) && inWindow(t, o)).sort(near(o))
    const strong = all.filter(t => isPlatform(t, o))
    return [o.id, { list: strong.length ? strong : all, strong: strong.length > 0 }] as const
  }))
  const wanted = new Map<string, number>()
  for (const c of cands.values()) for (const t of c.list) wanted.set(t.id, (wanted.get(t.id) ?? 0) + 1)

  return orders.map((order): OrderMatch => {
    const done = doneOf.get(order.id)
    if (done) return { order, status: 'done', candidates: [done], handwritten: false, note: null }
    const { list, strong } = cands.get(order.id)!
    if (!list.length) {
      const other = pool.filter(t => !taken.has(t.id) && inWindow(t, order) && isPlatform(t, order) && !wanted.has(t.id)).sort(near(order))[0]
      return {
        order, status: 'none', candidates: [], handwritten: false,
        note: other
          ? `Aynı günlerde ${formatCurrency(other.amount)} tutarında bir ${order.platform} harcaması var; tutar farklı olduğu için eşleştirilmedi.`
          : `Bu tutarda harcama yok. Kart ekstresi henüz yüklenmemiş olabilir.`,
      }
    }
    const single = list.length === 1 && wanted.get(list[0].id) === 1
    if (strong && single) {
      const t = list[0]
      const d = alnum(t.description)
      const generic = !d || platformKeys(order.platform).some(k => d.includes(k)) || (!!t.merchant && alnum(t.merchant).includes(d))
      return { order, status: 'sure', candidates: list, handwritten: !generic, note: generic ? null : `Açıklamayı kendin yazmışsın: “${t.description}”. İstersen değiştir.` }
    }
    return {
      order, status: 'ask', candidates: list, handwritten: false,
      note: !strong ? `Tutar ve tarih uyuyor ama kayıtta ${order.platform} adı geçmiyor.` : 'Aynı tutarda birden çok sipariş ya da harcama var; hangisi olduğunu seç.',
    }
  })
}

/** Yazılacak açıklama. Alıcı seçili değilse uygulamanın adı kaybolmasın diye eklenir. */
export function orderDescription(o: FoodOrder, t: Transaction): string {
  return t.recipientId ? o.restaurant : `${o.restaurant} (${o.platform})`
}
