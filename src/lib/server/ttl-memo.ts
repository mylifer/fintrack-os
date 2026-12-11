import { BoundedCache } from './bounded-cache'

/* Süreli, boyutu sınırlı söz (promise) önbelleği — yalnızca sunucu tarafı.

   TEFAS ve Yahoo geçmiş serileri her grafik açılışında dış servise gidiyordu;
   aynı fonu açan her istek aynı seriyi yeniden çekiyordu ve uygulama bu
   servislerce engellenme riski taşıyordu (hata taraması 10 Ara 2026, #12).
   Söz saklandığı için eşzamanlı aynı istekler tek dış çağrıda birleşir.
   Başarısız sonuç (null ya da hata) saklanmaz: geçici bir kesinti seriyi
   süre boyunca "veri yok" diye mühürlemesin. */
export function ttlMemo<T>(ttlMs: number, max: number, now: () => number = Date.now) {
  const cache = new BoundedCache<{ at: number; p: Promise<T | null> }>(max)
  return (key: string, load: () => Promise<T | null>): Promise<T | null> => {
    const hit = cache.get(key)
    if (hit && now() - hit.at < ttlMs) return hit.p
    const p = load().then(
      v => { if (v === null) drop(); return v },
      () => { drop(); return null },
    )
    const entry = { at: now(), p }
    const drop = () => { if (cache.get(key) === entry) cache.delete(key) }
    cache.set(key, entry)
    return p
  }
}
