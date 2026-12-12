'use client'

import { db } from '@/lib/db'
import { localBatch } from '@/lib/sync/engine'
import { reloadTable } from '@/lib/reload-stores'
import { useUndoStore } from '@/store/undo.store'
import { isLive } from '@/lib/sync/tombstone'
import { isWorkspaceReadOnly } from '@/lib/workspace-context'
import {
  findMislabeledInvestmentRows, planLedgerFixes, type LedgerFix, type PricePoint,
} from '@/lib/utils/investment-ledger-fix'
import type { CurrencyCode, Transaction } from '@/types'
import { fetchPriceHistory } from '@/lib/price-history-cache'

/* Döviz hesabına 'TRY' etiketiyle yazılmış ESKİ yatırım defter satırlarını
   işlem gününün kuruyla düzeltir (ayrıntı: lib/utils/investment-ledger-fix.ts).
   Eskiden açılışta sessizce tutar değiştiriyordu; artık Ayarlar → Veri Yönetimi'nde
   TARA → önizleme → ONAR (geri alınabilir) deseniyle çalışır (AGENTS.md onarım
   kuralı). TÜM çalışma alanları (Dexie) taranır, yalnız aktif olan değil. */

async function historyFor(currency: CurrencyCode, from: string): Promise<PricePoint[]> {
  try {
    const res = await fetchPriceHistory(`/api/prices/history?asset=${currency}&from=${from}`, { cache: 'no-store' })
    if (!res.ok) return []
    const data: unknown = await res.json()
    return Array.isArray(data) ? (data as PricePoint[]) : []
  } catch {
    return []
  }
}

export interface LedgerScanRow {
  tx: Transaction
  /** Kur bulunduysa yeni değerler; yoksa null (onarılamaz, sonra tekrar denenir). */
  patch: LedgerFix['patch'] | null
}

/** Yanlış etiketli satırları ve önerilen düzeltmeleri bulur; hiçbir şey yazmaz. */
export async function scanForeignInvestmentLedger(): Promise<LedgerScanRow[]> {
  const [transactions, accounts] = await Promise.all([db.transactions.toArray(), db.accounts.toArray()])
  // Salt okuma alanının (0028) satırları onarılamaz — onları alanın sahibi/editörü düzeltir
  const rows = findMislabeledInvestmentRows((transactions as Transaction[]).filter(isLive), accounts)
    .filter(t => !isWorkspaceReadOnly(t.workspaceId))
  if (rows.length === 0) return []

  // Para birimi başına tek seri isteği, en eski satırın gününden itibaren
  const currencyOf = new Map(accounts.map(a => [a.id, a.currency]))
  const earliest = new Map<CurrencyCode, string>()
  for (const t of rows) {
    const c = currencyOf.get(t.accountId)!
    const d = t.date.slice(0, 10)
    if (!earliest.has(c) || d < earliest.get(c)!) earliest.set(c, d)
  }
  const history: Partial<Record<CurrencyCode, PricePoint[]>> = {}
  await Promise.all([...earliest].map(async ([c, from]) => { history[c] = await historyFor(c, from) }))

  const byId = new Map(planLedgerFixes(rows, accounts, history).map(f => [f.id, f.patch]))
  return rows.map(tx => ({ tx, patch: byId.get(tx.id) ?? null }))
}

/** Önizlenen düzeltmeleri yazar; bildirimdeki "Geri al" eski değerleri geri yazar. */
export async function applyForeignInvestmentLedger(scan: readonly LedgerScanRow[]): Promise<number> {
  const fixes = scan.filter((r): r is LedgerScanRow & { patch: LedgerFix['patch'] } => r.patch !== null)
  if (fixes.length === 0) return 0
  await localBatch(fixes.map(f => ({ kind: 'patch' as const, table: 'transactions' as const, id: f.tx.id, patch: f.patch })))
  await reloadTable('transactions')   // bellekteki liste + bakiyeler
  useUndoStore.getState().pushUndo(`${fixes.length} yatırım kaydının tutarı düzeltildi`, async () => {
    await localBatch(fixes.map(f => ({
      kind: 'patch' as const, table: 'transactions' as const, id: f.tx.id,
      patch: { amount: f.tx.amount, currency: f.tx.currency, amountTry: f.tx.amountTry ?? null },
    })), { source: 'undo' })
    await reloadTable('transactions')
  })
  return fixes.length
}
