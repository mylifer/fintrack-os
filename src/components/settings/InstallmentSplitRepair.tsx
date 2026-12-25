'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useCategoryStore } from '@/store'
import { findInstallmentSplitFixes, type InstallmentSplitScan } from '@/lib/utils/installments'
import { formatCurrency } from '@/lib/utils/currency'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Taksitli + bölünmüş alışverişlerde kuruş kaymış kategori paylarını onarır.
   Önce TARA → neyin değişeceği kategori bazında gösterilir → ONAR ile yazılır
   (bildirimdeki "Geri al" ile geri alınabilir). Hesap: findInstallmentSplitFixes. */
export function InstallmentSplitRepair() {
  const transactions = useTransactionStore(s => s.transactions)
  const fixSplits    = useTransactionStore(s => s.fixInstallmentSplits)
  const categories   = useCategoryStore(s => s.categories)
  const catName = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories])

  const [raw, setScan]        = useState<InstallmentSplitScan | null>(null)
  const np = useNotProblem('pay')
  const scan = raw && { fixes: np.visible(raw.fixes, f => f.groupId), unresolved: np.visible(raw.unresolved, u => u.groupId) }
  const hidden = raw ? np.hiddenKeys([...raw.fixes, ...raw.unresolved].map(f => f.groupId)) : []
  const [fixing, setFixing]   = useState(false)
  const [done, setDone]       = useState<number | null>(null)

  function handleScan() {
    setDone(null)
    setScan(findInstallmentSplitFixes(transactions))
  }
  useScanAll(handleScan)

  async function handleFix() {
    setFixing(true)
    try {
      setDone(await fixSplits(new Set(hidden)))
      setScan(null)
    } catch (err) {
      console.error('[settings:installment-splits]', err)
    } finally {
      setFixing(false)
    }
  }

  const status = scanStatus(!!scan, scan?.fixes.length ?? 0, done, scan?.unresolved.length ?? 0)

  return (
    <SettingRow
      testId="installment-split-repair"
      icon={IC.sliders}
      title="Kategori payları"
      short="Bölünmüş taksitlerde kuruş kayması"
      long={<>
        Eski kayıtlarda kategori payları her taksitte ayrı yuvarlandığı için kategori toplamları birkaç kuruş
        kayabiliyordu (ör. 2.199,00 TL’lik pay 2.198,98 TL). Girdiğin paylar kayıtlı taksitlerden geri hesaplanır ve
        taksitler yeniden dağıtılır. İşlem ve taksit tutarları değişmez.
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
          {done} taksitli işlemin kategori payları onarıldı. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.fixes.length === 0 ? (
            <div className="text-xs text-muted-foreground">{hidden.length ? 'Onarılacak işlem yok.' : 'Onarılacak işlem yok — tüm kategori payları tutarlı.'}</div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{scan.fixes.length} taksitli işlem</span>
                  {' '}({scan.fixes.reduce((s, f) => s + f.changes.length, 0)} taksit satırı) onarılacak.
                </div>
                <Button size="sm" onClick={handleFix} loading={fixing} className="flex-shrink-0 rounded-xl">
                  Onar
                </Button>
              </div>
              <ul className="max-h-60 overflow-y-auto flex flex-col gap-2 text-xs">
                {scan.fixes.map(f => (
                  <li key={f.groupId} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                      <span className="truncate font-medium basis-full sm:basis-0 flex-1 min-w-0">{f.description || 'Taksitli işlem'}</span>
                      <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                        {formatCurrency(f.total, f.currency)} / {f.changes[0]?.tx.installTotal ?? ''} taksit
                      </span>
                      <NotProblemButton check="pay" itemKey={f.groupId} />
                    </div>
                    {f.categories.map(c => (
                      <div key={c.categoryId} className="flex items-center justify-between gap-3 pl-3 text-muted-foreground">
                        <span className="truncate">{catName.get(c.categoryId) ?? 'Kategori'}</span>
                        <span className="flex-shrink-0 tabular-nums">
                          {formatCurrency(c.from, f.currency)} → <span className="text-foreground">{formatCurrency(c.to, f.currency)}</span>
                        </span>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}
          {scan.unresolved.length > 0 && (
            <div className="text-xs text-muted-foreground border-t border-border pt-2">
              <span className="font-semibold text-foreground">{scan.unresolved.length} işlem</span> otomatik onarılamadı
              (taksitleri sonradan tek tek değiştirilmiş olabilir). Bunları açıp payları kontrol ederek kaydetmen yeterli:
              <ul className="mt-1 flex flex-col gap-0.5">
                {scan.unresolved.map(u => (
                  <li key={u.groupId} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">· {u.description || 'Taksitli işlem'}</span>
                    <NotProblemButton check="pay" itemKey={u.groupId} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <NotProblemNote check="pay" keys={raw ? [...raw.fixes, ...raw.unresolved].map(f => f.groupId) : []} />
        </div>
      )}
    </SettingRow>
  )
}
