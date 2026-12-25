'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDebtStore, useTransactionStore } from '@/store'
import { findDebtPaidExcess, findDebtPaidFixes, type DebtPaidExcess, type DebtPaidFix } from '@/lib/utils/debt-ledger'
import { formatCurrency } from '@/lib/utils/currency'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Borçların "ödenen" toplamını defterdeki ödemelerle karşılaştırır. İki cihazdan
   aynı borca ödeme girildiğinde biri toplamdan düşebiliyordu. TARA → hangi borç
   ne kadar düzelecek → ONAR (bildirimdeki "Geri al" ile geri alınır).
   Kural: findDebtPaidFixes. */
export function DebtPaidRepair() {
  const debts = useDebtStore(s => s.debts)
  const repair = useDebtStore(s => s.repairPaidAmounts)
  const transactions = useTransactionStore(s => s.transactions)

  const [rawScan, setScan] = useState<DebtPaidFix[] | null>(null)
  // Ödenen toplamı ödemelerden fazla olanlar: otomatik onarılmaz, gösterilir
  const [rawExcess, setExcess] = useState<DebtPaidExcess[]>([])
  // "Sorun değil": eksik kalan toplam (borc) ve fazla görünen toplam (borc-fazla) ayrı anahtarlarla
  const np = useNotProblem('borc')
  const npx = useNotProblem('borc-fazla')
  const scan = rawScan && np.visible(rawScan, f => f.debt.id)
  const excess = npx.visible(rawExcess, x => x.debt.id)
  const [fixing, setFixing] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  function handleScan() {
    setDone(null)
    setScan(findDebtPaidFixes(debts, transactions))
    setExcess(findDebtPaidExcess(debts, transactions))
  }
  useScanAll(handleScan)

  async function handleFix() {
    if (!scan) return
    setFixing(true)
    try {
      setDone(await repair(scan))
      setScan(null)
    } catch (err) {
      console.error('[settings:debt-paid]', err)
    } finally {
      setFixing(false)
    }
  }

  const status = scanStatus(!!scan, scan?.length ?? 0, done, excess.length)

  return (
    <SettingRow
      testId="debt-paid-repair"
      icon={IC.check}
      title="Borç ödemeleri"
      short="İki cihazdan girilen ödemeler"
      long={<>
        Aynı borca iki cihazdan ödeme girildiğinde ödemelerden biri borcun “ödenen” toplamına yansımamış olabilir.
        Toplam, borca bağlı ödeme işlemlerinin toplamına çekilir. Borcu eklerken girdiğin önceden ödenmiş tutara dokunulmaz.
      </>}
      value={status.text}
      tone={status.tone}
      action={
        <Button size="sm" variant="secondary" onClick={handleScan} className="rounded-xl">
          Tara
        </Button>
      }
    >
      {done !== null && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          {done} borç düzeltildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {excess.length === 0
                ? 'Düzeltilecek borç yok — ödenen toplamlar ödemelerle tutarlı.'
                : 'Eksik kalmış ödenen toplam yok.'}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{scan.length} borcun</span> ödenen toplamı düzeltilecek.
                </div>
                <Button size="sm" onClick={handleFix} loading={fixing} className="flex-shrink-0 rounded-xl">Onar</Button>
              </div>
              <ul className="max-h-60 overflow-y-auto flex flex-col gap-1 text-xs">
                {scan.map(f => (
                  <li key={f.debt.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate font-medium basis-full sm:basis-0 flex-1 min-w-0">{f.debt.name}</span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(f.from, 'TRY')} → <span className="text-foreground">{formatCurrency(f.ledger, 'TRY')}</span>
                      {' '}({f.count} ödeme)
                    </span>
                    <NotProblemButton check="borc" itemKey={f.debt.id} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {excess.length > 0 && (
            <div className="flex flex-col gap-1 pt-2 border-t border-border" data-testid="debt-paid-excess">
              <div className="text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Elle kontrol et:</span> bu borçların ödenen toplamı,
                bağlı ödeme işlemlerinden fazla. Borcu eklerken önceden ödenmiş tutar girdiysen doğrudur; bir ödemeyi
                sildiysen ya da geri aldıysan borcu düzenleyip ödenen tutarı düzelt.
              </div>
              <ul className="max-h-60 overflow-y-auto overflow-x-hidden flex flex-col gap-1 text-xs">
                {excess.map(x => (
                  <li key={x.debt.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate font-medium basis-full sm:basis-0 flex-1 min-w-0">{x.debt.name}</span>
                    <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(x.debt.paidAmount, 'TRY')} ödendi · ödemeler {formatCurrency(x.ledger, 'TRY')}
                      {' '}(<span className="text-foreground">+{formatCurrency(x.excess, 'TRY')}</span>)
                    </span>
                    <NotProblemButton check="borc-fazla" itemKey={x.debt.id} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <NotProblemNote check="borc" keys={(rawScan ?? []).map(f => f.debt.id)} />
          <NotProblemNote check="borc-fazla" keys={rawExcess.map(x => x.debt.id)} />
        </div>
      )}
    </SettingRow>
  )
}
