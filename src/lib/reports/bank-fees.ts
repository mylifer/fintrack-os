import type { Account, Category, Transaction } from '@/types'
import { foldText } from '@/lib/auto-category'
import { expandCategoryIds, isPosted } from '@/lib/utils/calculations'
import { expandByCategory } from '@/lib/utils/categorySplits'
import { baseAmount } from '@/lib/utils/fx'
import { toMajor, toMinor } from '@/lib/utils/money'
import { isReconciliation } from '@/lib/utils/reconciliation'
import { isBankChargeCategory } from '@/lib/statement-import/merchant'

/* ── "Bankalara ne ödedim?" ──────────────────────────────────────────────────
   Bir satır iki yoldan sayılır:
     1. Kategorisi "Banka Giderleri" (ya da altı) ise her zaman;
     2. değilse açıklaması bankaya özgü bir masrafsa (gecikme faizi, KKDF,
        kart aidatı, EFT ücreti …).
   "Ücret" ve "aidat" tek başına yetmez: muhasebe ücreti ve apartman aidatı
   banka masrafı değildir. Mevduat stopajı da sayılmaz (faiz gelirinin vergisi).
   İade edilen aidat eksi satırdır, toplamdan düşer. */

export type FeeKind = 'interest' | 'card' | 'tax' | 'service'
export const FEE_KIND_LABEL: Record<FeeKind, string> = {
  interest: 'Faizler',
  card:     'Kart aidatı',
  tax:      'Faiz vergileri (KKDF, BSMV)',
  service:  'Komisyon ve ücretler',
}

const TAX = /\b(kkdf|bsmv)\b/
const CARD = /\bkart\w* (yillik )?(uyelik )?(aidat|ucret)|\byillik kart|\bkart uyelik|\bkart aidat/
const MEMBERSHIP = /\byillik (uyelik|ucret|aidat)|\buyelik (ucret|aidat)/
const INTEREST = /\b(donem|gecikme|gec odeme|temerrut|nakit avans|akdi|alisveris|kredi karti|kart|kmh|ek hesap|kredili mevduat)( \w+)? faiz/
const SERVICE = /\b(eft|havale|fast|swift|atm|para cekme|para transfer\w*|nakit avans|hesap isletim|sms|ekstre|mkk|banka|bankacilik|kart basim)( \w+)? (ucret|masraf|komisyon|aidat)/

export function feeKindOf(t: Pick<Transaction, 'description' | 'merchant'>, opts: { bankCategory: boolean; card: boolean }): FeeKind | null {
  const f = foldText(t.description)
  if (TAX.test(f)) return 'tax'
  if (INTEREST.test(f)) return 'interest'
  if (CARD.test(f) || (MEMBERSHIP.test(f) && (opts.bankCategory || (opts.card && !t.merchant)))) return 'card'
  if (SERVICE.test(f)) return 'service'
  if (!opts.bankCategory) return null
  return /faiz/.test(f) ? 'interest' : /aidat|uyelik/.test(f) ? 'card' : 'service'
}

export interface BankFees {
  total: number
  prevTotal: number
  kinds: { kind: FeeKind; amount: number }[]
  accounts: { accountId: string; amount: number }[]
  /** 12 ay, Ocak → Aralık */
  months: number[]
  items: Transaction[]
  /** Kaydı olan yıllar (yeni → eski) */
  years: number[]
}

export function buildBankFees(
  transactions: readonly Transaction[],
  year: number,
  opts: { categories: Category[]; accounts: readonly Pick<Account, 'id' | 'type'>[]; asOf: string },
): BankFees {
  const bankCats = expandCategoryIds(opts.categories.filter(isBankChargeCategory).map(c => c.id), opts.categories)
  const cards = new Set(opts.accounts.filter(a => a.type === 'credit_card').map(a => a.id))
  const kinds = new Map<FeeKind, number>(), accounts = new Map<string, number>()
  const months = Array<number>(12).fill(0)
  const items: Transaction[] = []
  const years = new Set<number>()
  let total = 0, prev = 0

  const live = transactions.filter(t => t.type === 'expense' && !t.deleted_at && !t.debtId && !t.icon && !t.workspaceTransferId
    && !isReconciliation(t) && isPosted(t, opts.asOf))
  for (const t of expandByCategory(live)) {
    const kind = feeKindOf(t, { bankCategory: !!t.categoryId && bankCats.has(t.categoryId), card: cards.has(t.accountId) })
    if (!kind) continue
    const y = Number(t.date.slice(0, 4))
    years.add(y)
    const m = toMinor(baseAmount(t))
    // Devam eden yıl geçen yılın aynı gününe kadar olan kısmıyla kıyaslanır
    if (y === year - 1 && (Number(opts.asOf.slice(0, 4)) !== year || t.date.slice(5, 10) <= opts.asOf.slice(5, 10))) prev += m
    if (y !== year) continue
    total += m
    kinds.set(kind, (kinds.get(kind) ?? 0) + m)
    accounts.set(t.accountId, (accounts.get(t.accountId) ?? 0) + m)
    months[Number(t.date.slice(5, 7)) - 1] += m
    items.push(t)
  }
  const desc = <K,>(map: Map<K, number>) => [...map].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1])
  return {
    total: toMajor(total), prevTotal: toMajor(prev),
    kinds: desc(kinds).map(([kind, v]) => ({ kind, amount: toMajor(v) })),
    accounts: desc(accounts).map(([accountId, v]) => ({ accountId, amount: toMajor(v) })),
    months: months.map(toMajor),
    items: items.sort((a, b) => b.date.localeCompare(a.date)),
    years: [...years].sort((a, b) => b - a),
  }
}
