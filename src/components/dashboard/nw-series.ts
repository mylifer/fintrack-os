import { toTodayMoney } from '@/lib/inflation'
import type { NWDataPoint, NWTxItem } from './_NetWorthChart'

/* Net varlık ve hesap bakiyesi grafiklerinin ortak nokta üretimi: tarih
   etiketleri (seyreltilmiş), tooltip başlığı ve "bugünün parasıyla" değeri. */

/* Tek seferlik tarih biçimleyicileri: toLocaleDateString her çağrıda yeni bir
   Intl.DateTimeFormat kurar; 5 yıllık günlük seride (~1800 nokta) ana sayfa
   açılışını ~0,7 sn donduruyordu (Ara 2026 hız ölçümü). */
const FMT_FULL  = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
const FMT_DAY   = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' })
const FMT_MONTH = new Intl.DateTimeFormat('tr-TR', { month: 'short' })

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export interface SeriesDay { date: string; value: number; delta: number; items: NWTxItem[] }

/** Günlük seriden grafik noktaları. `real`: enflasyondan arındırılmış değer
 *  eklensin mi (yalnız TL tutarlar için anlamlı). */
export function buildChartPoints(window: SeriesDay[], real: boolean): NWDataPoint[] {
  // X ekseni dataKey'i benzersiz `date`; `label` yalnızca tick metni. Boş
  // etiketli günler tick'lenmez — seyreltme burada yapılır ve en fazla ~8
  // etiket kalır (uzun aralıklarda ay etiketleri üst üste binmesin).
  const monthLabels = window.length > 40
  const withYear    = window.length > 366

  const data = window.map((p): NWDataPoint => {
    const r = real ? toTodayMoney(p.value, p.date) : null
    return {
      date:      p.date,
      label:     '',
      fullLabel: FMT_FULL.format(parseLocalDate(p.date)),
      netWorth:  p.value,
      // Enflasyondan arındırılmış ("bugünün parasıyla") değer — TÜFE verisi
      // öncesindeki günlerde yok (çizgi orada başlamaz)
      real:      r === null ? undefined : Math.round(r * 100) / 100,
      delta:     p.delta,
      items:     p.items,
    }
  })

  if (!monthLabels) {
    // ≤40 nokta: her step. güne "12 Tem"
    const step = Math.max(1, Math.ceil(data.length / 8))
    for (let i = 0; i < data.length; i += step) {
      data[i].label = FMT_DAY.format(parseLocalDate(data[i].date))
    }
  } else {
    // >40 nokta: ay başları; ay sayısı 8'i aşarsa her step. ay
    const monthStarts: number[] = []
    let seenMonth = ''
    data.forEach((p, i) => {
      const mk = p.date.slice(0, 7)
      if (mk !== seenMonth) { seenMonth = mk; monthStarts.push(i) }
    })
    const step = Math.max(1, Math.ceil(monthStarts.length / 8))
    for (let j = 0; j < monthStarts.length; j += step) {
      const i = monthStarts[j]
      data[i].label = FMT_MONTH.format(parseLocalDate(data[i].date))
        + (withYear ? ` '${data[i].date.slice(2, 4)}` : '')
    }
  }
  return data
}
