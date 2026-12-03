'use client'

import { formatWhole } from '@/lib/utils/currency'

/* ── Net varlığın geçen aya göre değişimi ────────────────────────────────────
   Dört kenar çubuğu varyantı da aynı dili konuşur: yön oku + yüzde + tutar
   ("▼ %20,0 · −₺5.000"). Eskiden varyantlar yarım gösteriyordu — bazısı yalnız
   yüzde, bazısı yalnız tutar; "ne kadar eridi" sorusu ancak ikisi birlikteyken
   yanıtlanıyor.

   Karşılaştırma noktası GEÇEN AY SONUDUR (bkz. useSidebarData). Geçen ayki net
   varlık sıfırsa yüzde tanımsızdır; o zaman yalnız tutar yazılır. Tutarlar
   formatWhole'dan geçtiği için "tutarları gizle" kipinde maskelenir. */
export function NetWorthTrend({ amount, pct, className = 'text-[11px]' }: {
  amount: number
  /** null: geçen ay sıfırdı, oran tanımsız */
  pct: number | null
  className?: string
}) {
  // Değişim sıfırsa da satır basılır: hiçbir şey göstermemek "hesaplanmadı" gibi
  // okunuyordu (ör. bu ay hiç hareketi olmayan bir çalışma alanında şerit boş
  // kalıyordu). Yazı ince: küçük puntoda kalın rakamlar birbirine karışıyor.
  if (amount === 0) {
    return (
      <span className={`${className} font-normal tabular-nums whitespace-nowrap text-muted-foreground`} title="Geçen ay sonuna göre değişim">
        değişim yok
      </span>
    )
  }
  const up = amount > 0
  return (
    <span
      className={`${className} font-normal tabular-nums whitespace-nowrap ${up ? 'text-green-600 dark:text-green-500' : 'text-destructive'}`}
      title="Geçen ay sonuna göre değişim"
    >
      {up ? '▲' : '▼'}
      {pct !== null && ` %${Math.abs(pct).toFixed(1).replace('.', ',')} ·`}
      {' '}{up ? '+' : '−'}{formatWhole(Math.abs(amount))}
    </span>
  )
}
