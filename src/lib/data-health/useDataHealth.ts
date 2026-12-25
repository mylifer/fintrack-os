'use client'

import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import {
  useAccountStore, useDebtStore, useRecurringStore, useTransactionStore, useWorkspaceStore, selectActiveReadOnly,
} from '@/store'
import { useStatementDraftsStore } from '@/store/statement-drafts.store'
import { scanDataHealth, findingId, type HealthFinding } from './scan'
import { syncHealthDecisions, useHealthDismissed, useHealthIgnored, useRegroupIgnored } from './dismiss'

/* Arka plan taramasının sonucu (yalnız bellekte). DataHealthWatcher yazar;
   başlıktaki işaret ve menü rozeti okur. */

interface DataHealthState {
  findings: HealthFinding[]
  /** Son taramanın zamanı (ms); null = henüz taranmadı */
  scannedAt: number | null
}

export const useDataHealthStore = create<DataHealthState>(() => ({ findings: [], scannedAt: null }))

/** Veri değiştikten bu kadar sonra taranır: art arda yazmalar (ekstre onayı,
 *  eşitleme) tek taramada toplanır ve açılış boyaması beklemez. */
const DEBOUNCE_MS = 1500

/** Kararlar en sık bu aralıkla buluttan sorulur */
const SYNC_GAP_MS = 20_000

/** Ana yerleşimde bir kez kurulur; görünür bir şey çizmez. */
export function DataHealthWatcher() {
  const transactions = useTransactionStore(s => s.transactions)
  const txReady      = useTransactionStore(s => s.ready)
  const accounts     = useAccountStore(s => s.accounts)
  const recurring    = useRecurringStore(s => s.recurring)
  const debts        = useDebtStore(s => s.debts)
  const statements   = useStatementDraftsStore(s => s.drafts)
  const ignoredList  = useRegroupIgnored()
  const notProblems  = useHealthIgnored()

  // Başka cihazda verilen "sorun değil" kararları: açılışta ve uygulama öne gelince.
  // Kayıtlar yüklenmeden başlamaz: hesap değişimi temizliği (guardUserSwitch) ondan
  // önce biter, yoksa önceki hesabın kararları yeni hesaba gönderilirdi.
  useEffect(() => {
    if (!txReady) return
    let last = 0
    const sync = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < SYNC_GAP_MS) return
      last = Date.now()
      void syncHealthDecisions()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
    }
  }, [txReady])

  useEffect(() => {
    if (!txReady) return
    const id = setTimeout(() => {
      try {
        const findings = scanDataHealth({ transactions, accounts, recurring, debts, statements, regroupIgnored: new Set(ignoredList), ignored: new Set(notProblems) })
        useDataHealthStore.setState({ findings, scannedAt: Date.now() })
      } catch (err) {
        // Tarama asla uygulamayı bozmamalı: işaret yalnız görünmez kalır
        console.error('[data-health:scan]', err)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [transactions, txReady, accounts, recurring, debts, statements, ignoredList, notProblems])

  return null
}

export interface DataHealthSummary {
  /** Başlıkta gösterilecek (gizlenmemiş) bulgu sayısı */
  count: number
  /** Taramadaki bütün bulgular (gizlenenler dahil) */
  findings: HealthFinding[]
  /** Gizlenen ve hâlâ geçerli bulgu sayısı */
  hidden: number
}

export function useDataHealth(): DataHealthSummary {
  const findings  = useDataHealthStore(s => s.findings)
  const dismissed = useHealthDismissed()
  // Salt okunur alanda (Tüm alanlar, paylaşılan okuma) onarım yapılamaz
  const readOnly  = useWorkspaceStore(selectActiveReadOnly)
  return useMemo(() => {
    const hiddenSet = new Set(dismissed)
    const hidden = findings.filter(f => hiddenSet.has(findingId(f))).length
    return { count: readOnly ? 0 : findings.length - hidden, findings, hidden }
  }, [findings, dismissed, readOnly])
}

/* Başlıktaki işarete basınca Veri sağlığı "Tümünü tara" ile açılsın diye
   bir seferlik istek (sayfa geçişini aşar, yenilemede kaybolur). */
const SCAN_REQUEST = 'fintrack:health-scan-request'

export const HEALTH_SCAN_EVENT = 'fintrack:health-scan'

export function requestHealthScan() {
  try { sessionStorage.setItem(SCAN_REQUEST, '1') } catch { /* yok say */ }
  // Ayarlar zaten açıksa sayfa yeniden kurulmaz: olayla haber verilir
  window.dispatchEvent(new Event(HEALTH_SCAN_EVENT))
}

export function takeHealthScanRequest(): boolean {
  try {
    if (sessionStorage.getItem(SCAN_REQUEST) !== '1') return false
    sessionStorage.removeItem(SCAN_REQUEST)
    return true
  } catch {
    return false
  }
}
