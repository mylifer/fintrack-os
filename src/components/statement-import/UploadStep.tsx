'use client'

import Link from 'next/link'
import { useState } from 'react'
import { IconFileTypePdf, IconLoader2 } from '@tabler/icons-react'
import { formatDate } from '@/lib/utils/date'
import type { ReactNode, RefObject } from 'react'
import { type QueueItem } from './import-helpers'

/** Yükleme ekranı: dosya seçme/sürükleme, yarım kalanlar, hangi hesap hangi tarihe kadar yüklü. */
export function UploadStep({ reading, readingNote, fileRef, onFiles, nextDoc, nextButton, draftCount, committedCount, coverageList, notice, error }: {
  reading: boolean
  readingNote: string
  fileRef: RefObject<HTMLInputElement | null>
  onFiles: (files: File[]) => void
  /** Çoklu yüklemede sıradaki belge ve onu açan düğme */
  nextDoc: QueueItem | null
  nextButton: ReactNode
  draftCount: number
  committedCount: number
  coverageList: { id: string; name: string; through: string }[]
  notice: string
  error: string
}) {
  const [dragging, setDragging] = useState(false)
  return (
    <div className="max-w-2xl mx-auto w-full flex flex-col gap-4">
      <input ref={fileRef} type="file" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" multiple
        onChange={e => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; onFiles(fs) }} />
      <p className="text-sm text-muted-foreground leading-relaxed">
        Kredi kartı ekstresini ya da vadesiz hesap dökümünü (PDF, CSV ya da Excel) yükle. Her satır sistemdeki kayıtlarınla karşılaştırılır; neyin yeni, neyin zaten
        girilmiş olduğunu ve karar gereken satırları tek ekranda görürsün. Onaylamadan hiçbir şey kaydedilmez.
      </p>
      {!reading && nextDoc && (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3">
          <span className="min-w-0 break-all">Sırada: <span className="font-medium">{nextDoc.file.name}</span></span>
          {nextButton}
        </div>
      )}
      <div
        role="button" tabIndex={0}
        onClick={() => !reading && fileRef.current?.click()}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !reading) { e.preventDefault(); fileRef.current?.click() } }}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); onFiles([...(e.dataTransfer.files ?? [])]) }}
        className={`flex flex-col items-center justify-center gap-3 border-2 border-dashed rounded-2xl py-14 cursor-pointer transition-colors ${
          dragging ? 'border-primary bg-accent/40' : 'border-border hover:border-primary/50 hover:bg-accent/30'}`}
      >
        {reading
          ? <><IconLoader2 className="size-8 animate-spin text-muted-foreground" /><div className="text-sm font-medium">{readingNote || 'Ekstre okunuyor ve kayıtlarınla karşılaştırılıyor…'}</div></>
          : <>
              <IconFileTypePdf className="size-9 text-muted-foreground" stroke={1.5} />
              <div className="text-center">
                <div className="text-sm font-semibold">Ekstre PDF&apos;ini ya da ekran görüntüsünü seç</div>
                <div className="text-xs text-muted-foreground mt-1">veya buraya sürükle · birden çok belgeyi birlikte seçebilirsin</div>
              </div>
            </>}
      </div>
      <div className="rounded-xl bg-muted/40 px-4 py-3 text-xs text-muted-foreground leading-relaxed">
        <span className="font-semibold text-foreground">Desteklenen:</span> Garanti BBVA, QNB, Burgan (ON), Yapı Kredi, Odeabank ve Kuveyt Türk kredi kartı ekstresi;
        Garanti BBVA, QNB ve Odeabank dönem içi işlemler (PDF); Kuveyt Türk &quot;Dönem İçi Harcamalar&quot; ve Burgan (ON) &quot;Kart Hareketleri → Dönem İçi&quot; ekran görüntüsü
        (uzun listede aşağı kaydırarak aldığın ekran görüntülerini birlikte seç); Odeabank vadesiz hesap dökümü.
        Tanınmayan PDF ve CSV/Excel dökümlerinde sütunları bir kez eşlersin; aynı bankanın sonraki ekstresinde eşleme hatırlanır.
        <span className="font-semibold text-foreground">Yemeksepeti sipariş maili</span> (PDF): restoran adı, tutarı ve tarihi uyan harcamanın açıklamasına yazılır.
        Dosya yalnız bu tarayıcıda okunur, hiçbir sunucuya gönderilmez. Diğer bankalar örnekleri geldikçe eklenecek.
      </div>
      {draftCount > 0 && !reading && (
        <Link href="/ekstre-yukle/taslaklar" className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors">
          <span><span className="font-semibold tabular-nums">{draftCount}</span> yarım kalan ekstre var</span>
          <span className="text-primary font-medium">Devam et →</span>
        </Link>
      )}
      {committedCount > 0 && !reading && (
        <Link href="/ekstre-yukle/yuklenenler" className="rounded-xl border border-border bg-card px-4 py-3 text-sm flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors">
          <span><span className="font-semibold tabular-nums">{committedCount}</span> yüklenmiş ekstre</span>
          <span className="text-primary font-medium">İşlemleri gör →</span>
        </Link>
      )}
      {coverageList.length > 0 && !reading && (
        <div data-testid="coverage-list" className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="text-xs font-medium text-muted-foreground mb-2">
            Hangi hesap hangi tarihe kadar yüklü
          </div>
          <div className="divide-y divide-border">
            {coverageList.map(c => (
              <div key={c.id} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                <span className="text-foreground truncate">{c.name}</span>
                <span className="tabular-nums text-muted-foreground shrink-0">
                  {formatDate(c.through, 'd MMM yyyy')}&apos;a kadar
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {notice && <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">{notice}</div>}
      {error && <div className="text-xs text-destructive font-medium px-4 py-2.5 bg-destructive/10 rounded-xl">{error}</div>}
    </div>
  )
}
