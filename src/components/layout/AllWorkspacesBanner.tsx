'use client'

import { useState } from 'react'
import { useWorkspaceStore, selectAllWorkspaces } from '@/store'

/* "Tüm alanlar" birleşik görünümünün şeridi (kullanıcı seçimi D, 19 Ara 2026,
   docs/design/birlesik-rapor-demolar.html). Her sayfanın üstünde durur: kaç
   alanın birleştiğini, görünümün salt okunur olduğunu söyler ve tek dokunuşla
   önceki alana döndürür. */
export function AllWorkspacesBanner() {
  const all          = useWorkspaceStore(selectAllWorkspaces)
  const workspaces   = useWorkspaceStore(s => s.workspaces)
  const lastSingleId = useWorkspaceStore(s => s.lastSingleId)
  const setActive    = useWorkspaceStore(s => s.setActive)
  const [busy, setBusy] = useState(false)
  if (!all) return null

  const target = workspaces.find(w => w.id === lastSingleId)
    ?? workspaces.find(w => w.isDefault) ?? workspaces[0]

  async function back() {
    if (!target) return
    setBusy(true)
    try { await setActive(target.id) } finally { setBusy(false) }
  }

  return (
    <div
      role="status"
      className="print:hidden flex items-center gap-3 px-4 lg:px-6 py-2 bg-foreground text-background text-sm"
    >
      <span className="min-w-0 flex-1">
        <span className="font-semibold">Tüm alanlar</span>
        <span className="opacity-80"> · {workspaces.length} alan birleşik, salt okunur</span>
      </span>
      {target && (
        <button
          type="button"
          onClick={back}
          disabled={busy}
          className="flex-shrink-0 rounded-lg border border-background/40 px-3 h-9 lg:h-8 text-xs font-medium hover:bg-background/10 transition-colors disabled:opacity-60 max-w-[55%] truncate"
        >
          {busy ? 'Geçiliyor…' : `${target.name} alanına dön`}
        </button>
      )}
    </div>
  )
}
