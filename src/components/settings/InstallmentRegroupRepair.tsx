'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTransactionStore, useAccountStore, useRecurringStore } from '@/store'
import { findInstallmentRegroups, type RegroupScan } from '@/lib/utils/installment-regroup'
import { formatCurrency } from '@/lib/utils/currency'
import { ignoreRegroup, clearRegroupIgnored, useRegroupIgnored } from '@/lib/data-health/dismiss'
import { useScanAll } from './scanAll'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, scanStatus } from './SettingRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from './HealthIgnore'

/* Tek çekim girilmiş taksitleri taksitli alıma çevirir. Bazı bankalar "dönem
   içi işlemler" listesine taksit bilgisi yazmaz; o ayın taksiti ayrı bir
   harcama olarak girilir. Önce TARA → aday gruplar listelenir → kullanıcı
   hangisini onaracağını SEÇER → ONAR (bildirimdeki "Geri al" ile geri alınır).
   Hiçbir kutu işaretli gelmez: aylık abonelikler de aynı deseni gösterir.
   Tarama ve kapsam: lib/utils/installment-regroup.ts */

const MON = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const fmtDay = (iso: string) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}`

export function InstallmentRegroupRepair() {
  const transactions = useTransactionStore(s => s.transactions)
  const ready = useTransactionStore(s => s.ready)
  const regroup = useTransactionStore(s => s.regroupInstallments)
  const accounts = useAccountStore(s => s.accounts)
  const recurring = useRecurringStore(s => s.recurring)
  const ignoredList = useRegroupIgnored()

  const [scanned, setScanned] = useState(false)
  const [pickedRaw, setPicked] = useState<Set<string>>(new Set())
  const [fixing, setFixing] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  /* Tarama sonucu saklanmaz, canlı veriden türetilir: store Dexie'den yüklenmeden
     "Tara"ya basılırsa eskiden boş sonuç donup kalıyordu ("aday bulunamadı").
     Böylece veri gelince liste kendiliğinden dolar, onarımdan sonra da düzelen
     gruplar listeden kendiliğinden çıkar. */
  const raw: RegroupScan | null = useMemo(
    () => (scanned && ready ? findInstallmentRegroups(transactions, accounts, recurring, { ignored: new Set(ignoredList) }) : null),
    [scanned, ready, transactions, accounts, recurring, ignoredList],
  )
  // "Sorun değil" denmiş adaylar ve elle kontrol satırları listeden düşer
  const np = useNotProblem('tek-cekim')
  const scan = useMemo(
    () => raw && { ...raw, candidates: np.visible(raw.candidates, c => c.key), manual: np.visible(raw.manual, m => m.key) },
    [raw, np],
  )

  // Seçildikten sonra gizlenen aday onarıma girmez
  const picked = useMemo(
    () => new Set((scan?.candidates ?? []).map(c => c.key).filter(k => pickedRaw.has(k))),
    [scan, pickedRaw],
  )

  const allPicked = !!scan && scan.candidates.length > 0 && picked.size === scan.candidates.length

  const totalRows = useMemo(
    () => (scan?.candidates ?? []).filter(c => picked.has(c.key)).reduce((s, c) => s + c.txs.length, 0),
    [scan, picked],
  )

  function handleScan() {
    setDone(null)
    setPicked(new Set())
    setScanned(true)
  }
  useScanAll(handleScan)

  function toggle(key: string) {
    setPicked(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function handleFix() {
    setFixing(true)
    try {
      setDone(await regroup([...picked]))
      setPicked(new Set())
    } catch (err) {
      console.error('[settings:installment-regroup]', err)
    } finally {
      setFixing(false)
    }
  }

  const status = scanStatus(scanned && !!scan, scan?.candidates.length ?? 0, done)

  return (
    <SettingRow
      testId="installment-regroup"
      icon={IC.link}
      title="Tek çekim girilmiş taksitler"
      short="Aynı alımın taksitlerini bağlar"
      long={<>
        Bazı bankalar “dönem içi işlemler” listesine taksit bilgisi yazmaz; o ayın taksiti tek çekim olarak
        girilir ve aynı alımın taksitleri birbirine bağlanmaz. Aynı kartta, aynı işyerinden, aynı tutarda,
        birer ay arayla tekrar eden harcamalar aday olarak listelenir. Tutar ve tarih değişmez, yalnız taksit
        bağı kurulur. <span className="text-foreground font-medium">Her ay aynı tutarda gelen abonelikler de
        aynı desene uyar</span> — bu yüzden hiçbiri işaretli gelmez, onaracaklarını sen seç. “Abonelik”
        etiketli işyerleri, bilinen abonelik servisleri ve 12 aydan uzun süren aylık ödemeler önerilmez.
        Taksit olmayan bir öneriyi “Taksit değil” ile bütün cihazlarında kalıcı olarak listeden çıkarabilirsin.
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
          {done} alım taksitli hale getirildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
        </div>
      )}

      {scanned && !ready && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">Veriler yükleniyor…</div>
      )}

      {scan && (
        <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
          {scan.candidates.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              Aday bulunamadı — {scan.scope.cards === 0
                ? 'kredi kartı türünde hesabın yok. Hesabı düzenleyip türünü “Kredi Kartı” yaparsan burada taranır.'
                : `${scan.scope.cards} kredi kartındaki ${scan.scope.rows} tek çekim harcama tarandı, bu desene uyan yok.`}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setPicked(allPicked ? new Set() : new Set(scan.candidates.map(c => c.key)))}
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline cursor-pointer"
                >
                  {allPicked ? 'Seçimi kaldır' : `Tümünü seç (${scan.candidates.length})`}
                </button>
                <Button size="sm" onClick={handleFix} loading={fixing} disabled={picked.size === 0} className="flex-shrink-0 rounded-xl">
                  {picked.size ? `Onar (${picked.size})` : 'Onar'}
                </Button>
              </div>
              {picked.size > 0 && (
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{picked.size} alım</span> ({totalRows} kayıt) taksitli hale getirilecek.
                </div>
              )}
              <ul className="max-h-72 overflow-y-auto flex flex-col gap-2 text-xs">
                {scan.candidates.map(c => (
                  <li key={c.key} className="flex items-start gap-2">
                    <label className="flex-1 min-w-0 flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={picked.has(c.key)}
                        onChange={() => toggle(c.key)}
                        className="mt-0.5 size-4 shrink-0 accent-primary cursor-pointer"
                      />
                      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                        <span className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                          <span className="truncate font-medium basis-full sm:basis-0 flex-1 min-w-0">{c.description}</span>
                          <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                            {c.txs.length} × {formatCurrency(c.amount, c.currency)} = <span className="text-foreground">{formatCurrency(c.total, c.currency)}</span>
                          </span>
                        </span>
                        <span className="text-muted-foreground truncate">
                          {c.accountName} · {c.txs.map(t => fmtDay(t.date)).join(' → ')}
                        </span>
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        ignoreRegroup(c.ignoreKey)
                        setPicked(prev => { const next = new Set(prev); next.delete(c.key); return next })
                      }}
                      title="Bu işyerinin bu karttaki ödemelerini bir daha önerme"
                      className="flex-shrink-0 h-7 px-2 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Taksit değil
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {ignoredList.length > 0 && (
            <div className="text-xs text-muted-foreground">
              {ignoredList.length} işyeri “taksit değil” diye gizli.{' '}
              <button type="button" onClick={clearRegroupIgnored} className="font-medium text-primary underline-offset-2 hover:underline cursor-pointer">
                Yeniden göster
              </button>
            </div>
          )}
          {scan.manual.length > 0 && (
            <div className="text-xs text-muted-foreground border-t border-border pt-2">
              <span className="font-semibold text-foreground">{scan.manual.length} kayıt</span> otomatik onarılmaz; elle kontrol et:
              <ul className="mt-1 flex flex-col gap-0.5">
                {scan.manual.map(m => (
                  <li key={m.key} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                    <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">· {m.description} — {m.accountName} · {m.why}</span>
                    <NotProblemButton check="tek-cekim" itemKey={m.key} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <NotProblemNote check="tek-cekim" keys={raw ? [...raw.candidates, ...raw.manual].map(c => c.key) : []} />
        </div>
      )}
    </SettingRow>
  )
}
