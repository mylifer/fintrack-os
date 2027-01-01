'use client'

import type { ReactNode } from 'react'
import { useMounted } from '@/lib/hooks/useMounted'

/** Bugüne bağlı kısa etiket ("Ocak 2027"). Sayfa yayın sırasında hazırlanır: ay
 *  değişince sunucudan eski ayın adı geliyordu, tarayıcı uyuşmazlık yüzünden
 *  sayfayı baştan çiziyordu (1 Oca 2027). Sunucunun yazısı yalnız yer tutar,
 *  görünmez; doğrusu tarayıcıda yazılır. key: eski metin DOM'da kalmasın. */
export function BrowserDate({ children }: { children: ReactNode }) {
  const mounted = useMounted()
  return <span key={mounted ? 'browser' : 'server'} className={mounted ? undefined : 'invisible'} suppressHydrationWarning>{children}</span>
}
