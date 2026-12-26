'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { StatementDiffExplainer } from '@/components/statement-import/StatementDiffExplainer'
import { useAccountStore, useTransactionStore } from '@/store'
import { useStatementDraftsStore } from '@/store/statement-drafts.store'
import { findBankBalanceIssues, type BankBalanceIssue } from '@/lib/statement-import/bank-balance-check'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { IC } from '@/components/layout/sidebar/icons'
import { useScanAll } from './scanAll'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Her hesabın en son ekstresi güncel kayıtlarla yeniden kıyaslanır; tutmuyorsa
   farkın nedenleri (StatementDiffExplainer) burada açılıp düzeltilir. Kural:
   lib/statement-import/bank-balance-check.ts. */
export function BankBalanceCheck() {
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(s => s.accounts)
  const drafts       = useStatementDraftsStore(s => s.drafts)
  useEffect(() => { useStatementDraftsStore.getState().load() }, [])

  const [scanned, setScanned] = useState(false)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const all = useMemo(
    () => (scanned ? findBankBalanceIssues(drafts, accounts, transactions) : null),
    [scanned, drafts, accounts, transactions],
  )
  const np = useNotProblem('banka')
  const keyOf = (i: BankBalanceIssue) => i.key
  const scan = all && np.visible(all, keyOf)
  const hidden = all ? np.hiddenKeys(all.map(keyOf)) : []

  function handleScan() { setScanned(true) }
  useScanAll(handleScan)
  const status = scanStatus(!!scan, 0, null, scan?.length ?? 0)

  return (
    <SettingRow
      testId="bank-balance-check"
      icon={IC.warning}
      title="Bankayla tutmayan bakiyeler"
      short="Kart borcu ve hesap bakiyesi son ekstreyle aynı mı"
      long={<>
        Her kartın ve hesabın en son yüklediğin ekstresi, şu anki kayıtlarınla yeniden karşılaştırılır. Sonradan
        silinen ya da değişen bir kayıt borcu veya bakiyeyi bozarsa burada görünür; bankanın uygulamasına bakıp elle
        karşılaştırman gerekmez. Ekstresini yüklemediğin hesap denetlenemez. Farkı biliyorsan “Sorun değil” de;
        tutar değişmedikçe bir daha gösterilmez.
      </>}
      value={status.text}
      tone={status.tone}
      action={<Button size="sm" variant="secondary" onClick={handleScan} className="rounded-xl">Tara</Button>}
    >
      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {hidden.length ? 'Gösterilecek sorun yok.' : 'Sorun yok: ekstresi yüklenen hesapların hepsi bankayla tutuyor.'}
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {scan.map(i => {
                const account = accounts.find(a => a.id === i.accountId)!
                // Düzelttikçe farkın tutarı (anahtar) değişir: açık liste hesaba bağlı kalır
                const open = openKey === i.accountId
                return (
                  <li key={i.accountId} className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="min-w-0 basis-full sm:basis-0 flex-1">
                        <div className="text-sm truncate">{account.name}: <span className="tabular-nums">{formatCurrency(Math.abs(i.diff.diff))}</span> fark</div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {formatDate(i.diff.date, 'd MMMM')} {i.diff.kind === 'card' ? 'borcu' : 'bakiyesi'}: bankada {formatCurrency(i.diff.bank)}, burada {formatCurrency(i.diff.after)}
                          {i.diff.openingFuture > 0 && <> (açılış borcundaki gelecek taksitler hariç: {formatCurrency(i.diff.openingFuture)})</>}
                        </div>
                      </div>
                      <Button size="sm" variant="secondary" className="flex-shrink-0 rounded-xl" aria-expanded={open} onClick={() => setOpenKey(open ? null : i.accountId)}>
                        {open ? 'Kapat' : 'Nedenini göster'}
                      </Button>
                      <NotProblemButton check="banka" itemKey={i.key} />
                    </div>
                    {open && (
                      <div className="min-w-0">
                        <StatementDiffExplainer statement={i.statement} account={account} defaultOpen />
                        <Link href={`/ekstre-yukle/yuklenenler?ekstre=${i.draftId}`} className="mt-1.5 inline-block text-xs font-medium text-primary underline-offset-2 hover:underline">
                          Ekstreyi aç
                        </Link>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          <NotProblemNote check="banka" keys={(all ?? []).map(keyOf)} />
        </div>
      )}
    </SettingRow>
  )
}
