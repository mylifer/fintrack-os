'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useAccountStore } from '@/store'
import { findDuplicateTransactions, dupDeltaByCurrency, type DupScan } from '@/lib/utils/duplicate-transactions'
import type { CurrencyCode } from '@/types'
import { formatCurrency } from '@/lib/utils/currency'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Aynı harcamanın veriye iki kez düşmesini onarır (ekstre iki kez yüklenmiş ya
   da taksitli alım hem toplamıyla hem taksitleriyle girilmiş). Önce TARA →
   adaylar işaretli, aynı gün/hesap/işyerindeki diğer satırlar bağlam olarak
   listelenir → kullanıcı seçer → SİL (bildirimdeki "Geri al" ile geri alınır).
   Tarama, kapsam ve dokunulmazlar: lib/utils/duplicate-transactions.ts */

const MON = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}`

export function DuplicateTransactionRepair() {
  const transactions = useTransactionStore(s => s.transactions)
  const ready = useTransactionStore(s => s.ready)
  const applyFixes = useTransactionStore(s => s.applyDiffFixes)
  const accounts = useAccountStore(s => s.accounts)

  const [scanned, setScanned] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [touched, setTouched] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  /* Tarama sonucu saklanmaz, canlı veriden türetilir (InstallmentRegroupRepair
     ile aynı sebep): store Dexie'den yüklenmeden "Tara"ya basılırsa boş sonuç
     donup kalıyordu; silinen satırlar da listeden kendiliğinden çıkar. */
  const raw: DupScan | null = useMemo(
    () => (scanned && ready ? findDuplicateTransactions(transactions, accounts) : null),
    [scanned, ready, transactions, accounts],
  )
  // "Sorun değil" denmiş gruplar listeden ve silme seçiminden düşer
  const np = useNotProblem('mukerrer')
  const scan: DupScan | null = useMemo(
    () => raw && { ...raw, buckets: np.visible(raw.buckets, b => b.key), manual: np.visible(raw.manual, m => m.id) },
    [raw, np],
  )
  const hidden = raw ? np.hiddenKeys([...raw.buckets.map(b => b.key), ...raw.manual.map(m => m.id)]) : []

  const suggested = useMemo(
    () => (scan?.buckets ?? []).flatMap(b => b.dups.map(d => d.tx.id)),
    [scan],
  )
  // Kullanıcı kutulara dokunana kadar öneriler işaretli görünür; dokununca
  // seçim tamamen onundur (effect ile set edilmez — react-hooks kuralı).
  const selected = useMemo(() => (touched ? picked : new Set(suggested)), [touched, picked, suggested])

  const selectedTxs = useMemo(
    () => (scan?.buckets ?? []).flatMap(b => [...b.dups.map(d => d.tx), ...b.keep]).filter(t => selected.has(t.id)),
    [scan, selected],
  )

  const deltas = dupDeltaByCurrency(selectedTxs)
  const allPicked = !!scan && selectedTxs.length > 0 &&
    selectedTxs.length === scan.buckets.reduce((s, b) => s + b.dups.length + b.keep.length, 0)

  function handleScan() {
    setDone(null)
    setTouched(false)
    setPicked(new Set())
    setScanned(true)
  }
  useScanAll(handleScan)

  function toggle(id: string) {
    const base = touched ? picked : new Set(suggested)
    const next = new Set(base)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setTouched(true)
    setPicked(next)
  }

  function selectAll() {
    const every = (scan?.buckets ?? []).flatMap(b => [...b.dups.map(d => d.tx.id), ...b.keep.map(t => t.id)])
    setTouched(true)
    setPicked(allPicked ? new Set() : new Set(every))
  }

  async function handleFix() {
    const ids = selectedTxs.map(t => t.id)
    if (ids.length === 0) return
    setFixing(true)
    try {
      const label = ids.length === 1 ? 'Mükerrer işlem silindi' : `${ids.length} mükerrer işlem silindi`
      await applyFixes(label, { patches: [], deletes: ids })
      setDone(ids.length)
      setTouched(false)
      setPicked(new Set())
    } catch (err) {
      console.error('[settings:duplicate-transactions]', err)
    } finally {
      setFixing(false)
    }
  }

  const row = (id: string, desc: string, amount: number, currency: CurrencyCode, note: string, dim: boolean) => (
    <li key={id}>
      <label className="flex items-start gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={selected.has(id)}
          onChange={() => toggle(id)}
          className="mt-0.5 size-4 shrink-0 accent-primary cursor-pointer"
        />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="flex items-center justify-between gap-3">
            <span className={`truncate ${dim ? '' : 'font-medium'}`}>{desc}</span>
            <span className="flex-shrink-0 tabular-nums font-medium">{formatCurrency(amount, currency)}</span>
          </span>
          <span className="text-muted-foreground">{note}</span>
        </span>
      </label>
    </li>
  )

  const status = scanStatus(scanned && !!scan, scan?.buckets.length ?? 0, done)

  return (
    <SettingRow
      testId="duplicate-transactions"
      icon={IC.copy}
      title="Mükerrer işlemler"
      short="İki kez düşen aynı harcama"
      long={<>
        Ekstre iki kez yüklendiğinde ya da taksitli bir alım hem toplam tutarıyla hem taksit satırlarıyla
        girildiğinde aynı harcama veriye iki kez düşer; kart borcu ve kullanılabilir limit şişik görünür.
        İki desen aranır: aynı gün, aynı hesap, aynı işyeri ve aynı tutardaki tekrar satırları, bir de
        duran bir taksit planının toplamı kadar tek çekim satırı. <span className="text-foreground font-medium">
        Taksit satırlarına dokunulmaz</span> ve silmeden önce aynı gündeki diğer satırlar da bağlam olarak
        gösterilir — işaretleri kontrol etmeden silme.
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
          {done} işlem silindi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scanned && !ready && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">Veriler yükleniyor…</div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.buckets.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {hidden.length ? 'Gösterilecek mükerrer kayıt yok' : 'Mükerrer kayıt bulunamadı'} — {scan.scope.accounts} hesaptaki {scan.scope.rows} harcama tarandı.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={selectAll}
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline cursor-pointer"
                >
                  {allPicked ? 'Seçimi kaldır' : 'Tümünü seç'}
                </button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={handleFix}
                  loading={fixing}
                  disabled={selectedTxs.length === 0}
                  className="flex-shrink-0 rounded-xl"
                >
                  {selectedTxs.length ? `Sil (${selectedTxs.length})` : 'Sil'}
                </Button>
              </div>
              {selectedTxs.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{selectedTxs.length} işlem</span> silinecek; borç
                  {' '}<span className="font-semibold text-foreground tabular-nums">
                    {deltas.map(d => formatCurrency(d.amount, d.currency)).join(' ve ')}
                  </span>
                  {' '}azalır.
                </div>
              )}
              <ul className="max-h-72 overflow-y-auto flex flex-col gap-3 text-xs">
                {scan.buckets.map(b => (
                  <li key={b.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground font-medium truncate">
                        {fmtDay(b.date)} · {b.accountName} · {b.description}
                      </span>
                      <NotProblemButton check="mukerrer" itemKey={b.key} />
                    </div>
                    <ul className="flex flex-col gap-1 pl-1">
                      {b.dups.map(d => row(
                        d.tx.id, d.tx.description, d.tx.amount, d.tx.currency, d.note, false,
                      ))}
                      {b.keep.map(t => row(
                        t.id, t.description, t.amount, t.currency,
                        t.installGroupId
                          ? `${t.installIndex ?? '?'}/${t.installTotal ?? '?'} taksit — silmek grubu bozar`
                          : 'aynı gün, aynı işyeri — mükerrer görünmüyor',
                        true,
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          )}
          {scan.manual.length > 0 && (
            <div className="text-xs text-muted-foreground border-t border-border pt-2">
              <span className="font-semibold text-foreground">{scan.manual.length} kayıt</span> taranmaz; elle kontrol et:
              <ul className="mt-1 flex flex-col gap-0.5">
                {scan.manual.map(m => (
                  <li key={m.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">· {fmtDay(m.date)} {m.description} — {m.accountName} · {m.why}</span>
                    <NotProblemButton check="mukerrer" itemKey={m.id} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <NotProblemNote check="mukerrer" keys={raw ? [...raw.buckets.map(b => b.key), ...raw.manual.map(m => m.id)] : []} />
        </div>
      )}
    </SettingRow>
  )
}
