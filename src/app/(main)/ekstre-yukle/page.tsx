'use client'

import { Suspense } from 'react'
import { Header } from '@/components/layout/Header'
import { StatementImport } from '@/components/statement-import/StatementImport'
import { useOrbitInbox } from '@/components/statement-import/useOrbitInbox'
import { EmptyState } from '@/components/ui/EmptyState'
import { useWorkspaceStore, selectAllWorkspaces } from '@/store'

export default function StatementImportPage() {
  // "Tüm alanlar" salt okunur: ekstre hangi alana yazılacağı belli olmalı
  const allWorkspaces = useWorkspaceStore(selectAllWorkspaces)
  // iPhone uygulamasından "Paylaş" ile gelen dosyalar. Burada durur ki birleşik
  // görünümde kullanıcı alan seçene kadar kaybolmasın.
  const { pack, done } = useOrbitInbox()
  return (
    <>
      <Header title="Ekstre Yükle" />
      <div className="p-4 sm:p-6 flex flex-col gap-4">
        {allWorkspaces ? (
          <EmptyState
            icon="⇪"
            title="Ekstre bir alana yüklenir"
            description="Tüm alanlar görünümü salt okunur. Ekstre yüklemek için alan menüsünden ekstrenin ait olduğu alanı seç."
          />
        ) : (
          /* ?taslak=<id> useSearchParams ile okunur — Suspense sınırı gerekir */
          <Suspense fallback={null}>
            <StatementImport incoming={pack} onIncomingRead={done} />
          </Suspense>
        )}
      </div>
    </>
  )
}
