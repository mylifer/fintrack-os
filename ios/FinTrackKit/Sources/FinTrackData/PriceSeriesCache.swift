import Foundation
import FinTrackCore

/* ── Geçmiş fiyat serileri (cihazda) ─────────────────────────────────────────
   Web karşılığı: src/lib/price-history-cache.ts (#243).

   TEFAS, Yahoo ve kur CDN'i her istekte ağdan okunur. Kaynak kapalıyken
   (12 Ara 2026: TEFAS planlı bakımda) seri boş geliyor; net varlık grafiği
   düzleşiyor, dönem getirileri sıfırlanıyordu. Kesinleşmiş günlerin fiyatı
   bir daha değişmediği için her başarılı seri diske yazılır; kaynak düşerse
   saklanan seri kullanılır ve çağıran farkı bilmez.

   Her seri kendi anahtarında saklanır (TEFAS:AFA, MARKET:BIST:THYAO, …):
   paralel görevler aynı sözlüğü yazıp birbirini ezmesin. Biçim tarih → fiyat
   sözlüğü; okuma sırada döner.

   Kalıcı finansal kayıt DEĞİLDİR, yalnız önbellek: borsa/fon fiyatı herkese
   açık veri olduğu için kullanıcıya özel bir şey saklamaz.
──────────────────────────────────────────────────────────────────────────── */
public enum PriceSeriesCache {
    static let prefix = "fintrack.priceSeries.v1."

    /// Seri başına tavan (~11 yıl iş günü). Eski uçtan kırpılır.
    static let maxPoints = 4000

    private static let dateLength = 10

    /// Tarih "yyyy-MM-dd" ve fiyat pozitif/sonlu mu — bozuk kayıt sessizce atılır.
    private static func valid(_ date: String, _ price: Double) -> Bool {
        date.count == dateLength && DateUtil.parseDay(date) != nil && price.isFinite && price > 0
    }

    public static func read(_ key: String, store: UserDefaults = .standard) -> [PricePoint] {
        guard let data = store.data(forKey: prefix + key),
              let map = try? JSONDecoder().decode([String: Double].self, from: data) else { return [] }
        return map.filter { valid($0.key, $0.value) }
            .map { PricePoint(date: $0.key, price: $0.value) }
            .sorted { $0.date < $1.date }
    }

    /// Gelen noktaları saklı seriyle tarih bazında birleştirir (yeni gelen eskiyi ezer).
    public static func merge(_ key: String, _ points: [PricePoint], store: UserDefaults = .standard) {
        guard !points.isEmpty else { return }
        var map: [String: Double] = [:]
        if let data = store.data(forKey: prefix + key),
           let old = try? JSONDecoder().decode([String: Double].self, from: data) { map = old }
        for p in points where valid(p.date, p.price) { map[p.date] = p.price }
        if map.count > maxPoints {
            let keep = map.keys.sorted().suffix(maxPoints)
            map = map.filter { keep.contains($0.key) }
        }
        guard let data = try? JSONEncoder().encode(map) else { return }
        store.set(data, forKey: prefix + key)
    }

    /// Taze seri boş/yoksa saklanan seriyi `from` gününden itibaren döner.
    static func fallback(_ key: String, from: String, store: UserDefaults = .standard) -> [PricePoint] {
        read(key, store: store).filter { $0.date >= from }
    }
}
