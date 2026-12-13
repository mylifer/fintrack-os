'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, softDelete, localBatch, type BatchOp } from '@/lib/sync/engine'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import { loadEntities } from './entity-helpers'
import { fromBaseTry, rateFor, setBaseRates, setCachedBaseRates, missingRateMessage } from '@/lib/utils/fx'
import { readLastPrices, writeLastPrices } from '@/lib/last-prices'
import { toMinor, toMajor, roundMoney } from '@/lib/utils/money'
import { sellCleanupTxIds } from '@/lib/utils/investment-links'
import { useTransactionStore, txSortComparator } from './transactions.store'
import { useAccountStore } from './accounts.store'
import { useCategoryStore } from './categories.store'
import { getFundTaxConfig } from './settings.store'
import { fundTaxRate } from '@/lib/utils/fund-tax'
import { isTefasAsset, tefasCode, tefasCodesIn } from '@/lib/tefas'
import { avgCostAt } from '@/lib/utils/investment-returns'
import { findNewOversell } from '@/lib/utils/sell-limit'
import { planSellLedger, planSellResync, isManual, type SellResync, type SellResyncManual, type SellResyncContext } from '@/lib/utils/sell-ledger'
import { useUndoStore } from './undo.store'
import { formatDate } from '@/lib/utils/date'
import { applyTurkishGold, fetchTurkishGoldQuote, pickTurkishGold, type ServerGoldSource } from '@/lib/turkish-gold'
import { readSharedPrices, writeSharedPrices } from '@/lib/price-snapshot'
import { readCloudFundPrices, writeCloudFundPrices } from '@/lib/fund-price-cloud'
import { priceKeyOf, tradePriceFallback, tradeFallbackNote } from '@/lib/fund-price-fallback'
import { isMarketAsset, marketKind, marketSymbol, marketAssetsIn, MARKET_KIND_META } from '@/lib/market'
import type {
  InvestmentTransaction, InvestmentHolding,
  InvestmentAsset, StaticInvestmentAsset, PriceData, Transaction,
  TefasFundPrice, CurrencyCode,
} from '@/types'

/* ── Asset helpers ───────────────────────────────────────────────── */

// Gram altın karşılıkları — canlı Türkiye kotasyonu yoksa fallback ve grafikte
// gram-eşdeğeri hesabı için. Ziynetler 22 ayar: brüt gramaj × 0.916 milyem
// (çeyrek 1.754 g, yarım 3.508 g, tam 7.016 g)
export const GOLD_GRAMS: Partial<Record<InvestmentAsset, number>> = {
  GOLD_GRAM:    1,
  GOLD_QUARTER: 1.6067,
  GOLD_HALF:    3.2133,
  GOLD_FULL:    6.4267,
  GOLD_OZ:      31.1035,
  GOLD_BRACELET: 0.916,
}

const ASSET_LABELS: Record<StaticInvestmentAsset, string> = {
  GOLD_GRAM:    'Gr Altın',
  GOLD_QUARTER: 'Çeyrek Altın',
  GOLD_HALF:    'Yarım Altın',
  GOLD_FULL:    'Tam Altın',
  GOLD_OZ:      'Ons Altın',
  GOLD_BRACELET: 'Gr Bilezik',
  USD:          'USD',
  EUR:          'EUR',
  GBP:          'GBP',
}

// TEFAS fonları / hisse / kripto dinamik olduğundan etiket/ikon sabit map yerine
// fonksiyonla çözülür (hisse ve kripto: sembolün kendisi — 'THYAO', 'BTC')
export function assetLabel(asset: InvestmentAsset): string {
  if (isTefasAsset(asset)) return tefasCode(asset)
  if (isMarketAsset(asset)) return marketSymbol(asset)
  return ASSET_LABELS[asset]
}

export function getAssetPrice(
  asset: InvestmentAsset,
  prices: PriceData | null,
  fundPrices?: Record<string, TefasFundPrice>,
): number {
  if (isTefasAsset(asset)) return fundPrices?.[tefasCode(asset)]?.price ?? 0
  // Hisse/kripto fiyatı fundPrices'ta TAM varlık anahtarıyla durur (bkz. lib/market.ts)
  if (isMarketAsset(asset)) return fundPrices?.[asset]?.price ?? 0
  if (!prices) return 0
  // Ziynet altınları (çeyrek/yarım/tam/bilezik) 22 ayar — fiyatları gram altından
  // ayrışır; önce Türkiye kuyum piyasası kotasyonu, yoksa gram karşılığı çarpan
  if (asset === 'GOLD_QUARTER'  && prices.goldQuarterTry) return prices.goldQuarterTry
  if (asset === 'GOLD_HALF'     && prices.goldHalfTry)    return prices.goldHalfTry
  if (asset === 'GOLD_FULL'     && prices.goldFullTry)    return prices.goldFullTry
  if (asset === 'GOLD_BRACELET' && prices.bilezikGramTry) return prices.bilezikGramTry
  if (asset in GOLD_GRAMS) return prices.goldGramTry * GOLD_GRAMS[asset]!
  if (asset === 'USD') return prices.usdTry
  if (asset === 'EUR') return prices.eurTry
  if (asset === 'GBP') return prices.gbpTry
  return 0
}

function fmtQty(qty: number) {
  return qty % 1 === 0
    ? qty.toLocaleString('tr-TR')
    : qty.toLocaleString('tr-TR', { maximumFractionDigits: 4 })
}

function buyDescription(asset: InvestmentAsset, qty: number): string {
  return `${fmtQty(qty)} ${assetLabel(asset)} Alımı`
}

// Kalıcı açıklamaya yazılır — formatCurrency KULLANILMAZ (tutar gizleme
// modunda maskeli metin döndürür, defterde kalıcı olarak "₺•••" kalırdı)
const TRY_FMT = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' })

/** Satış anapara satırının açıklaması. Maliyet bazı varsa satırın tutarı
 *  MALİYETTİR (gerçek satış bedeli değil — fark ayrı Kâr/Zarar satırında);
 *  okunurluk için gerçek satış bedeli parantez içinde eklenir. Parantezli
 *  biçim isInvestmentPrincipalTx'te tanınır (… Satışı (…)). */
function sellDescription(asset: InvestmentAsset, qty: number, proceeds?: number): string {
  const base = `${fmtQty(qty)} ${assetLabel(asset)} Satışı`
  return proceeds === undefined ? base : `${base} (maliyet; satış bedeli ${TRY_FMT.format(proceeds)})`
}

/* ── Linked-transaction helpers (module-level, use store.getState()) ── */

/* Bağlı defter satırları HESABIN para biriminde yazılır. Yatırım tutarları
   TL'dir (birim fiyatlar TL), ama hesap seçicide USD/EUR/GBP hesaplar da var.
   Bakiye hesabı (computeTransactionEffect) satırın `amount`ını hesabın kendi
   birimi sayar — TL tutar olduğu gibi yazılınca 10.000 ₺'lik altın alımı USD
   hesabından 10.000 $ düşüyordu. */
function accountCurrency(accountId: string): CurrencyCode {
  return useAccountStore.getState().accounts.find(a => a.id === accountId)?.currency ?? 'TRY'
}

/** Yabancı para hesabı için kur yoksa çeviri yapılamaz — HİÇBİR şey yazılmadan
 *  önce çağrılır ki düzenleme yarıda kalıp eski bağlı satırları silmesin. */
function assertLedgerRate(accountId: string | undefined): void {
  if (!accountId) return
  const currency = accountCurrency(accountId)
  if (rateFor(currency) === null) {
    throw new Error(missingRateMessage(currency))
  }
}

/** TL tutarın hesabın para birimindeki karşılığı. */
function ledgerMoney(accountId: string, amountTry: number): Pick<Transaction, 'amount' | 'currency'> {
  const currency = accountCurrency(accountId)
  // Defter tutarı kuruşa yuvarlanır (denetim #11): adet × birim fiyat 1524.155677489 gibi çıkabiliyor
  return { currency, amount: roundMoney(currency === 'TRY' ? amountTry : fromBaseTry(amountTry, currency)) }
}

const ASSET_ICONS: Record<StaticInvestmentAsset, string> = {
  GOLD_GRAM:    'Au',
  GOLD_QUARTER: 'Au',
  GOLD_HALF:    'Au',
  GOLD_FULL:    'Au',
  GOLD_OZ:      'Au',
  GOLD_BRACELET: 'Au',
  USD:          '$',
  EUR:          '€',
  GBP:          '£',
}

// Bağlı defter satırının icon'u yatırım satırı işaretidir (isInvestmentPrincipalTx
// icon'a bakar) — her varlık için BOŞ OLMAYAN bir değer dönmeli.
export function assetIcon(asset: InvestmentAsset): string {
  if (isTefasAsset(asset)) return 'F'
  if (isMarketAsset(asset)) return MARKET_KIND_META[marketKind(asset)].icon
  return ASSET_ICONS[asset]
}

async function createLinkedTx(
  sourceAccountId: string,
  asset: InvestmentAsset,
  quantity: number,
  total: number,
  date: string,
  createdAt?: string,
): Promise<string> {
  const now    = createdAt ?? new Date().toISOString()
  const linked: Transaction = {
    id:            crypto.randomUUID(),
    type:          'expense',
    ...ledgerMoney(sourceAccountId, total),
    date,
    accountId:     sourceAccountId,
    icon:          assetIcon(asset),
    description:   buyDescription(asset, quantity),
    isInstallment: false,
    createdAt:     now,
    updatedAt:     now,
  }
  await useTransactionStore.getState().add(linked)
  return linked.id
}

async function cleanLinkedTxs(investTx: InvestmentTransaction): Promise<void> {
  if (!investTx.sourceAccountId) return

  const txStore = useTransactionStore.getState()

  // Linked ledger txs are an implementation detail of the investment record —
  // suppress their individual undo toasts (the invest tx restore is out of scope).
  if (investTx.linkedTransactionId) {
    await txStore.remove(investTx.linkedTransactionId, { undoable: false })
    return
  }

  const label = assetLabel(investTx.asset)
  const toDelete = txStore.transactions.filter(t =>
    t.type === 'expense' &&
    t.accountId === investTx.sourceAccountId &&
    t.date === investTx.date &&
    t.description.includes(label) &&
    t.description.includes('Alım'),
  )
  for (const t of toDelete) await txStore.remove(t.id, { undoable: false })
}

// Stopaj gider satırının kategorisi — sistem "Vergi" gider kategorisi.
// Bulunamazsa (kategoriler henüz yüklenmediyse ya da kullanıcı arşivlediyse)
// satır kategorisiz yazılır; kesintinin kaydedilmesi kategoriye bağlı DEĞİL.
function taxCategoryId(): string | undefined {
  return useCategoryStore.getState().categories
    .find(c => c.isSystem && c.scope === 'expense' && c.name === 'Vergi' && !c.isArchived)?.id
}

/** Satır kuru: TL hesapta 1, dövizde canlı/son bilinen (assertLedgerRate önceden denetler). */
function ledgerRate(accountId: string): number {
  const currency = accountCurrency(accountId)
  return currency === 'TRY' ? 1 : (rateFor(currency) ?? 1)
}

async function createSellLinkedTxs(
  targetAccountId: string,
  asset: InvestmentAsset,
  quantity: number,
  total: number,
  costBasis: number,
  date: string,
  createdAt?: string,
): Promise<{ saleId: string; pnlId?: string; taxId?: string }> {
  const now        = createdAt ?? new Date().toISOString()
  const txStore    = useTransactionStore.getState()
  const label = assetLabel(asset)
  const currency = accountCurrency(targetAccountId)

  // Bedel ve maliyet hesabın biriminde kuruşa çevrilir, kâr/zarar FARKTIR:
  // anapara + kâr satırı her zaman satış bedelini tutar (denetim #11).
  // Stopaj yalnız TEFAS fonunda, yalnız KÂRLI satışta ve ayar açıkken.
  const plan = planSellLedger(total, costBasis, fundTaxRate(asset, getFundTaxConfig()), ledgerRate(targetAccountId))

  const saleLinked: Transaction = {
    id:            crypto.randomUUID(),
    type:          'income',
    currency,
    amount:        plan.sale,
    date,
    accountId:     targetAccountId,
    icon:          assetIcon(asset),
    description:   sellDescription(asset, quantity, plan.hasCost ? roundMoney(total) : undefined),
    isInstallment: false,
    createdAt:     now,
    updatedAt:     now,
  }
  await txStore.add(saleLinked)

  let pnlId: string | undefined
  if (plan.hasCost && Math.abs(plan.pnl) >= 0.01) {
    const isPnlIncome = plan.pnl > 0
    const pnlLinked: Transaction = {
      id:            crypto.randomUUID(),
      type:          isPnlIncome ? 'income' : 'expense',
      currency,
      amount:        Math.abs(plan.pnl),
      date,
      accountId:     targetAccountId,
      icon:          assetIcon(asset),
      description:   isPnlIncome
        ? `${label} Satış Kârı`
        : `${label} Satış Zararı`,
      isInstallment: false,
      createdAt:     now,
      updatedAt:     now,
    }
    await txStore.add(pnlLinked)
    pnlId = pnlLinked.id
  }

  // Kesinti gerçek bir nakit çıkışıdır: satışın yattığı hesaptan gider yazılır.
  // Oran 0 ya da ayar kapalıysa satır üretilmez; kuruş altı tutara satır açılmaz.
  let taxId: string | undefined
  if (plan.tax >= 0.01) {
    const taxLinked: Transaction = {
      id:            crypto.randomUUID(),
      type:          'expense',
      currency,
      amount:        plan.tax,
      date,
      accountId:     targetAccountId,
      categoryId:    taxCategoryId(),
      icon:          assetIcon(asset),
      description:   `${label} Satış Stopajı`,
      isInstallment: false,
      createdAt:     now,
      updatedAt:     now,
    }
    await txStore.add(taxLinked)
    taxId = taxLinked.id
  }

  return { saleId: saleLinked.id, pnlId, taxId }
}

/* ── Sonraki satışların defter satırlarını yeniden hesapla (denetim #2) ─────
   Satıştan ÖNCEKİ bir alım eklenince, düzenlenince ya da silinince satışın
   ortalama maliyeti değişir; "Satış Kârı/Zararı" ve anapara satırları eskiden
   eski maliyetle kalıyordu (Getiri paneli 500 ₺, defter 1.000 ₺). Planlama
   lib/utils/sell-ledger.ts'te; burada yazılır. Aynı yol Ayarlar → Veri
   Yönetimi'ndeki onarımda geri alınabilir biçimde kullanılır. */

function resyncContext(investTxs: InvestmentTransaction[]): SellResyncContext {
  return {
    investTxs,
    ledger: useTransactionStore.getState().transactions,
    rateOf: rateFor,
    configTaxRate: sale => fundTaxRate(sale.asset, getFundTaxConfig()),
    text: {
      sale:   (sale, proceeds) => sellDescription(sale.asset, sale.quantity, proceeds),
      profit: sale => `${assetLabel(sale.asset)} Satış Kârı`,
      loss:   sale => `${assetLabel(sale.asset)} Satış Zararı`,
      tax:    sale => `${assetLabel(sale.asset)} Satış Stopajı`,
    },
    icon: sale => assetIcon(sale.asset),
    taxCategoryId: taxCategoryId(),
    newId: () => crypto.randomUUID(),
    now: new Date().toISOString(),
  }
}

export interface SellLedgerScan {
  fixes: SellResync[]
  manual: SellResyncManual[]
}

/** Aktif çalışma alanındaki satışların defter satırlarını denetler; hiçbir şey yazmaz. */
export function scanSellLedger(
  investTxs: InvestmentTransaction[],
  include: (sale: InvestmentTransaction) => boolean = () => true,
): SellLedgerScan {
  const ctx = resyncContext(investTxs)
  const fixes: SellResync[] = []
  const manual: SellResyncManual[] = []
  for (const sale of investTxs) {
    if (sale.type !== 'sell' || !include(sale)) continue
    const r = planSellResync(sale, ctx)
    if (!r) continue
    if (isManual(r)) manual.push(r)
    else fixes.push(r)
  }
  return { fixes, manual }
}

const pickBack = (row: object, keys: string[]): Record<string, unknown> =>
  Object.fromEntries(keys.map(k => [k, (row as Record<string, unknown>)[k] ?? null]))

/** Değişiklikleri tek atomik toplu yazmayla uygular, bellekteki listeleri
 *  günceller; `undoLabel` verilirse "Geri al" bildirimi kurar. */
export async function applySellLedgerFixes(fixes: SellResync[], undoLabel?: string): Promise<number> {
  if (!fixes.length) return 0
  const now = new Date().toISOString()
  const ops: BatchOp[] = []
  const undoOps: BatchOp[] = []
  for (const f of fixes) {
    for (const c of f.changes) {
      if (c.kind === 'patch') {
        ops.push({ kind: 'patch', table: 'transactions', id: c.before.id, patch: c.patch as Record<string, unknown> })
        undoOps.push({ kind: 'patch', table: 'transactions', id: c.before.id, patch: pickBack(c.before, Object.keys(c.patch)) })
      } else if (c.kind === 'create') {
        ops.push({ kind: 'upsert', table: 'transactions', entity: c.row })
        undoOps.push({ kind: 'patch', table: 'transactions', id: c.row.id, patch: { deleted_at: now } })
      } else {
        ops.push({ kind: 'patch', table: 'transactions', id: c.row.id, patch: { deleted_at: now } })
        undoOps.push({ kind: 'patch', table: 'transactions', id: c.row.id, patch: { deleted_at: null } })
      }
    }
    const linkKeys = Object.keys(f.linkPatch)
    if (linkKeys.length) {
      ops.push({ kind: 'patch', table: 'investment_transactions', id: f.sale.id, patch: f.linkPatch as Record<string, unknown> })
      undoOps.push({ kind: 'patch', table: 'investment_transactions', id: f.sale.id, patch: pickBack(f.sale, linkKeys) })
    }
  }
  await localBatch(ops)
  applyFixesInMemory(fixes, 'forward')
  if (undoLabel) {
    useUndoStore.getState().pushUndo(undoLabel, async () => {
      await localBatch(undoOps, { source: 'undo' })
      applyFixesInMemory(fixes, 'back')
    })
  }
  return fixes.length
}

function applyFixesInMemory(fixes: SellResync[], dir: 'forward' | 'back'): void {
  const txStore = useTransactionStore.getState()
  const patches = new Map<string, Partial<Transaction>>()
  const drop = new Set<string>()
  const add: Transaction[] = []
  for (const f of fixes) {
    for (const c of f.changes) {
      if (c.kind === 'patch') {
        patches.set(c.before.id, dir === 'forward'
          ? c.patch
          : Object.fromEntries(Object.keys(c.patch).map(k => [k, (c.before as unknown as Record<string, unknown>)[k]])))
      } else if (c.kind === 'create') {
        if (dir === 'forward') add.push(c.row); else drop.add(c.row.id)
      } else {
        if (dir === 'forward') drop.add(c.row.id); else add.push(c.row)
      }
    }
  }
  const next = [
    ...txStore.transactions.filter(t => !drop.has(t.id)).map(t => (patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t)),
    ...add,
  ].sort(txSortComparator)
  useTransactionStore.setState({ transactions: next })
  useAccountStore.getState().recomputeBalances(next)

  const links = new Map(fixes.map(f => [f.sale.id, dir === 'forward'
    ? f.linkPatch
    : Object.fromEntries(Object.keys(f.linkPatch).map(k => [k, (f.sale as unknown as Record<string, unknown>)[k]]))]))
  useInvestmentStore.setState(s => ({
    transactions: s.transactions.map(t => (links.has(t.id) ? { ...t, ...links.get(t.id) } : t)),
  }))
}

/** Değişen noktadan SONRAKİ aynı varlık satışlarını yeniden hesaplar (geri al
 *  yok: tetikleyen düzenlemenin parçası). Hata asıl kaydı geri almaz, günlüğe düşer. */
async function resyncLaterSales(
  assets: InvestmentAsset[],
  from: { date: string; createdAt: string },
  skipId?: string,
): Promise<void> {
  try {
    const wanted = new Set(assets)
    const { fixes } = scanSellLedger(useInvestmentStore.getState().transactions, sale =>
      wanted.has(sale.asset) && sale.id !== skipId &&
      (sale.date > from.date || (sale.date === from.date && sale.createdAt > from.createdAt)))
    await applySellLedgerFixes(fixes)
  } catch (err) {
    console.error('[investment:resync-sales]', err)
  }
}

const earlier = (a: { date: string; createdAt: string }, b: { date: string; createdAt: string }) =>
  (a.date < b.date || (a.date === b.date && a.createdAt <= b.createdAt) ? a : b)

async function cleanSellLinkedTxs(investTx: InvestmentTransaction): Promise<void> {
  const txStore = useTransactionStore.getState()
  const ids = sellCleanupTxIds(investTx, assetLabel(investTx.asset), txStore.transactions)
  for (const id of ids) await txStore.remove(id, { undoable: false })
}

/** Değişiklik (ekleme/düzenleme/silme) bir satışı o gün elde olandan fazla
 *  hâle getiriyorsa HİÇBİR şey yazılmadan durur (denetim #3). Geriye tarihli
 *  satış, alımı azaltma ya da silme sonraki satışları eksiye düşüremez. */
function assertNoNewOversell(
  before: InvestmentTransaction[],
  after: InvestmentTransaction[],
  assets: InvestmentAsset[],
  changedId: string,
): void {
  const p = findNewOversell(before, after, assets)
  if (!p) return
  const label = assetLabel(p.sale.asset)
  const day = formatDate(p.sale.date.slice(0, 10), 'd MMMM yyyy')
  if (p.sale.id === changedId) {
    throw new Error(`${day} tarihinde elde ${fmtQty(p.held)} ${label} vardı; daha fazlasını satamazsın.`)
  }
  throw new Error(`Bu değişiklikle ${day} tarihli ${fmtQty(p.sale.quantity)} ${label} satışı, o gün elde olandan (${fmtQty(p.held)}) fazla olur. Önce o satışı düzelt ya da sil.`)
}

/* ── Portfolio calculation ───────────────────────────────────────── */

export function computeHoldings(
  transactions: InvestmentTransaction[],
  prices: PriceData | null,
  fundPrices?: Record<string, TefasFundPrice>,
): InvestmentHolding[] {
  // createdAt tiebreak: aynı gün al+sat sırası belirsiz kalırsa Math.max(0,…)
  // kırpması qty'yi şişirebilir (satış önce işlenirse). Grafik zaman çizelgesi
  // (investments/page.tsx) ile aynı sıralama — özet ve grafik hizalı kalsın.
  const sorted = [...transactions].sort((a, b) =>
    a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))

  const map = new Map<InvestmentAsset, { qty: number; totalCost: number }>()
  for (const tx of sorted) {
    if (!map.has(tx.asset)) map.set(tx.asset, { qty: 0, totalCost: 0 })
    const pos = map.get(tx.asset)!
    if (tx.type === 'buy') {
      pos.totalCost += tx.quantity * tx.pricePerUnit
      pos.qty       += tx.quantity
    } else {
      const avgCost  = pos.qty > 0 ? pos.totalCost / pos.qty : 0
      pos.qty        = Math.max(0, pos.qty - tx.quantity)
      pos.totalCost  = pos.qty * avgCost
    }
  }

  const holdings: InvestmentHolding[] = []
  for (const [asset, pos] of map) {
    if (pos.qty < 0.000001) continue
    const avgCostPerUnit = pos.qty > 0 ? pos.totalCost / pos.qty : 0
    const currentPrice   = getAssetPrice(asset, prices, fundPrices)
    const currentValue   = pos.qty * currentPrice
    const pnl            = currentValue - pos.totalCost
    const pnlPercent     = pos.totalCost > 0 ? (pnl / pos.totalCost) * 100 : 0
    holdings.push({
      asset, quantity: pos.qty,
      avgCostPerUnit, totalCost: pos.totalCost,
      currentPrice, currentValue, pnl, pnlPercent,
    })
  }
  return holdings
}

export interface PortfolioValuation {
  /** Fiyatı bilinen varlıkların toplam değeri (kuruş üzerinden). */
  value: number
  /** Elde olup fiyatı HİÇ bilinmeyen varlıklar (ne canlı ne cihazda saklı). */
  unpriced: InvestmentAsset[]
}

/** Net varlığa girecek portföy değeri. Fiyatı bilinmeyen varlık 0 TL SAYILMAZ:
 *  toplamdan çıkar ve `unpriced`'da listelenir. "Geçen aya göre" kıyası aynı
 *  varlıkları geçmiş tarafta da dışarıda bırakmalı — yoksa geçen ay geçmiş
 *  seriden dolu, bugün 0 gelen fon sahte bir düşüş yazar (denetim #1). */
export function valuePortfolio(holdings: readonly InvestmentHolding[]): PortfolioValuation {
  let minor = 0
  const unpriced: InvestmentAsset[] = []
  for (const h of holdings) {
    if (h.currentPrice > 0) minor += toMinor(h.currentValue)
    else unpriced.push(h.asset)
  }
  return { value: toMajor(minor), unpriced }
}

/* ── TEFAS fon fiyatı isteği (modül seviyesi kuyruk) ─────────────────
   Eşzamanlı çağrılar SESSİZCE DÜŞÜRÜLMEMELİ: eskiden `fundPricesLoading`
   açıkken gelen çağrı atılıyordu ve çalışma alanı değişiminin hemen
   ardından gelen istek (yeni alanın fon kodlarıyla) uçuştaki eski isteğe
   takılıp kayboluyor, yeni alanın fonları bir sonraki 60 sn'lik polling'e
   kadar fiyatsız kalıyordu. Aynı kod kümesi uçuştaysa ona bağlanılır,
   FARKLI bir küme istendiyse isteğin arkasına zincirlenir. */
/** Fiyatı hiç bilinmeyen (ya da yalnız işlem fiyatından tahmin edilen) fon ve
 *  hisseleri önce buluttaki son fiyatla, o da yoksa son işlem fiyatıyla doldurur.
 *  Kaynak (TEFAS vb.) kapalıyken yeni bir cihazda her şey 0 görünmesin. */
async function fillPriceGaps(
  get: () => InvestmentState,
  set: (p: Partial<InvestmentState>) => void,
): Promise<void> {
  const s0 = get()
  const gaps = computeHoldings(s0.transactions, s0.prices, s0.fundPrices)
    .map(h => ({ asset: h.asset, key: priceKeyOf(h.asset) }))
    .filter((g): g is { asset: InvestmentAsset; key: string } =>
      !!g.key && (!s0.fundPrices[g.key] || s0.fundPrices[g.key].source === 'trade'))
  if (!gaps.length) {
    // Tahmin notu kaldıysa (ör. hisse fiyatı sonradan geldi) temizle
    if (s0.fundPricesError?.includes('son işlem fiyat')) set({ fundPricesError: null })
    return
  }

  const cloud = await readCloudFundPrices(gaps.map(g => g.key))
  const merged = { ...get().fundPrices }
  const stillMissing: InvestmentAsset[] = []
  for (const g of gaps) {
    const cur = merged[g.key]
    if (cur && cur.source !== 'trade') continue // bu arada gerçek fiyat geldi
    if (cloud[g.key]) merged[g.key] = cloud[g.key]
    else if (!cur) stillMissing.push(g.asset)
  }
  Object.assign(merged, tradePriceFallback(get().transactions, stillMissing))

  writeLastPrices({ fundPrices: merged })
  const heldKeys = new Set(gaps.map(g => g.key))
  const note = tradeFallbackNote(Object.entries(merged).filter(([k]) => heldKeys.has(k)).map(([, v]) => v))
  set({ fundPrices: merged, ...(note ? { fundPricesError: note } : {}) })
}

let fundFetchTail: Promise<void> | null = null
let fundFetchPending = 0
const fundFetchCodes = new Set<string>()

// Route'un MAX_CODES sınırı (30) — daha fazla fonu olan bir portföyde tek
// istek eskiden 400 alıp tüm fiyat akışını kesiyordu; artık parçalanır ve
// parçalardan biri düşse diğerleri yine güncellenir.
const FUND_CHUNK = 25

async function fetchFundChunk(codes: string[]): Promise<Record<string, TefasFundPrice | null>> {
  const res = await fetch(`/api/prices/tefas?codes=${codes.join(',')}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${res.status}`)
  const data: { funds?: Record<string, TefasFundPrice | null> } = await res.json()
  return data.funds ?? {}
}

/* ── Hisse / kripto fiyatı ────────────────────────────────────────────
   Yahoo kaynaklı TL kotasyonu fundPrices'a TAM varlık anahtarıyla yazılır
   (bkz. lib/market.ts). Route aynı varlığı dakikada en çok bir kez sorar;
   eşzamanlı çağrılar uçuştaki isteğe bağlanır. */
let marketFetch: Promise<void> | null = null
const MARKET_CHUNK = 25

async function fetchMarketChunk(assets: string[]): Promise<Record<string, TefasFundPrice | null>> {
  const res = await fetch(`/api/prices/market?assets=${assets.join(',')}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${res.status}`)
  const data: { quotes?: Record<string, TefasFundPrice | null> } = await res.json()
  return data.quotes ?? {}
}

/* ── Store ───────────────────────────────────────────────────────── */

interface InvestmentState {
  transactions:      InvestmentTransaction[]
  prices:            PriceData | null
  pricesLoading:     boolean
  pricesError:       string | null
  fundPrices:        Record<string, TefasFundPrice>
  fundPricesLoading: boolean
  fundPricesError:   string | null
  /** Hisse/kripto fiyat isteği uçuşta. */
  marketPricesLoading: boolean
  loading:           boolean
  /** İşlemler ilk kez yüklendi ve fiyat istekleri başlatıldı (bkz. useChartsReady). */
  ready:             boolean
  /** İlk piyasa fiyatı isteği sonuçlandı (başarılı ya da hatalı). */
  pricesSettled:     boolean
  /** Altın fiyatı eski (önbellekteki) Kapalıçarşı kotasyonundansa alındığı an (ms); taze ise null */
  goldStaleAt:       number | null

  load:                    () => Promise<void>
  addTransaction:          (tx: InvestmentTransaction) => Promise<void>
  updateTransaction:       (id: string, patch: Partial<InvestmentTransaction>) => Promise<void>
  removeTransaction:       (id: string) => Promise<void>
  fetchPrices:             () => Promise<void>
  fetchFundPrices:         (extraCodes?: string[]) => Promise<void>
  fetchMarketPrices:       () => Promise<void>
  getHoldings:             () => InvestmentHolding[]
  getPortfolioValue:       () => number
  /** Cihazda saklı son fiyatları yalnız BOŞ alanlara yükler (canlı gelene kadar). */
  hydrateLastPrices:       () => void
}

export const useInvestmentStore = create<InvestmentState>()((set, get) => ({
  transactions:      [],
  prices:            null,
  pricesLoading:     false,
  pricesError:       null,
  fundPrices:        {},
  fundPricesLoading: false,
  fundPricesError:   null,
  marketPricesLoading: false,
  loading:           false,
  ready:             false,
  pricesSettled:     false,
  goldStaleAt:       null,

  load: async () => {
    get().hydrateLastPrices()
    set({ loading: true })
    // NOTE: the two branches order differently on ties (cloud path: JS sort by
    // date desc; Dexie fallback: orderBy('date').reverse()), so the fallback
    // stays self-contained and `post` only re-sorts the reconciled cloud rows.
    const txs = await loadEntities<InvestmentTransaction>(
      'investment_transactions', 'investment',
      async () => (await db.investmentTransactions.orderBy('date').reverse().toArray()).filter(isLive).filter(rowInActiveWorkspace),
      rows => rows.sort((a, b) => b.date.localeCompare(a.date)),
    )
    set({ transactions: txs, loading: false })
    // Fon kodları işlemlerden türediği için fiyatları ancak yükleme sonrası çekebiliriz
    void get().fetchFundPrices()
    void get().fetchMarketPrices()
    // İstekler yükleniyor bayraklarını eşzamanlı kurar; ready ondan SONRA açılır
    // ki grafikler "fiyatlar hazır" sanıp eksik veriyle çizmesin.
    set({ ready: true })
  },

  addTransaction: async (tx) => {
    let linkedTransactionId: string | undefined
    let pnlLinkedTransactionId: string | undefined
    let taxLinkedTransactionId: string | undefined
    const total = tx.quantity * tx.pricePerUnit
    assertLedgerRate(tx.type === 'buy' ? tx.sourceAccountId : tx.targetAccountId)
    assertNoNewOversell(get().transactions, [...get().transactions, tx], [tx.asset], tx.id)

    if (tx.type === 'buy' && tx.sourceAccountId) {
      linkedTransactionId = await createLinkedTx(
        tx.sourceAccountId, tx.asset, tx.quantity, total, tx.date, tx.createdAt,
      )
    } else if (tx.type === 'sell' && tx.targetAccountId) {
      // Maliyet bazı SATIŞ ANINDAKİ ortalama maliyet (denetim #7): geriye
      // tarihli satış, kendisinden sonraki alımların maliyetini görmemeli
      const costBasis = tx.quantity * avgCostAt(get().transactions, tx.asset, tx)
      const linked = await createSellLinkedTxs(
        tx.targetAccountId, tx.asset, tx.quantity, total, costBasis, tx.date, tx.createdAt,
      )
      linkedTransactionId    = linked.saleId
      pnlLinkedTransactionId = linked.pnlId
      taxLinkedTransactionId = linked.taxId
    }

    const finalTx = { ...tx, linkedTransactionId, pnlLinkedTransactionId, taxLinkedTransactionId }
    await localUpsert('investment_transactions', finalTx)
    set(s => ({ transactions: [finalTx, ...s.transactions] }))
    // Geriye tarihli alım/satış sonraki satışların maliyetini değiştirir
    await resyncLaterSales([tx.asset], tx, tx.id)

    // Yeni bir TEFAS fonu eklendiyse fiyatı hemen çek (portföy değeri güncellensin)
    if (isTefasAsset(tx.asset) && !get().fundPrices[tefasCode(tx.asset)]) {
      void get().fetchFundPrices()
    }
    if (isMarketAsset(tx.asset) && !get().fundPrices[tx.asset]) {
      void get().fetchMarketPrices()
    }
  },

  updateTransaction: async (id, patch) => {
    const oldTx = get().transactions.find(t => t.id === id)
    if (!oldTx) return
    // Eski bağlı satırlar silinmeden ÖNCE: yeni satırlar yazılamayacaksa hiç başlama
    const planned = { ...oldTx, ...patch }
    assertLedgerRate(planned.type === 'buy' ? planned.sourceAccountId : planned.targetAccountId)
    assertNoNewOversell(
      get().transactions, get().transactions.map(t => t.id === id ? planned : t), [oldTx.asset, planned.asset], id,
    )

    await cleanLinkedTxs(oldTx)
    await cleanSellLinkedTxs(oldTx)

    const newTx    = { ...oldTx, ...patch }
    const newTotal = newTx.quantity * newTx.pricePerUnit
    let linkedTransactionId: string | undefined
    let pnlLinkedTransactionId: string | undefined
    let taxLinkedTransactionId: string | undefined

    if (newTx.type === 'buy' && newTx.sourceAccountId) {
      linkedTransactionId = await createLinkedTx(
        newTx.sourceAccountId, newTx.asset, newTx.quantity, newTotal, newTx.date, newTx.createdAt,
      )
    } else if (newTx.type === 'sell' && newTx.targetAccountId) {
      const costBasis = newTx.quantity * avgCostAt(get().transactions, newTx.asset, newTx, id)
      const linked = await createSellLinkedTxs(
        newTx.targetAccountId, newTx.asset, newTx.quantity, newTotal, costBasis, newTx.date, newTx.createdAt,
      )
      linkedTransactionId    = linked.saleId
      pnlLinkedTransactionId = linked.pnlId
      taxLinkedTransactionId = linked.taxId
    }

    // undefined bacaklar localPatch'te null'a çevrilip alanı temizler (buy'a
    // dönüşen satışın eski P&L / stopaj bağı kalıntı bırakmasın)
    const finalPatch = { ...patch, linkedTransactionId, pnlLinkedTransactionId, taxLinkedTransactionId }
    await localPatch('investment_transactions', id, finalPatch as Record<string, unknown>)
    set(s => ({
      transactions: s.transactions.map(t => t.id === id ? { ...t, ...finalPatch } : t),
    }))
    // Eski ve yeni konumdan erken olanından sonraki satışlar (varlık da değişmiş olabilir)
    await resyncLaterSales([oldTx.asset, newTx.asset], earlier(oldTx, newTx), id)
  },

  removeTransaction: async (id) => {
    const tx = get().transactions.find(t => t.id === id)
    // Alım silinince sonraki satışlar elde olmayan miktarı satmış görünmesin
    if (tx) assertNoNewOversell(get().transactions, get().transactions.filter(t => t.id !== id), [tx.asset], id)

    if (tx?.type === 'buy' && tx.sourceAccountId) {
      await cleanLinkedTxs(tx)
    } else if (tx?.type === 'sell' && tx.targetAccountId) {
      await cleanSellLinkedTxs(tx)
    }

    // C3 — soft delete via durable outbox. Linked ledger txs are removed via
    // txStore.remove above, which is itself now a tombstone.
    await softDelete('investment_transactions', id)
    set(s => ({ transactions: s.transactions.filter(t => t.id !== id) }))
    if (tx) await resyncLaterSales([tx.asset], tx, id)
  },

  fetchPrices: async () => {
    // Açılışta canlı fiyat gelene kadar son bilinen fiyat/kur (bkz. lib/last-prices)
    get().hydrateLastPrices()
    if (get().pricesLoading) return
    set({ pricesLoading: true })
    try {
      // Ortak fiyat kaydı (0036): bu dakikada başka cihaz (iOS ya da başka
      // sekme) fiyatı çektiyse aynısı kullanılır — ekranlar kuruşu kuruşuna tutsun.
      let data = await readSharedPrices()
      let goldStaleAt: number | null = null
      if (!data) {
        // Kapalıçarşı kotasyonu tarayıcıdan paralel çekilir; sunucunun altın
        // alanlarının üstüne yazılır (sunucu truncgil'e aralıklı erişiyor ve
        // erişemediğinde spot türetiyor — bkz. lib/turkish-gold.ts).
        const [res, quote] = await Promise.all([
          fetch('/api/prices', { cache: 'no-store' }),
          fetchTurkishGoldQuote(),
        ])
        if (!res.ok) throw new Error(`${res.status}`)
        const server: PriceData = await res.json()
        if ('error' in server) throw new Error(String((server as Record<string, unknown>).error))
        // Eski önbellek yalnız sunucu spottan türettiyse uygulanır (denetim #6)
        const source = res.headers?.get?.('X-Gold-Source') as ServerGoldSource
        const pick = pickTurkishGold(quote, source === 'kapalicarsi' || source === 'spot' ? source : null)
        const merged = applyTurkishGold(server, pick.gold)
        goldStaleAt = pick.staleAt
        // Eski kotasyonlu fiyat ortak kayda yazılmaz (iOS'a da geçmesin); taze
        // fiyatta aynı dakikada öteki cihaz önce yazdıysa onun fiyatı döner
        data = goldStaleAt ? merged : await writeSharedPrices(merged)
      }
      // Kurlar store'dan ÖNCE yayınlanır: prices değişimi bakiyeleri yeniden
      // hesaplatır (DataProvider) ve o hesap canlı kuru görmeli
      setBaseRates(data) // publish live FX rates for base-currency normalization (S2/S3)
      set({ prices: data, pricesError: null, goldStaleAt })
      writeLastPrices({ prices: data })
    } catch (err) {
      set({ pricesError: err instanceof Error ? err.message : 'Bağlantı hatası' })
    } finally {
      set({ pricesLoading: false, pricesSettled: true })
    }
    // TEFAS fiyatlarını da tazele — route tarafındaki cache sayesinde 60 sn'lik
    // polling TEFAS'a en fazla ~10 dk'da bir yansır
    void get().fetchFundPrices()
    void get().fetchMarketPrices()
  },

  fetchFundPrices: async (extraCodes = []) => {
    const codes = [...new Set([
      ...tefasCodesIn(get().transactions.map(t => t.asset)),
      ...extraCodes.map(c => c.trim().toUpperCase()).filter(Boolean),
    ])].sort()
    if (!codes.length) return

    // Uçuşta/kuyrukta olan istek bu kodların tamamını kapsıyorsa ona bağlan
    if (fundFetchTail && codes.every(c => fundFetchCodes.has(c))) return fundFetchTail

    codes.forEach(c => fundFetchCodes.add(c))
    const prev = fundFetchTail
    fundFetchPending++
    set({ fundPricesLoading: true })

    const task = (async () => {
      if (prev) await prev
      const chunks: string[][] = []
      for (let i = 0; i < codes.length; i += FUND_CHUNK) chunks.push(codes.slice(i, i + FUND_CHUNK))

      const results = await Promise.allSettled(chunks.map(fetchFundChunk))
      const merged  = { ...get().fundPrices }
      const missing: string[] = []
      let failed = 0

      const fresh: Record<string, TefasFundPrice> = {}
      for (const r of results) {
        if (r.status !== 'fulfilled') { failed++; continue }
        for (const [code, fp] of Object.entries(r.value)) {
          if (fp) { merged[code] = fp; fresh[code] = fp }
          // Eldeki son fiyat korunur; hiç fiyatı olmayan kod raporlanır —
          // eskiden bu tamamen sessizdi ve "fiyat akmıyor" teşhis edilemiyordu.
          else if (!merged[code]) missing.push(code)
        }
      }

      writeLastPrices({ fundPrices: merged })
      set({
        fundPrices: merged,
        fundPricesError:
          failed === chunks.length ? 'Fon fiyatları alınamadı'
          : missing.length         ? `TEFAS verisi yok: ${[...new Set(missing)].sort().join(', ')}`
          : null,
      })
      void writeCloudFundPrices(fresh)
      await fillPriceGaps(get, set)
    })()

    // Hata istemciye sızmasın (fiyat akışı FX'ten bağımsız, best-effort)
    fundFetchTail = task.catch(() => { /* durum fundPricesError'da */ })
    void fundFetchTail.finally(() => {
      if (--fundFetchPending === 0) {
        fundFetchTail = null
        fundFetchCodes.clear()
        set({ fundPricesLoading: false })
      }
    })
    return fundFetchTail
  },
  fetchMarketPrices: async () => {
    if (marketFetch) return marketFetch
    const assets = marketAssetsIn(get().transactions.map(t => t.asset))
    if (!assets.length) return
    set({ marketPricesLoading: true })
    marketFetch = (async () => {
      const chunks: string[][] = []
      for (let i = 0; i < assets.length; i += MARKET_CHUNK) chunks.push(assets.slice(i, i + MARKET_CHUNK))
      const results = await Promise.allSettled(chunks.map(fetchMarketChunk))
      const merged  = { ...get().fundPrices }
      const missing: string[] = []
      const fresh: Record<string, TefasFundPrice> = {}
      for (const r of results) {
        if (r.status !== 'fulfilled') continue
        for (const [asset, q] of Object.entries(r.value)) {
          if (q) { merged[asset] = q; fresh[asset] = q }
          else if (!merged[asset]) missing.push(asset.split(':')[1] ?? asset)
        }
      }
      writeLastPrices({ fundPrices: merged })
      set({
        fundPrices: merged,
        // TEFAS hatasını ezme; yalnız hisse/kripto fiyatı hiç yoksa bildir
        ...(missing.length && !get().fundPricesError
          ? { fundPricesError: `Fiyat bulunamadı: ${missing.join(', ')}` }
          : {}),
      })
      void writeCloudFundPrices(fresh)
      await fillPriceGaps(get, set)
    })()
      .catch(() => { /* best-effort; eldeki son fiyat korunur */ })
      .finally(() => { marketFetch = null; set({ marketPricesLoading: false }) })
    return marketFetch
  },
  getHoldings:       () => computeHoldings(get().transactions, get().prices, get().fundPrices),
  getPortfolioValue: () =>
    valuePortfolio(computeHoldings(get().transactions, get().prices, get().fundPrices)).value,

  hydrateLastPrices: () => {
    const last = readLastPrices()
    if (!last) return
    const s = get()
    const patch: Partial<Pick<InvestmentState, 'prices' | 'fundPrices'>> = {}
    if (!s.prices && last.prices) {
      // Kurlar store'dan önce: prices değişimi bakiyeleri yeniden hesaplatır
      setCachedBaseRates(last.prices)
      patch.prices = last.prices
    }
    const missing = Object.entries(last.fundPrices).filter(([k]) => !s.fundPrices[k])
    if (missing.length) patch.fundPrices = { ...Object.fromEntries(missing), ...s.fundPrices }
    if (patch.prices || patch.fundPrices) set(patch)
  },
}))