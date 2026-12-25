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
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Döviz hesabından yapılmış eski yatırım kayıtları TL tutarıyla yazılmış
   olabilir (ör. dolar hesabından 10.000 TL'lik altın alımı −10.000 $ görünür).
   TARA → hangi kayıt hangi tutara çekilecek → ONAR (bildirimdeki "Geri al").
   Eskiden açılışta sessizce yapılıyordu. */
export function InvestmentLedgerRepair() {
  const accounts = useAccountStore(s => s.accounts)
  const [raw, setScan] = useState<LedgerScanRow[] | null>(null)
  const np = useNotProblem('doviz-yatirim')
  const scan = raw && np.visible(raw, r => r.tx.id)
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

  const status = scanStatus(!!scan, scan?.length ?? 0, done)

  return (
    <SettingRow
      testId="investment-ledger-repair"
      icon={IC.exchange}
      title="Döviz hesabındaki yatırımlar"
      short="TL yazılmış döviz kayıtları"
      long={<>
        Eski sürümde döviz hesabından yapılan yatırım alım/satımları TL tutarıyla yazılabiliyordu; hesap bakiyesi
        yanlış görünür. Tutar işlem günündeki kurla hesabın para birimine çevrilir, TL değeri aynı kalır.
      </>}
      value={status.text}
      tone={status.tone}
      action={
        <Button size="sm" variant="secondary" onClick={handleScan} loading={busy === 'scan'} className="rounded-xl">
          Tara
        </Button>
      }
    >
      {done !== null && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          {done} yatırım kaydı düzeltildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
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
                  <li key={tx.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">{formatDate(tx.date.slice(0, 10), 'd MMM yyyy')} · {tx.description} · {accName(tx.accountId)}</span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(tx.amount, patch!.currency)} → <span className="text-foreground">{formatCurrency(patch!.amount, patch!.currency)}</span>
                    </span>
                    <NotProblemButton check="doviz-yatirim" itemKey={tx.id} />
                  </li>
                ))}
              </ul>
              {missing.length > 0 && (
                <div className="text-xs text-muted-foreground border-t border-border pt-2">
                  {missing.length} kaydın işlem günü kuru bulunamadı; bunlara dokunulmadı. Daha sonra yeniden tarayabilirsin.
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {missing.map(({ tx }) => (
                      <li key={tx.id} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words">· {formatDate(tx.date.slice(0, 10), 'd MMM yyyy')} · {tx.description} · {accName(tx.accountId)}</span>
                        <NotProblemButton check="doviz-yatirim" itemKey={tx.id} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          <NotProblemNote check="doviz-yatirim" keys={(raw ?? []).map(r => r.tx.id)} />
        </div>
      )}
    </SettingRow>
  )
}
