'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useAccountStore } from '@/store'
import { debtDeltaByCurrency, findRefundSignFixes, type RefundSignScan } from '@/lib/utils/refund-installments'
import { formatCurrency } from '@/lib/utils/currency'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Taksit grubunda işareti bozulmuş iadeleri onarır: borca dönmüş taksitler ilk
   taksit tutarına (iadeye) çekilir. Önce TARA → ne değişecek, kart borcu ne
   kadar düzelecek → ONAR ile yazılır (bildirimdeki "Geri al" ile geri alınır).
   Hesap ve kapsam: findRefundSignFixes. */
export function RefundSignRepair() {
  const transactions = useTransactionStore(s => s.transactions)
  const fixSigns = useTransactionStore(s => s.fixRefundSignGroups)
  const accounts = useAccountStore(s => s.accounts)
  const accName = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts])

  const [raw, setScan] = useState<RefundSignScan | null>(null)
  const np = useNotProblem('iade-isaret')
  const scan = raw && { fixes: np.visible(raw.fixes, f => f.groupId), unresolved: np.visible(raw.unresolved, u => u.groupId) }
  const hidden = raw ? np.hiddenKeys([...raw.fixes, ...raw.unresolved].map(f => f.groupId)) : []
  const [fixing, setFixing] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  function handleScan() {
    setDone(null)
    setScan(findRefundSignFixes(transactions))
  }
  useScanAll(handleScan)

  async function handleFix() {
    setFixing(true)
    try {
      setDone(await fixSigns(new Set(hidden)))
      setScan(null)
    } catch (err) {
      console.error('[settings:refund-signs]', err)
    } finally {
      setFixing(false)
    }
  }

  // Para birimine göre ayrı toplamlar (₺1.485,00 ve $20,00)
  const deltas = scan ? debtDeltaByCurrency(scan.fixes) : []

  const status = scanStatus(!!scan, scan?.fixes.length ?? 0, done, scan?.unresolved.length ?? 0)

  return (
    <SettingRow
      testId="refund-sign-repair"
      icon={IC.restore}
      title="Taksitli iadelerin işareti"
      short="Borç yazılmış iade taksitleri"
      long={<>
        Eski ekstre yüklemelerinde taksitli bir iadenin sonraki taksitleri borç olarak kaydedilebiliyordu
        (ör. −495,00 TL’lik iadenin 2. ve 3. taksidi +990,00 TL). Kart borcu ve kullanılabilir limit bu yüzden
        şişik görünür. Taksitler ekstrede basılı olan ilk taksit tutarına çekilir; başka hiçbir alan değişmez.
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
          {done} taksitli iade onarıldı. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.fixes.length === 0 ? (
            <div className="text-xs text-muted-foreground">{hidden.length ? 'Onarılacak iade yok.' : 'Onarılacak iade yok — tüm taksit grupları tutarlı.'}</div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{scan.fixes.length} taksitli iade</span>
                  {' '}({scan.fixes.reduce((s, f) => s + f.changes.length, 0)} taksit satırı) onarılacak; kart borcu
                  {' '}<span className="font-semibold text-foreground tabular-nums">
                    {deltas.map(d => formatCurrency(d.amount, d.currency)).join(' ve ')}
                  </span>
                  {' '}azalır.
                </div>
                <Button size="sm" onClick={handleFix} loading={fixing} className="flex-shrink-0 rounded-xl">
                  Onar
                </Button>
              </div>
              <ul className="max-h-60 overflow-y-auto flex flex-col gap-2 text-xs">
                {scan.fixes.map(f => (
                  <li key={f.groupId} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                      <span className="truncate font-medium basis-full sm:basis-0 flex-1 min-w-0">{f.description}</span>
                      <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                        {accName.get(f.accountId) ?? 'Hesap'} · {f.count} taksit
                      </span>
                      <NotProblemButton check="iade-isaret" itemKey={f.groupId} />
                    </div>
                    {f.changes.map(c => (
                      <div key={c.tx.id} className="flex items-center justify-between gap-3 pl-3 text-muted-foreground">
                        <span className="truncate">{c.tx.installIndex}. taksit</span>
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
              <span className="font-semibold text-foreground">{scan.unresolved.length} taksitli iade</span> otomatik
              onarılmaz; bunları açıp tutarları elle düzeltmen gerekir:
              <ul className="mt-1 flex flex-col gap-0.5">
                {scan.unresolved.map(u => (
                  <li key={u.groupId} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">· {u.description} ({u.reason})</span>
                    <NotProblemButton check="iade-isaret" itemKey={u.groupId} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <NotProblemNote check="iade-isaret" keys={raw ? [...raw.fixes, ...raw.unresolved].map(f => f.groupId) : []} />
        </div>
      )}
    </SettingRow>
  )
}
