'use client'

import { useSettingsStore } from '@/store/settings.store'

/** "Son işlemler"de gelecek tarihli (planlı) işlemleri gösteren kutu.
 *  Varsayılan kapalı; seçim cihazda saklanır (settings.recentShowFuture). */
export function RecentFutureToggle() {
  const checked = useSettingsStore(s => s.recentShowFuture)
  const set = useSettingsStore(s => s.setRecentShowFuture)
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none whitespace-nowrap">
      <input
        type="checkbox"
        checked={checked}
        onChange={e => set(e.target.checked)}
        className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
      />
      <span className="text-xs font-medium text-muted-foreground">Gelecek işlemler</span>
    </label>
  )
}
