'use client'

import { createContext, useContext, useEffect, useRef } from 'react'

/* ── Veri sağlığı: "Tümünü tara" ─────────────────────────────────────────
   Her onarım bileşeni kendi "Tara" düğmesini korur. Ayarlar sayfası bu
   bağlamdaki sayacı artırınca hepsi aynı anda kendi taramasını çalıştırır ve
   sonucunu yerinde gösterir. Tarama hiçbir şeyi yazmaz; onarım yine her
   bileşenin kendi "Onar" düğmesiyle (geri alınabilir) yapılır. */

export const ScanAllContext = createContext(0)

/** Sayaç her arttığında verilen taramayı (en güncel hâliyle) çalıştırır. */
export function useScanAll(scan: () => void | Promise<void>) {
  const tick = useContext(ScanAllContext)
  const latest = useRef(scan)
  const seen = useRef(tick)
  useEffect(() => { latest.current = scan })
  useEffect(() => {
    if (tick === seen.current) return
    seen.current = tick
    void latest.current()
  }, [tick])
}
