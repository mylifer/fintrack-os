'use client'

import { useMemo } from 'react'
import { healthId, ignoreFindings, unignoreFindings, useHealthIgnored } from '@/lib/data-health/dismiss'

/* Veri sağlığı bulgularında "Sorun değil": bulgu listeden, onarımdan ve
   başlıktaki sayıdan kalıcı olarak çıkar (bütün cihazlarda). Kontrollerin hepsi
   aynı düğmeyi ve aynı "N bulgu gizli · Yeniden göster" satırını kullanır. */

/** Bir kontrolün "sorun değil" denmiş anahtarları ve süzme yardımcısı. */
export function useNotProblem(check: string) {
  const ignored = useHealthIgnored()
  return useMemo(() => {
    const set = new Set(ignored)
    const isIgnored = (key: string) => set.has(healthId(check, key))
    return {
      isIgnored,
      /** Gizlenmemiş olanlar */
      visible: <T,>(items: readonly T[], keyOf: (x: T) => string) => items.filter(x => !isIgnored(keyOf(x))),
      /** Bu taramada bulunup gizlenmiş olanların anahtarları */
      hiddenKeys: (keys: readonly string[]) => keys.filter(isIgnored),
    }
  }, [ignored, check])
}

const LINK = 'font-medium text-primary underline-offset-2 hover:underline cursor-pointer'

export function NotProblemButton({ check, itemKey }: { check: string; itemKey: string }) {
  return (
    <button
      type="button"
      onClick={() => ignoreFindings([healthId(check, itemKey)])}
      title="Bunu bir daha sorun olarak gösterme (bütün cihazlarında)"
      className="ml-auto flex-shrink-0 h-7 px-2 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
    >
      Sorun değil
    </button>
  )
}

/** Listenin altı: kalanların hepsini tek seferde işaretle, gizlenenleri geri getir.
 *  `keys` taramanın bulduğu BÜTÜN anahtarlardır (gizlenenler dahil). */
export function NotProblemNote({ check, keys }: { check: string; keys: readonly string[] }) {
  const { isIgnored } = useNotProblem(check)
  const hidden = keys.filter(isIgnored)
  const open = keys.filter(k => !isIgnored(k))
  if (hidden.length === 0 && open.length < 2) return null
  return (
    <div className="flex flex-col items-start gap-1 text-xs text-muted-foreground" data-testid="not-problem-note">
      {open.length > 1 && (
        <button type="button" onClick={() => ignoreFindings(open.map(k => healthId(check, k)))} className={LINK}>
          Hepsi sorun değil ({open.length})
        </button>
      )}
      {hidden.length > 0 && (
        <div>
          {hidden.length} bulgu “sorun değil” diye gizli.{' '}
          <button type="button" onClick={() => unignoreFindings(hidden.map(k => healthId(check, k)))} className={LINK}>
            Yeniden göster
          </button>
        </div>
      )}
    </div>
  )
}
