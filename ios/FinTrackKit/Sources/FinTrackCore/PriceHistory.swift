import Foundation

/* ── Geçmiş fiyat serileri — web src/lib/utils/price-history.ts ──────────────
   Net varlık grafiği varlıkları GÜNÜN fiyatıyla değerler. Kurallar web ile aynı:
   • Seride tarihten önceki son nokta; seri o tarihte başlamamışsa ilk nokta.
   • Altın türleri tek GOLD (gram) serisinden gram çarpanıyla.
   • Oran ankrajı: seri bugünkü canlı fiyata oturacak şekilde ölçeklenir.
   • Serisi olmayan varlık canlı fiyatına düşer.
─────────────────────────────────────────────────────────────────────────── */

public struct PricePoint: Hashable, Codable, Sendable {
    public let date: String
    public let price: Double
    public init(date: String, price: Double) { self.date = date; self.price = price }
}

public enum PriceHistory {
    /// Varlığın seri anahtarı (web seriesKeyOf): TEFAS:<kod>, MARKET:<varlık>, GOLD, USD/EUR/GBP
    public static func seriesKey(_ asset: String) -> String {
        switch Asset.kind(asset) {
        case .fund: "TEFAS:\(Asset.code(asset))"
        case .stock, .crypto: "MARKET:\(asset)"
        case .gold: "GOLD"
        case .currency: asset
        }
    }

    /// Seride `date` gününde geçerli ham fiyat (ikili arama; noktalar tarih sıralı)
    static func rawPrice(_ points: [PricePoint], _ date: String) -> Double {
        var lo = 0, hi = points.count - 1, found = -1
        while lo <= hi {
            let mid = (lo + hi) / 2
            if points[mid].date <= date { found = mid; lo = mid + 1 } else { hi = mid - 1 }
        }
        return points[max(found, 0)].price
    }

    /// `(varlık, gün) → fiyat` çözücüsü (web makePriceAt)
    public static func resolver(histories: [String: [PricePoint]], live: @escaping (String) -> Double) -> (String, String) -> Double {
        var cache: [String: (points: [PricePoint]?, mult: Double, scale: Double, live: Double)] = [:]
        return { asset, date in
            let e: (points: [PricePoint]?, mult: Double, scale: Double, live: Double)
            if let hit = cache[asset] {
                e = hit
            } else {
                let l = live(asset)
                let mult = asset.hasPrefix("GOLD") ? (Asset.goldGrams[asset] ?? 1) : 1
                let pts = histories[seriesKey(asset)].flatMap { $0.isEmpty ? nil : $0 }
                let histToday = (pts?.last?.price ?? 0) * mult
                let scale = l > 0 && histToday > 0 ? l / histToday : 1
                e = (pts, mult, scale, l)
                cache[asset] = e
            }
            guard let pts = e.points else { return e.live }
            return rawPrice(pts, date) * e.mult * e.scale
        }
    }
}

public extension PriceHistory {
    /// Seride `date` gününde geçerli değer (web valueOn); boş seride 0
    static func value(_ points: [PricePoint], on date: String) -> Double {
        points.isEmpty ? 0 : rawPrice(points, date)
    }
}
