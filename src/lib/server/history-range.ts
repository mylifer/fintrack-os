/* Geçmiş fiyat isteğinin başlangıç tarihi (denetim #12).
   "from=0001-01-01" gibi bir istek, kırpılmadan önce yüz binlerce tarih
   üretiyordu (istek başına ~570 ms işlemci). 2000 öncesi reddedilir; daha
   yenisi döngüden ÖNCE en çok 4000 gün geriye çekilir (~11 yıl, uygulamanın
   gerçekçi geçmişi). */

export const MAX_HISTORY_DAYS = 4000
export const MIN_HISTORY_FROM = '2000-01-01'

/** Geçerli başlangıç tarihi; 2000 öncesi ya da takvimde olmayan tarih → null. */
export function clampHistoryFrom(from: string, now: Date = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from < MIN_HISTORY_FROM) return null
  const t = Date.parse(from + 'T00:00:00Z')
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== from) return null
  const floor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - MAX_HISTORY_DAYS * 86_400_000)
    .toISOString().slice(0, 10)
  return from < floor ? floor : from
}
