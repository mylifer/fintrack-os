'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccountStore, useCategoryStore, usePeopleStore, useTransactionStore, useWorkspaceStore } from '@/store'
import { useRulesStore } from '@/store/rules.store'
import { isOrbitApp, orbitFiles, postToOrbit, type OrbitPayload } from '@/lib/orbit-bridge'

/** iPhone uygulamasının "Paylaş" ile verdiği dosyalar (bkz. lib/orbit-bridge.ts).
 *  Kayıtlar yüklenmeden dosya istenmez: karşılaştırma boş listeyle yapılırsa
 *  sistemde olan harcamalar "yeni" görünür. */
export function useOrbitInbox() {
  const [pack, setPack] = useState<{ id: string; files: File[] } | null>(null)
  const seen = useRef(new Set<string>())

  const ws   = useWorkspaceStore(s => s.ready)
  const acc  = useAccountStore(s => s.ready)
  const tx   = useTransactionStore(s => s.ready)
  const cat  = useCategoryStore(s => s.ready)
  const ppl  = usePeopleStore(s => s.ready)
  const rule = useRulesStore(s => s.ready)
  const ready = ws && acc && tx && cat && ppl && rule

  useEffect(() => {
    if (!isOrbitApp()) return
    // Uygulamanın kendi menüsü var: sitenin alt menüsü gizlenir (globals.css)
    document.documentElement.setAttribute('data-orbit-app', '')
    window.__orbitImport = (p: OrbitPayload) => {
      if (seen.current.has(p.id)) return true
      seen.current.add(p.id)
      void (async () => {
        // iPhone'da hangi alan açıksa ekstre o alana yüklenir
        const { workspaces, activeId, setActive } = useWorkspaceStore.getState()
        if (p.workspaceId && p.workspaceId !== activeId && workspaces.some(w => w.id === p.workspaceId)) {
          await setActive(p.workspaceId).catch(err => console.error('[orbit:workspace]', err))
        }
        setPack({ id: p.id, files: orbitFiles(p) })
      })()
      return true
    }
    return () => { delete window.__orbitImport }
  }, [])

  useEffect(() => { if (ready && isOrbitApp()) postToOrbit('ready') }, [ready])

  const done = useCallback((id: string) => {
    setPack(p => (p?.id === id ? null : p))
    postToOrbit('opened', id)
  }, [])

  return { pack: ready ? pack : null, done }
}
