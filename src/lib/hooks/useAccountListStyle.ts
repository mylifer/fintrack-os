'use client'

import { useCallback, useSyncExternalStore } from 'react'
import type { TxTableStyle } from '@/components/transactions/TransactionList'

/* ── Hesap detayı liste stili ─────────────────────────────────────────────────
   "Ekstre" (banka ekstresi düzeni) ya da "Liste" (iki satırlı liste). Seçim bu
   tarayıcıda hatırlanır; sunucu render'ında ve ilk açılışta "Ekstre". */

const KEY = 'fintrack:accountListStyle'
const EVENT = 'fintrack:accountListStyle'
type Style = Exclude<TxTableStyle, 'ledger'>

function read(): Style {
  try { return window.localStorage.getItem(KEY) === 'twoLine' ? 'twoLine' : 'statement' } catch { return 'statement' }
}
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}

export function useAccountListStyle(): [Style, (s: Style) => void] {
  const style = useSyncExternalStore(subscribe, read, () => 'statement' as Style)
  const set = useCallback((s: Style) => {
    try { window.localStorage.setItem(KEY, s) } catch { /* gizli pencere: yalnız bu oturum */ }
    window.dispatchEvent(new Event(EVENT))
  }, [])
  return [style, set]
}
