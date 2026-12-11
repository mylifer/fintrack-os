import Foundation

/* ── Varlık grubu (Altın, Döviz, Fonlar …) — yalnız iOS ─────────────────────
   Yatırımlarda bir grubun (ör. tüm altın: gram, çeyrek, yarım …) toplamı:
   zaman içinde değer ve maliyet serisi, tür kırılımı ve altında gram karşılığı.
   Miktar ve maliyet modeli Portfolio.holdings ile aynı: sıralama (tarih,
   createdAt), ortalama maliyet; satış eldekinden fazlaysa 0'a kırpılır.
   Değer o günün fiyatıyla (PriceHistory.resolver), seri yoksa canlı fiyatla.
─────────────────────────────────────────────────────────────────────────── */

public enum InvestmentGroup {

    public struct Point: Hashable, Sendable {
        public var date: String
        /// Grubun o günkü toplam değeri (TL)
        public var value: Double
        /// Elde kalanın maliyeti (TL)
        public var cost: Double
        /// Varlık → o günkü değer (yığılmış alan için)
        public var byAsset: [String: Double]
    }

    /// Gruptaki varlıklar (canlı işlemlerden)
    public static func assets(_ txs: [InvestmentTransaction], kind: AssetKind) -> [String] {
        Array(Set(txs.filter { $0.isLive && Asset.kind($0.asset) == kind }.map(\.asset))).sorted()
    }

    /// Varlıkların ilk işleminin günü
    public static func firstDay(_ txs: [InvestmentTransaction], assets: Set<String>) -> String? {
        txs.filter { $0.isLive && assets.contains($0.asset) }.map { String($0.date.prefix(10)) }.min()
    }

    /// Gruptaki ilk işlemin günü
    public static func firstDay(_ txs: [InvestmentTransaction], kind: AssetKind) -> String? {
        txs.filter { $0.isLive && Asset.kind($0.asset) == kind }.map { String($0.date.prefix(10)) }.min()
    }

    /// `dates` günlerinde grubun değeri ve maliyeti.
    /// - Parameter priceAt: (varlık, gün) → birim fiyat (TL)
    public static func timeline(_ txs: [InvestmentTransaction], kind: AssetKind, dates: [String],
                                priceAt: (String, String) -> Double) -> [Point] {
        timeline(txs, assets: Set(assets(txs, kind: kind)), dates: dates, priceAt: priceAt)
    }

    /// Verilen varlıkların (tek varlık ya da grup) değer ve maliyet serisi.
    public static func timeline(_ txs: [InvestmentTransaction], assets: Set<String>, dates: [String],
                                priceAt: (String, String) -> Double) -> [Point] {
        let sorted = txs.filter { $0.isLive && assets.contains($0.asset) }
            .sorted { $0.date != $1.date ? $0.date < $1.date : $0.createdAt < $1.createdAt }
        var pos: [String: (qty: Double, cost: Double)] = [:]
        var i = 0
        var out: [Point] = []
        for d in dates.sorted() {
            while i < sorted.count, String(sorted[i].date.prefix(10)) <= d {
                let t = sorted[i]
                var p = pos[t.asset] ?? (0, 0)
                if t.type == "buy" {
                    p.cost += t.quantity * t.pricePerUnit
                    p.qty += t.quantity
                } else {
                    let avg = p.qty > 0 ? p.cost / p.qty : 0
                    p.qty = Swift.max(0, p.qty - t.quantity)
                    p.cost = p.qty * avg
                }
                pos[t.asset] = p
                i += 1
            }
            var by: [String: Double] = [:]
            var cost = 0.0
            for (a, p) in pos where p.qty > 0.000001 {
                by[a] = p.qty * priceAt(a, d)
                cost += p.cost
            }
            out.append(Point(date: d, value: Money.sum(Array(by.values)) { $0 }, cost: Money.toMajor(Money.toMinor(cost)),
                             byAsset: by))
        }
        return out
    }

    /// Altında toplam gram karşılığı (ziynetler gram çarpanıyla); altın dışında nil.
    public static func goldGrams(_ holdings: [Holding]) -> Double? {
        let gold = holdings.filter { $0.kind == .gold }
        guard !gold.isEmpty else { return nil }
        return gold.reduce(0) { $0 + $1.quantity * (Asset.goldGrams[$1.asset] ?? 1) }
    }

    /// Grafik günleri: 1 ay günlük, 3 ay iki günde bir, 1 yıl haftalık, tümü
    /// NetWorthHistory.allTimeDates (≤ 400 gün haftalık, üstü ay sonları).
    public enum Range: String, CaseIterable, Sendable {
        case month = "1A", quarter = "3A", year = "1Y", all = "Tümü"
    }

    public static func dates(_ range: Range, first: String?, today: String = DateUtil.today()) -> [String] {
        let back: Int, step: Int
        switch range {
        case .month: (back, step) = (30, 1)
        case .quarter: (back, step) = (91, 2)
        case .year: (back, step) = (365, 7)
        case .all: return NetWorthHistory.allTimeDates(first: first, today: today)
        }
        var start = TRHolidays.addDaysIso(today, -back)
        if let first, first > start { start = first }
        var out: [String] = []
        var d = start
        while d < today { out.append(d); d = TRHolidays.addDaysIso(d, step) }
        out.append(today)
        return out
    }
}
