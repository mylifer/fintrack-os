import Foundation

/// Ortak fiyat kaydı (migration 0036, web src/lib/price-snapshot.ts): web ve iOS
/// aynı dakikada AYNI fiyatı kullansın. Alanlar web PriceData ile birebir;
/// updatedAt milisaniye (Date.now()).
public struct PriceSnapshot: Codable, Hashable, Sendable {
    public var usdTry: Double
    public var eurTry: Double
    public var gbpTry: Double
    public var goldGramTry: Double
    public var goldQuarterTry: Double?
    public var goldHalfTry: Double?
    public var goldFullTry: Double?
    public var bilezikGramTry: Double?
    public var prevUsdTry: Double?
    public var prevEurTry: Double?
    public var prevGbpTry: Double?
    public var prevGoldGramTry: Double?
    public var prevGoldQuarterTry: Double?
    public var prevGoldHalfTry: Double?
    public var prevGoldFullTry: Double?
    public var prevBilezikGramTry: Double?
    public var updatedAt: Double?

    public init(_ b: PriceBook) {
        usdTry = b.usdTry; eurTry = b.eurTry; gbpTry = b.gbpTry; goldGramTry = b.goldGramTry
        goldQuarterTry = b.goldQuarterTry; goldHalfTry = b.goldHalfTry; goldFullTry = b.goldFullTry
        bilezikGramTry = b.bilezikGramTry
        prevUsdTry = b.prevUsdTry; prevEurTry = b.prevEurTry; prevGbpTry = b.prevGbpTry
        prevGoldGramTry = b.prevGoldGramTry; prevGoldQuarterTry = b.prevGoldQuarterTry
        prevGoldHalfTry = b.prevGoldHalfTry; prevGoldFullTry = b.prevGoldFullTry
        prevBilezikGramTry = b.prevBilezikGramTry
        updatedAt = (b.updatedAt ?? Date()).timeIntervalSince1970 * 1000
    }

    /// Kullanılabilir mi (bozuk kayıt öteki cihazı zehirlemesin)
    public var isValid: Bool {
        [usdTry, eurTry, gbpTry, goldGramTry].allSatisfy { $0.isFinite && $0 > 0 }
    }

    /// Temel fiyatları kayıttakilerle değiştirir; fon/hisse fiyatları (quotes) korunur.
    public func apply(to book: PriceBook) -> PriceBook {
        var b = book
        b.usdTry = usdTry; b.eurTry = eurTry; b.gbpTry = gbpTry; b.goldGramTry = goldGramTry
        b.goldQuarterTry = goldQuarterTry; b.goldHalfTry = goldHalfTry; b.goldFullTry = goldFullTry
        b.bilezikGramTry = bilezikGramTry
        b.prevUsdTry = prevUsdTry; b.prevEurTry = prevEurTry; b.prevGbpTry = prevGbpTry
        b.prevGoldGramTry = prevGoldGramTry; b.prevGoldQuarterTry = prevGoldQuarterTry
        b.prevGoldHalfTry = prevGoldHalfTry; b.prevGoldFullTry = prevGoldFullTry
        b.prevBilezikGramTry = prevBilezikGramTry
        if let ms = updatedAt, ms > 0 { b.updatedAt = Date(timeIntervalSince1970: ms / 1000) }
        return b
    }
}

/// Ortak kayda erişim (AppModel Supabase ile bağlar; demo/oturumsuzda nil).
public struct SharedPriceStore: Sendable {
    public var read: @Sendable () async -> PriceSnapshot?
    public var write: @Sendable (PriceSnapshot) async -> PriceSnapshot?
    public init(read: @escaping @Sendable () async -> PriceSnapshot?,
                write: @escaping @Sendable (PriceSnapshot) async -> PriceSnapshot?) {
        self.read = read; self.write = write
    }
}
