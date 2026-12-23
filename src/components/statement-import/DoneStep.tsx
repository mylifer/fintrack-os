'use client'

import Link from 'next/link'
import { IconCircleCheck, IconArrowBackUp } from '@tabler/icons-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { useTransactionStore } from '@/store'
import { cn } from '@/lib/utils'
import { formatDate } from '@/lib/utils/date'
import { type ParsedStatement } from '@/lib/statement-import/statement'
import { bankDiff } from '@/lib/statement-import/bank-diff'
import { StatementDiffExplainer } from './StatementDiffExplainer'
import type { ReactNode } from 'react'
import type { Account } from '@/types'
import { type ArchiveState, type DoneState } from './import-helpers'

/** Onay sonrası ekran: ne yazıldı, fark kaldıysa nedenleri, belge arşivi, geri alma. */
export function DoneStep({ done, statement, account, archive, undoing, onUndo, onRetryArchive, onReset, nextButton }: {
  done: DoneState
  statement: ParsedStatement | null
  account: Account | undefined
  archive: ArchiveState | null
  undoing: boolean
  onUndo: () => void
  onRetryArchive: () => void
  onReset: () => void
  nextButton: ReactNode
}) {
  const transactions = useTransactionStore(s => s.transactions)
  // Onaydan sonra kayıtlar store'da: kıyas doğrudan güncel kayıtlarla yapılır
  const doneDiff = !done.undone && statement ? bankDiff(statement, account, transactions, 0) : null
  // Fark nedenleriyle açılır (StatementDiffExplainer); düzeltildikçe kendisi günceller
  const explain = !done.undone && statement && account && doneDiff && doneDiff.diff !== 0
  return (
    <div className={cn('mx-auto w-full flex flex-col items-center gap-5 py-10 text-center', explain ? 'max-w-2xl' : 'max-w-lg')}>
      {done.undone ? <IconArrowBackUp className="size-12 text-muted-foreground" /> : <IconCircleCheck className="size-12 text-green-600" />}
      <div>
        <div className="text-base font-semibold">{done.undone ? 'Yükleme geri alındı' : 'Ekstre işlendi'}</div>
        <div className="text-sm text-muted-foreground mt-1 tabular-nums">
          {done.undone
            ? (archive?.state === 'saved'
                // Belge arşivi geri alınmaz: belge buluttadır ve aynı ekstrenin daha önce
                // arşivlenmiş belgesi olabilir; kendiliğinden silmek güvenli değil
                ? 'Kayıtlar, borçlar ve kartın ekstre tarihleri geri alındı. Ekstrenin aslı hesabın belge arşivinde kaldı; istemiyorsan hesabın Belgeler bölümünden silebilirsin.'
                : 'Bütün değişiklikler geri alındı.')
            : <>{done.created} kayıt eklendi{done.people ? `, ${done.people} yeni alıcı` : ''}{done.deleted ? `, ${done.deleted} kayıt silindi` : ''}{done.patched ? `, ${done.patched} kayıt güncellendi (onay / karşı taraf adı)` : ''}{done.calendar ? '; kartın ekstre tarihleri güncellendi' : ''}.</>}
        </div>
      </div>
      {!done.undone && done.stamped && (
        <div data-testid="statement-auto-stamp" className="text-sm text-green-600">
          Bakiye bankayla kuruşu kuruşuna tuttu; {formatDate(done.stamped, 'd MMMM')} için mutabakat kaydı eklendi.
        </div>
      )}
      {explain && <div className="w-full"><StatementDiffExplainer statement={statement} account={account} /></div>}
      {!done.undone && archive && (
        <div data-testid="statement-archive-status" className={`text-sm ${archive.state === 'failed' ? 'text-destructive' : archive.state === 'saving' || archive.state === 'none' ? 'text-muted-foreground' : 'text-green-600'}`}>
          {archive.state === 'saving' && 'Ekstrenin aslı hesabın belge arşivine kaydediliyor…'}
          {archive.state === 'saved' && 'Ekstrenin aslı hesabın belge arşivine kaydedildi.'}
          {archive.state === 'duplicate' && 'Ekstrenin aslı zaten hesabın belge arşivindeydi.'}
          {archive.state === 'none' && 'Ekstrenin aslı bu cihazda yok. Arşive eklemek için ekstrenin işlemlerinden "Asıl belgeyi ekle"yi kullan.'}
          {archive.state === 'failed' && (
            <>
              Ekstrenin aslı arşive kaydedilemedi: {archive.text}{' '}
              {statement && done.accountId && (
                <button type="button" className="underline font-medium" onClick={onRetryArchive}>Tekrar dene</button>
              )}
            </>
          )}
        </div>
      )}
      <div className="flex gap-2 flex-wrap justify-center">
        {!done.undone && <Button variant="secondary" onClick={onUndo} loading={undoing} className="rounded-xl">Geri al</Button>}
        {nextButton}
        <Button variant="outline" onClick={onReset} className="rounded-xl">Başka ekstre yükle</Button>
        {!done.undone && done.draftId && (
          <Link href={`/ekstre-yukle/yuklenenler?ekstre=${done.draftId}`} className={buttonVariants({ variant: 'outline', className: 'rounded-xl' })}>Ekstrenin işlemleri</Link>
        )}
        {account && <Link href={`/accounts/${account.id}`} className={buttonVariants({ className: 'rounded-xl' })}>{account.name}</Link>}
      </div>
    </div>
  )
}
