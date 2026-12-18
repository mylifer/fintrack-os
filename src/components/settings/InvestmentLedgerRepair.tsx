'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAccountStore } from '@/store'
import {
  scanForeignInvestmentLedger, applyForeignInvestmentLedger, type LedgerScanRow,
} from '@/lib/fix-investment-ledger'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { useScanAll } from './scanAll'

/* Döviz hesabından yapılmış eski yatırım kayıtları TL tutarıyla yazılmış
   olabilir (ör. dolar hesabından 10.000 TL'lik altın alımı −10.000 $ görünür).
   TARA → hangi kayıt hangi tutara çekilecek → ONAR (bildirimdeki "Geri al").
   Eskiden açılışta sessizce yapılıyordu. */
export function InvestmentLedgerRepair() {
  const accounts = useAccountStore(s => s.accounts)
  const [scan, setScan] = useState<LedgerScanRow[] | null>(null)
  const [busy, setBusy] = useState<'scan' | 'fix' | null>(null)
  const [done, setDone] = useState<number | null>(null)

  async function handleScan() {
    setBusy('scan'); setDone(null)
    try { setScan(await scanForeignInvestmentLedger()) }
    catch (err) { console.error('[settings:investment-ledger:scan]', err) }
    finally { setBusy(null) }
  }
  useScanAll(handleScan)

  async function handleFix() {
    if (!scan) return
    setBusy('fix')
    try { setDone(await applyForeignInvestmentLedger(scan)); setScan(null) }
    catch (err) { console.error('[settings:investment-ledger:fix]', err) }
    finally { setBusy(null) }
  }

  const fixable = scan?.filter(r => r.patch) ?? []
  const missing = scan?.filter(r => !r.patch) ?? []
  const accName = (id: string) => accounts.find(a => a.id === id)?.name ?? 'Hesap'

  return (
    <div className="pt-4 border-t border-border" data-testid="investment-ledger-repair">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm font-semibold">Döviz Hesabındaki Yatırım Kayıtlarını Onar</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Eski sürümde döviz hesabından yapılan yatırım alım/satımları TL tutarıyla yazılabiliyordu; hesap bakiyesi
            yanlış görünür. Tutar işlem günündeki kurla hesabın para birimine çevrilir, TL değeri aynı kalır.
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={handleScan} loading={busy === 'scan'} className="flex-shrink-0 rounded-xl px-4 h-9">
          Tara
        </Button>
      </div>

      {done !== null && (
        <div className="mt-3 text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          {done} yatırım kaydı düzeltildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="mt-3 flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.length === 0 ? (
            <div className="text-xs text-muted-foreground">Onarılacak kayıt yok.</div>
          ) : (
            <>
              {fixable.length > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <div className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{fixable.length} kayıt</span> düzeltilecek.
                  </div>
                  <Button size="sm" onClick={handleFix} loading={busy === 'fix'} className="flex-shrink-0 rounded-xl">Onar</Button>
                </div>
              )}
              <ul className="max-h-60 overflow-y-auto flex flex-col gap-1 text-xs">
                {fixable.map(({ tx, patch }) => (
                  <li key={tx.id} className="flex items-center justify-between gap-3">
                    <span className="truncate">{formatDate(tx.date.slice(0, 10), 'd MMM yyyy')} · {tx.description} · {accName(tx.accountId)}</span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(tx.amount, patch!.currency)} → <span className="text-foreground">{formatCurrency(patch!.amount, patch!.currency)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {missing.length > 0 && (
                <div className="text-xs text-muted-foreground border-t border-border pt-2">
                  {missing.length} kaydın işlem günü kuru bulunamadı; bunlara dokunulmadı. Daha sonra yeniden tarayabilirsin.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
