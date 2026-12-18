'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useAccountStore, useWorkspaceStore } from '@/store'
import { useStatementDraftsStore } from '@/store/statement-drafts.store'
import { rowInWorkspace } from '@/lib/workspace-context'
import { findAccountRefundSignFixes, type AccountRefundScan } from '@/lib/statement-import/account-refund-repair'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { sumBy } from '@/lib/utils/money'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'

/* Vadesiz döküm yüklemesinde, daha önce iade olarak girilmiş karşı taraftan
   gelen paranın "artı gider" yazıldığı eski kayıtları onarır: tutar eksiye
   (iadeye) çevrilir. Önce TARA → hangi kayıtlar, bakiye ne kadar düzelir →
   ONAR ile yazılır (bildirimdeki "Geri al" ile geri alınır). Yalnız onaylı
   vadesiz dökümlerin girdiği kayıtlara bakılır. Kapsam:
   findAccountRefundSignFixes. */
export function AccountRefundRepair() {
  const transactions = useTransactionStore(s => s.transactions)
  const applyFixes = useTransactionStore(s => s.applyDiffFixes)
  const accounts = useAccountStore(s => s.accounts)
  const workspaceId = useWorkspaceStore(s => s.activeId)
  const accName = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts])

  const [scan, setScan] = useState<AccountRefundScan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  async function handleScan() {
    setDone(null)
    setScanning(true)
    try {
      const drafts = useStatementDraftsStore.getState()
      drafts.load()
      // Başka cihazda onaylanan dökümler de taransın (çevrimdışıysa cihazdakiler)
      await drafts.sync().catch(() => undefined)
      const list = useStatementDraftsStore.getState().drafts.filter(d => !workspaceId || rowInWorkspace(d, workspaceId))
      setScan(findAccountRefundSignFixes(list, useTransactionStore.getState().transactions))
    } finally {
      setScanning(false)
    }
  }
  useScanAll(handleScan)

  async function handleFix() {
    if (!scan?.fixes.length) return
    setFixing(true)
    try {
      const n = scan.fixes.length
      await applyFixes(`${n} vadesiz döküm iadesi düzeltildi`, {
        patches: scan.fixes.map(f => ({ txId: f.tx.id, patch: { amount: f.to } })),
        deletes: [],
      })
      setDone(n)
      setScan(null)
    } catch (err) {
      console.error('[settings:account-refunds]', err)
    } finally {
      setFixing(false)
    }
  }

  // Bakiyeye etkisi: artı gider eksiye dönünce hesap 2 × tutar artar
  const live = useMemo(() => new Map(transactions.map(t => [t.id, t])), [transactions])
  const fixes = scan?.fixes.filter(f => live.has(f.tx.id)) ?? []
  const delta = sumBy(fixes, f => -2 * f.to)

  const status = scanStatus(!!scan, fixes.length, done)

  return (
    <SettingRow
      testId="account-refund-repair"
      icon={IC.restore}
      title="Vadesiz dökümdeki iadeler"
      short="Gider yazılmış iadeler"
      long={<>
        Eski vadesiz döküm yüklemelerinde, daha önce iade olarak girdiğin bir yerden gelen para gider olarak
        kaydedilebiliyordu (ör. Trendyol’dan gelen 400,00 TL, +400,00 TL gider). Hesap bakiyesi bu yüzden
        artacağına azalmış görünür. Yalnız onayladığın dökümlerden girilen ve dökümde giriş olan kayıtlar bulunur;
        tutar eksiye (iadeye) çevrilir, başka hiçbir alan değişmez.
      </>}
      value={status.text}
      tone={status.tone}
      action={
        <Button size="sm" variant="secondary" onClick={() => void handleScan()} loading={scanning} className="rounded-xl">
          Tara
        </Button>
      }
    >
      {done !== null && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          {done} kayıt iadeye çevrildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.scanned === 0 ? (
            <div className="text-xs text-muted-foreground">Onaylanmış vadesiz döküm yok; taranacak kayıt bulunmadı.</div>
          ) : fixes.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {scan.scanned} vadesiz döküm tarandı — gider yazılmış iade yok.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{fixes.length} kayıt</span> iadeye çevrilecek; hesap bakiyesi
                  {' '}<span className="font-semibold text-foreground tabular-nums">{formatCurrency(delta, 'TRY')}</span>
                  {' '}artar.
                </div>
                <Button size="sm" onClick={() => void handleFix()} loading={fixing} className="flex-shrink-0 rounded-xl">
                  Onar
                </Button>
              </div>
              <ul className="max-h-60 overflow-y-auto overflow-x-hidden flex flex-col gap-2 text-xs">
                {fixes.map(f => (
                  <li key={f.tx.id} className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate font-medium">{f.tx.description || f.line}</span>
                      <span className="flex-shrink-0 tabular-nums">
                        {formatCurrency(f.tx.amount, f.tx.currency)} → <span className="text-foreground">{formatCurrency(f.to, f.tx.currency)}</span>
                      </span>
                    </div>
                    <div className="truncate text-muted-foreground">
                      {formatDate(f.tx.date, 'd MMM yyyy')} · {accName.get(f.tx.accountId) ?? 'Hesap'} · {f.fileName}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {scan.manual.length > 0 && (
            <div className="text-xs text-muted-foreground border-t border-border pt-2">
              <span className="font-semibold text-foreground">{scan.manual.length} kayıt</span> otomatik onarılmaz; bunları
              İşlemler’den açıp elle kontrol etmen gerekir:
              <ul className="mt-1 flex flex-col gap-0.5">
                {scan.manual.map(m => (
                  <li key={m.tx.id} className="truncate">
                    · {m.tx.description} · {formatDate(m.tx.date, 'd MMM yyyy')} · {formatCurrency(m.tx.amount, m.tx.currency)} ({m.reason})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </SettingRow>
  )
}
