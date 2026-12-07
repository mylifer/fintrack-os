'use client'

import { useEffect, useState } from 'react'

/* Yeni sürüm yayına çıkınca açık uygulamayı tazeler.
   Telefonda ana ekrana eklenen uygulama arka planda günlerce canlı kalır ve
   eski kodu çalıştırmaya devam eder; kullanıcı "değişiklik telefona gelmedi"
   diye gördü (7 Ara 2026). Bu yüzden:
   - Uygulama arka plandan öne gelince sürüm sorulur; yeniyse sayfa hemen
     yenilenir (kullanıcı o an bir şey yazmıyordur).
   - Ekran açıkken de 5 dakikada bir sorulur; yeni sürüm varsa yazılanı
     kaybetmemek için kendiliğinden yenilenmez, alt tarafta "Yenile" çıkar. */
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev'
const POLL_MS = 5 * 60 * 1000

async function latestBuild(): Promise<string | null> {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' })
    if (!res.ok) return null
    const { id } = (await res.json()) as { id?: string }
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

export function UpdateWatcher() {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || BUILD === 'dev') return
    let stopped = false
    let newer: string | null = null
    const isNew = async () => {
      const id = await latestBuild()
      newer = id && id !== 'dev' && id !== BUILD ? id : null
      return !!newer
    }
    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || !(await isNew())) return
      // Aynı sürüm için tek deneme: yenileme yine eski kodu getirirse
      // (ör. ara bellek) döngüye girmez, "Yenile" düğmesi gösterilir.
      const key = 'ft-reloaded-for'
      if (sessionStorage.getItem(key) === newer) { setReady(true); return }
      sessionStorage.setItem(key, newer!)
      location.reload()
    }
    const timer = setInterval(async () => {
      if (document.visibilityState === 'visible' && !stopped && (await isNew())) setReady(true)
    }, POLL_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onVisible)
    void onVisible()
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onVisible)
    }
  }, [])

  if (!ready) return null
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-[100] mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl bg-foreground px-4 py-3 text-sm text-background shadow-lg md:bottom-6"
    >
      <span>Uygulamanın yeni sürümü hazır.</span>
      <button type="button" onClick={() => location.reload()} className="rounded-lg bg-background px-3 py-1.5 text-sm font-medium text-foreground">
        Yenile
      </button>
    </div>
  )
}
