/* Türkçe küçük harf: toLocaleLowerCase('tr-TR') ile aynı sonuç, ama çok daha
   hızlı. Yerel ayarlı dönüşüm her çağrıda pahalı; aramada 25 bin işlemin
   açıklaması her harfte yeniden çevriliyordu (Ara 2026 hız ölçümü). Türkçeye
   özgü kurallar yalnız İ → i ve I → ı; gerisi standart toLowerCase. */
const SPECIAL = /[Iİ]/

export function trLower(s: string): string {
  if (!SPECIAL.test(s)) return s.toLowerCase()
  return s.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase()
}
