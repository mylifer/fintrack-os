import type { InvestmentTransaction, Transaction } from '@/types'
import { toMinor, toMajor } from './money'
import { taxOnGain } from './fund-tax'
import { avgCostAt } from './investment-returns'

/* ── Satışın bağlı defter satırları ──────────────────────────────────────────
   Satış hesaba üç satır yazar: anapara (maliyet; maliyet yoksa satış bedeli),
   Satış Kârı/Zararı (bedel − maliyet) ve kârlı TEFAS satışında stopaj.

   Kuruş kuralı (denetim #11): bedel ve maliyet ÖNCE hesabın para biriminde
   kuruşa çevrilir, kâr/zarar ikisinin FARKI olarak bulunur. Eskiden iki satır
   ayrı ayrı yuvarlanıyor, toplamları satışların ~%25'inde bedeli 1 kuruş
   tutmuyordu.

   Yeniden hesap (denetim #2): satıştan önceki bir alım eklenince, düzenlenince
   ya da silinince satışın maliyeti değişir; satırlar burada planlanır, store
   (investment.store) yazar. Geçmiş bozuk satırlar için aynı plan Ayarlar →
   Veri Yönetimi'ndeki onarımda önizlenir. Saf modül: store/DB yok. */

export interface SellLedgerPlan {
  hasCost: boolean
  /** Hesabın para biriminde, kuruşa yuvarlı */
  sale: number
  /** İşaretli (kâr +, zarar −); |pnl| < 0,01 → satır yok */
  pnl: number
  /** ≥ 0; 0 → satır yok */
  tax: number
  /** Aynı tutarların TL karşılıkları (amountTry damgası) */
  saleTry: number
  pnlTry: number
  taxTry: number
}

/**
 * @param rate hesabın 1 biriminin TL karşılığı (TL hesapta 1)
 * @param taxRatePct stopaj oranı (%), yoksa 0
 */
export function planSellLedger(proceedsTry: number, costTry: number, taxRatePct: number, rate: number): SellLedgerPlan {
  const toAcc = (minorTry: number) => (rate === 1 ? minorTry : Math.round(minorTry / rate))
  const proceedsMinorTry = toMinor(proceedsTry)
  const hasCost = costTry > 0.001
  if (!hasCost) {
    return {
      hasCost, sale: toMajor(toAcc(proceedsMinorTry)), pnl: 0, tax: 0,
      saleTry: toMajor(proceedsMinorTry), pnlTry: 0, taxTry: 0,
    }
  }
  const costMinorTry = toMinor(costTry)
  const gainMinorTry = proceedsMinorTry - costMinorTry
  const saleAcc = toAcc(costMinorTry)
  const pnlAcc = toAcc(proceedsMinorTry) - saleAcc
  const taxTry = taxOnGain(toMajor(gainMinorTry), taxRatePct)
  return {
    hasCost,
    sale: toMajor(saleAcc),
    pnl: toMajor(pnlAcc),
    tax: toMajor(toAcc(toMinor(taxTry))),
    saleTry: toMajor(costMinorTry),
    pnlTry: toMajor(gainMinorTry),
    taxTry,
  }
}

/* ── Yeniden hesap planı ─────────────────────────────────────────────────── */

export type LedgerChange =
  | { kind: 'patch'; before: Transaction; patch: Partial<Transaction> }
  | { kind: 'create'; row: Transaction }
  | { kind: 'delete'; row: Transaction }

export interface SellResync {
  sale: InvestmentTransaction
  changes: LedgerChange[]
  /** Satış kaydının değişen bağları (yeni/silinen kâr ya da stopaj satırı) */
  linkPatch: Partial<Pick<InvestmentTransaction, 'pnlLinkedTransactionId' | 'taxLinkedTransactionId'>>
  /** Önizleme: kâr/zarar satırının (hesap biriminde, işaretli) eski → yeni değeri */
  pnlFrom: number
  pnlTo: number
  currency: Transaction['currency']
}

export interface SellResyncManual {
  sale: InvestmentTransaction
  reason: string
}

export interface SellResyncContext {
  /** Satışın varlığındaki tüm yatırım işlemleri (maliyet buradan) */
  investTxs: readonly InvestmentTransaction[]
  /** Defter satırları (canlı) */
  ledger: readonly Transaction[]
  /** Hesabın canlı/son bilinen kuru; yoksa null */
  rateOf: (currency: Transaction['currency']) => number | null
  /** Satırı daha önce yoksa kullanılacak stopaj oranı (%) */
  configTaxRate: (sale: InvestmentTransaction) => number
  text: {
    sale: (sale: InvestmentTransaction, proceedsTry: number | undefined) => string
    profit: (sale: InvestmentTransaction) => string
    loss: (sale: InvestmentTransaction) => string
    tax: (sale: InvestmentTransaction) => string
  }
  icon: (sale: InvestmentTransaction) => string
  taxCategoryId?: string
  newId: () => string
  now: string
}

const signedMinor = (t: Transaction | undefined) =>
  !t ? 0 : (t.type === 'income' ? 1 : -1) * toMinor(t.amount)

/** Elle bakılması gereken satır mı (otomatik dokunulmaz — AGENTS.md onarım kuralı). */
function manualReason(rows: (Transaction | undefined)[]): string | null {
  for (const r of rows) {
    if (!r) continue
    if (r.debtId) return 'bağlı satır bir borca bağlı'
    if (r.categorySplits && r.categorySplits.length > 1) return 'bağlı satır kategorilere bölünmüş'
  }
  return null
}

/**
 * Satışın defter satırları, bugünkü yatırım işlemlerine göre olması gerekenden
 * farklıysa yazılacak değişiklikleri döndürür; aynıysa null. 1 kuruşluk fark
 * (eski ayrı yuvarlama) değişiklik sayılmaz.
 */
export function planSellResync(sale: InvestmentTransaction, ctx: SellResyncContext): SellResync | SellResyncManual | null {
  // Bağ hiç yoksa (çok eski kayıt) düzeltilecek satır da yok
  if (sale.type !== 'sell' || !sale.targetAccountId || !sale.linkedTransactionId) return null
  const live = (id?: string) => (id ? ctx.ledger.find(t => t.id === id && !t.deleted_at) : undefined)
  const saleRow = live(sale.linkedTransactionId)
  if (!saleRow) return { sale, reason: 'bağlı satış satırı silinmiş' }
  const pnlRow = live(sale.pnlLinkedTransactionId)
  const taxRow = live(sale.taxLinkedTransactionId)
  const manual = manualReason([saleRow, pnlRow, taxRow])
  if (manual) return { sale, reason: manual }

  // Hesabın kuru: satırın kendi damgasından (yazıldığı günün kuru), yoksa canlı
  const currency = saleRow.currency
  const implied = currency !== 'TRY' && saleRow.amountTry && saleRow.amount ? saleRow.amountTry / saleRow.amount : null
  const rate = currency === 'TRY' ? 1 : implied ?? ctx.rateOf(currency)
  if (!rate || !(rate > 0)) return { sale, reason: `${currency} kuru bilinmiyor` }

  const proceedsTry = sale.quantity * sale.pricePerUnit
  const costTry = sale.quantity * avgCostAt(ctx.investTxs as InvestmentTransaction[], sale.asset, sale, sale.id)

  // Stopaj oranı: satır varsa onun oranı korunur (ayar sonradan değişmiş olabilir)
  let taxRate = ctx.configTaxRate(sale)
  if (taxRow) {
    const oldGainTry = pnlRow ? (pnlRow.amountTry ?? pnlRow.amount * rate) * (pnlRow.type === 'income' ? 1 : -1) : 0
    const oldTaxTry = taxRow.amountTry ?? taxRow.amount * rate
    if (oldGainTry > 0) taxRate = Math.round((oldTaxTry / oldGainTry) * 100 * 100) / 100
  }
  const plan = planSellLedger(proceedsTry, costTry, taxRate, rate)

  const saleDiff = Math.abs(toMinor(saleRow.amount) - toMinor(plan.sale))
  const pnlDiff = Math.abs(signedMinor(pnlRow) - toMinor(plan.pnl))
  if (saleDiff <= 1 && pnlDiff <= 1) return null

  const changes: LedgerChange[] = []
  const linkPatch: SellResync['linkPatch'] = {}
  const amountTry = (major: number, tl: number) => (currency === 'TRY' ? major : tl)

  changes.push({
    kind: 'patch', before: saleRow,
    patch: {
      amount: plan.sale, amountTry: amountTry(plan.sale, plan.saleTry),
      description: ctx.text.sale(sale, plan.hasCost ? toMajor(toMinor(proceedsTry)) : undefined),
      updatedAt: ctx.now,
    },
  })

  const template = (type: Transaction['type'], amount: number, tl: number, description: string, categoryId?: string): Transaction => ({
    id: ctx.newId(), type, amount, currency, amountTry: amountTry(amount, tl),
    date: saleRow.date, accountId: saleRow.accountId, icon: ctx.icon(sale), description,
    ...(categoryId ? { categoryId } : {}),
    ...(saleRow.workspaceId ? { workspaceId: saleRow.workspaceId } : {}),
    isInstallment: false, createdAt: ctx.now, updatedAt: ctx.now,
  } as Transaction)

  const needPnl = plan.hasCost && Math.abs(toMinor(plan.pnl)) >= 1
  const pnlType: Transaction['type'] = plan.pnl > 0 ? 'income' : 'expense'
  const pnlText = plan.pnl > 0 ? ctx.text.profit(sale) : ctx.text.loss(sale)
  if (needPnl && pnlRow) {
    changes.push({ kind: 'patch', before: pnlRow, patch: {
      type: pnlType, amount: Math.abs(plan.pnl), amountTry: amountTry(Math.abs(plan.pnl), Math.abs(plan.pnlTry)),
      description: pnlText, updatedAt: ctx.now,
    } })
  } else if (needPnl) {
    const row = template(pnlType, Math.abs(plan.pnl), Math.abs(plan.pnlTry), pnlText)
    changes.push({ kind: 'create', row })
    linkPatch.pnlLinkedTransactionId = row.id
  } else if (pnlRow) {
    changes.push({ kind: 'delete', row: pnlRow })
    linkPatch.pnlLinkedTransactionId = undefined
  }

  const needTax = toMinor(plan.tax) >= 1
  if (needTax && taxRow) {
    if (toMinor(taxRow.amount) !== toMinor(plan.tax)) {
      changes.push({ kind: 'patch', before: taxRow, patch: { amount: plan.tax, amountTry: amountTry(plan.tax, plan.taxTry), updatedAt: ctx.now } })
    }
  } else if (needTax) {
    const row = template('expense', plan.tax, plan.taxTry, ctx.text.tax(sale), ctx.taxCategoryId)
    changes.push({ kind: 'create', row })
    linkPatch.taxLinkedTransactionId = row.id
  } else if (taxRow) {
    changes.push({ kind: 'delete', row: taxRow })
    linkPatch.taxLinkedTransactionId = undefined
  }

  return { sale, changes, linkPatch, pnlFrom: toMajor(signedMinor(pnlRow)), pnlTo: plan.pnl, currency }
}

export const isManual = (r: SellResync | SellResyncManual): r is SellResyncManual => 'reason' in r
