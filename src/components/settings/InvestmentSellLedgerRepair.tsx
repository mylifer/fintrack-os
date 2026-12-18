'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAccountStore } from '@/store'
import { useInvestmentStore, scanSellLedger, applySellLedgerFixes, assetLabel, type SellLedgerScan } from '@/store/investment.store'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { useScanAll } from './scanAll'

/* Satıştan önceki bir alım sonradan eklenip düzenlenince ya da silinince
   satışın "Satış Kârı/Zararı" ve anapara satırları eski maliyetle kalıyordu
   (Getiri paneli bir şey, hesap defteri başka şey diyordu). TARA → hangi
   satışın kârı neye çekilecek → ONAR (bildirimdeki "Geri al"). Borca bağlı ya
   da kategorilere bölünmüş satırlara dokunulmaz, "elle kontrol et" listelenir. */
export function InvestmentSellLedgerRepair() {
  const accounts = useAccountStore(s => s.accounts)
  const [scan, setScan] = useState<SellLedgerScan | null>(null)
  const [busy, setBusy] = useState<'scan' | 'fix' | null>(null)
  const [done, setDone] = useState<number | null>(null)

  function handleScan() {
    setBusy('scan'); setDone(null)
    try { setScan(scanSellLedger(useInvestmentStore.getState().transactions)) }
    catch (err) { console.error('[settings:sell-ledger:scan]', err) }
    finally { setBusy(null) }
  }
  useScanAll(handleScan)

  async function handleFix() {
    if (!scan?.fixes.length) return
    setBusy('fix')
    try {
      const n = await applySellLedgerFixes(scan.fixes, `${scan.fixes.length} satışın kâr/zarar satırları düzeltildi`)
      setDone(n); setScan(null)
    } catch (err) { console.error('[settings:sell-ledger:fix]', err) }
    finally { setBusy(null) }
  }

  const accName = (id?: string) => accounts.find(a => a.id === id)?.name ?? 'Hesap'
  const empty = scan && !scan.fixes.length && !scan.manual.length

  return (
    <div className="pt-4 border-t border-border" data-testid="sell-ledger-repair">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm font-semibold">Yatırım Satışlarının Kâr/Zarar Satırlarını Onar</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Satıştan önceki bir alımı sonradan ekleyip düzenlediysen ya da sildiysen satışın kâr/zarar satırı eski
            maliyetle kalmış olabilir. Satırlar bugünkü alımlara göre yeniden hesaplanır; satış bedeli değişmez.
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={handleScan} loading={busy === 'scan'} className="flex-shrink-0 rounded-xl px-4 h-9">
          Tara
        </Button>
      </div>

      {done !== null && (
        <div className="mt-3 text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          {done} satış düzeltildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="mt-3 flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {empty ? (
            <div className="text-xs text-muted-foreground">Onarılacak satış yok.</div>
          ) : (
            <>
              {scan.fixes.length > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <div className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{scan.fixes.length} satış</span> düzeltilecek.
                  </div>
                  <Button size="sm" onClick={handleFix} loading={busy === 'fix'} className="flex-shrink-0 rounded-xl">Onar</Button>
                </div>
              )}
              <ul className="max-h-60 overflow-y-auto overflow-x-hidden flex flex-col gap-1 text-xs">
                {scan.fixes.map(f => (
                  <li key={f.sale.id} className="flex items-center justify-between gap-3">
                    <span className="truncate">
                      {formatDate(f.sale.date.slice(0, 10), 'd MMM yyyy')} · {assetLabel(f.sale.asset)} satışı · {accName(f.sale.targetAccountId)}
                    </span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(f.pnlFrom, f.currency)} → <span className="text-foreground">{formatCurrency(f.pnlTo, f.currency)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {scan.manual.length > 0 && (
                <div className="text-xs text-muted-foreground border-t border-border pt-2 flex flex-col gap-1">
                  <div>Bunlara dokunulmadı, elle kontrol et:</div>
                  <ul className="flex flex-col gap-1">
                    {scan.manual.map(m => (
                      <li key={m.sale.id} className="truncate">
                        {formatDate(m.sale.date.slice(0, 10), 'd MMM yyyy')} · {assetLabel(m.sale.asset)} satışı — {m.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
