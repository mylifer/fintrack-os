'use client'

import { Sidebar }      from '@/components/layout/Sidebar'
import { MobileNav }    from '@/components/layout/MobileNav'
import { MobileTopBar } from '@/components/layout/MobileTopBar'
import { AllWorkspacesBanner } from '@/components/layout/AllWorkspacesBanner'
import { DataProvider } from '@/components/layout/DataProvider'
import dynamic from 'next/dynamic'
import { UndoToaster } from '@/components/layout/UndoToaster'
import { SyncStatusBanner } from '@/components/layout/SyncStatusBanner'
import { useUIStore } from '@/store'
import { AppLockGate } from '@/components/layout/AppLockGate'
import { PrivacyProvider } from '@/components/layout/PrivacyToggle'
import { PrintSupport } from '@/components/layout/PrintSupport'
import { CommandPalette } from '@/components/layout/command-palette/CommandPalette'
import { DataHealthWatcher } from '@/lib/data-health/useDataHealth'

// Pencereler yalnız açılınca yüklenir: işlem formu ağacı (~30 KB gz) ve
// iade/mutabakat pencereleri her sayfanın açılış paketinden çıktı.
const TransactionFormModal  = dynamic(() => import('@/components/transactions/TransactionFormModal').then(m => m.TransactionFormModal), { ssr: false })
const RefundModal           = dynamic(() => import('@/components/transactions/RefundModal').then(m => m.RefundModal), { ssr: false })
const ReconcileBalanceModal = dynamic(() => import('@/components/accounts/ReconcileBalanceModal').then(m => m.ReconcileBalanceModal), { ssr: false })
const ReconcileReviewModal  = dynamic(() => import('@/components/accounts/ReconcileReviewModal').then(m => m.ReconcileReviewModal), { ssr: false })

export default function MainLayout({ children }: { children: React.ReactNode }) {
  // Atomic selectors — avoid re-rendering the layout on unrelated UI changes
  // (period/filter/sidebar). Each modal is conditionally mounted and keyed by
  // its target so every open is a fresh instance (state resets for free).
  const modal        = useUIStore(s => s.modal)
  const modalPayload = useUIStore(s => s.modalPayload)

  return (
    <DataProvider>
      <AppLockGate>
      <PrivacyProvider>
      <div className="flex min-h-screen bg-background">
        {/* iOS standalone: durum çubuğu şeridi. Sticky başlıklar güvenli alanın
            altına yapışır (top-[var(--safe-top)]); bu şerit de üstte kalan
            boşluğu sayfa zeminiyle doldurur, yoksa kayan içerik saatin
            arkasından görünür. Masaüstünde yüksekliği 0. */}
        <div aria-hidden className="lg:hidden print:hidden fixed top-0 left-0 right-0 z-40 h-[var(--safe-top)] bg-background" />
        <Sidebar />
        {/* data-content-area: grafik tooltip'leri kenar çubuğunun altına girmesin diye sınır (useKeepInViewport) */}
        <div data-content-area className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-0">
          <MobileTopBar />
          <AllWorkspacesBanner />
          {children}
        </div>
        <MobileNav />
        {(modal === 'add-transaction' || modal === 'edit-transaction'
          || modal === 'add-recurring' || modal === 'edit-recurring') && (
          <TransactionFormModal key={`${modal}-${modalPayload?.id ?? 'new'}`} />
        )}
        {modal === 'refund-transaction' && (
          <RefundModal key={modalPayload?.id ?? 'new'} />
        )}
        {modal === 'reconcile-balance' && (
          <ReconcileBalanceModal key={modalPayload?.id ?? 'new'} />
        )}
        {modal === 'reconcile-review' && (
          <ReconcileReviewModal key={modalPayload?.id ?? 'new'} />
        )}
        <UndoToaster />
        <SyncStatusBanner />
        <PrintSupport />
        <CommandPalette />
        <DataHealthWatcher />
      </div>
      </PrivacyProvider>
      </AppLockGate>
    </DataProvider>
  )
}
