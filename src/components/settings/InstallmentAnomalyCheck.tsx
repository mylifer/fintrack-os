'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useAccountStore, useUIStore } from '@/store'
import { findInstallmentAnomalies, type InstallmentAnomaly } from '@/lib/utils/installment-anomalies'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Tutarı tutarsız taksit grupları: eksik ya da iki kez girilmiş taksit,
   taksit sayısı tutmayan satırlar, banka kuralından sapan taksit tutarı.
   Hangi tutarın doğru olduğu bilinemediği için ONARIM YOK: liste gösterilir,
   kullanıcı işlemi açıp düzeltir. Hesap: findInstallmentAnomalies. */
export function InstallmentAnomalyCheck() {
  const transactions = useTransactionStore(s => s.transactions)
  const accounts     = useAccountStore(s => s.accounts)
  const openModal    = useUIStore(s => s.openModal)
  const accName = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts])

  const [scanned, setScanned] = useState(false)
  // Tarama düğmeden sonra veri değişirse (işlem düzeltilince) liste kendiliğinden yenilenir
  const all: InstallmentAnomaly[] | null = useMemo(
    () => (scanned ? findInstallmentAnomalies(transactions) : null),
    [scanned, transactions],
  )
  const np = useNotProblem('taksit-tutar')
  const keyOf = (a: InstallmentAnomaly) => `${a.groupId}|${a.kind}`
  const scan = all && np.visible(all, keyOf)
  const hidden = all ? np.hiddenKeys(all.map(keyOf)) : []

  function handleScan() { setScanned(true) }
  useScanAll(handleScan)

  const status = scanStatus(!!scan, 0, null, scan?.length ?? 0)

  return (
    <SettingRow
      testId="installment-anomaly-check"
      icon={IC.warning}
      title="Taksit tutarları"
      short="Eksik, iki kez girilmiş ya da sapan taksitler"
      long={<>
        Bankada bir alımın taksitleri eşittir; kuruş farkı yalnız bir taksitte durur. Bu kontrol eksik ya da iki kez
        girilmiş taksiti, taksit sayısı tutmayan satırları ve diğerlerinden belirgin biçimde farklı tutarlı taksiti
        bulur. Hangi tutarın doğru olduğunu uygulama bilemez, bu yüzden kendiliğinden onarmaz: işlemi açıp
        ekstreyle karşılaştırarak düzeltirsin. Taksitlerini bilerek farklı girdiysen bulgunun yanındaki
        “Sorun değil” ile listeden kaldırabilirsin.
      </>}
      value={status.text}
      tone={status.tone}
      action={
        <Button size="sm" variant="secondary" onClick={handleScan} className="rounded-xl">
          Tara
        </Button>
      }
    >
      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {hidden.length ? 'Gösterilecek sorun yok.' : 'Sorun yok — bütün taksit gruplarının tutarı tutarlı.'}
            </div>
          ) : (
            <>
              <div className="text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{scan.length} taksitli işlem</span> elle kontrol
                edilmeli. Aç ve ekstreyle karşılaştır:
              </div>
              <ul className="max-h-60 overflow-y-auto overflow-x-hidden flex flex-col gap-1.5">
                {scan.map(a => {
                  const head = a.rows.find(t => t.installIndex === 1) ?? a.rows[0]
                  return (
                    <li key={keyOf(a)} className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm truncate">{a.description}</div>
                        <div className="text-xs text-muted-foreground truncate">
                          {accName.get(a.accountId) ?? 'Hesap'} · {a.detail}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="flex-shrink-0 rounded-xl"
                        onClick={() => openModal('edit-transaction', { id: head.id })}
                      >
                        Aç
                      </Button>
                      <NotProblemButton check="taksit-tutar" itemKey={keyOf(a)} />
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <NotProblemNote check="taksit-tutar" keys={(all ?? []).map(keyOf)} />
        </div>
      )}
    </SettingRow>
  )
}
