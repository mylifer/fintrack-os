'use client'

import { useEffect, useState } from 'react'
import { HIST_CACHE_KEY, historiesFromCache, readHistCache, type PricePoint } from '@/lib/utils/price-history'
import { fetchPriceHistory } from '@/lib/price-history-cache'

/* Yabancı paralı hesapların kur geçmişi. Net varlık grafiği yalnız YATIRIM
   varlıklarının serisini çekiyor; dolar hesabı olup dolar yatırımı olmayan
   birinde USD serisi hiç önbelleğe girmiyordu. Bu kanca, istenen tarihi
   kapsayan seri yoksa onu çekip grafikle AYNI önbelleğe yazar.

   Önbellekte daha eski tarihten başlayan (grafiğin yazdığı) bir kayıt varsa
   ona dokunulmaz — kısa seriyle üzerine yazmak grafiği yeniden çekmeye
   zorlardı. Dönen değer önbellekteki TÜM seriler (yatırımlarınki dahil);
   yeni bir kur serisi düşünce yenilenir. */
export function useFxHistories(currencies: readonly string[], from: string | null): Record<string, PricePoint[]> {
  const [histories, setHistories] = useState(historiesFromCache)
  const key = [...new Set(currencies)].filter(c => c === 'USD' || c === 'EUR' || c === 'GBP').sort().join(',')

  useEffect(() => {
    if (!key || !from) return
    const ctrl = new AbortController()
    for (const cur of key.split(',')) {
      const entry = readHistCache()[cur]
      if (entry && entry.from <= from && entry.points.length) continue
      ;(async () => {
        try {
          const res = await fetchPriceHistory(`/api/prices/history?${new URLSearchParams({ asset: cur, from })}`, { signal: ctrl.signal })
          if (!res.ok) return
          const data: PricePoint[] = await res.json()
          if (ctrl.signal.aborted || !Array.isArray(data) || !data.length) return
          const cache = readHistCache()
          // Bu arada grafik daha uzun bir seri yazdıysa onu koru
          if (!(cache[cur] && cache[cur].from <= from)) {
            cache[cur] = { from, points: data }
            try { localStorage.setItem(HIST_CACHE_KEY, JSON.stringify(cache)) } catch { /* kota: önbelleksiz devam */ }
          }
          setHistories({ ...historiesFromCache(), [cur]: data })
        } catch { /* seri alınamazsa canlı kur kalır */ }
      })()
    }
    return () => ctrl.abort()
  }, [key, from])

  return histories
}
