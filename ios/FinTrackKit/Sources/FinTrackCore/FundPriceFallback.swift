import Foundation

/* ── Fon / hisse fiyatı bulunamayınca — web fund-price-cloud.ts ve
   fund-price-fallback.ts (#245)

   TEFAS (ya da hisse kaynağı) cevap vermediğinde, cihazda da son fiyat yoksa
   varlık 0 TL / "Fiyat yok" görünüyordu (12 Ara 2026, Takasbank bakımı).
   1) Bulutta son fiyat (migration 0040, `fund_prices`): başarıyla alınan fiyat
      oraya yazılır, eksik kod oradan doldurulur. Tablo web ile ortak.
   2) Son çare: varlığın son alım/satım işleminin birim fiyatı. "trade" diye
      işaretlenir; saklanmaz, gerçek fiyat gelince ezilir, ekranda belirtilir.
─────────────────────────────────────────────────────────────────────────── */

public enum FundPriceFallback {
    /// Fiyat anahtarı: TEFAS fonu → kod ('ZBJ'), hisse/kripto → tam anahtar ('BIST:THYAO').
    /// Altın ve döviz için nil.
    public static func priceKey(_ asset: String) -> String? {
        switch Asset.kind(asset) {
        case .fund: Asset.code(asset)
        case .stock, .crypto: asset
        default: nil
        }
    }

    static func validCode(_ code: String) -> Bool {
        code.range(of: "^[A-Z0-9:._-]{1,40}$", options: .regularExpression) != nil
    }

    static func validDay(_ d: String) -> Bool {
        d.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil
    }

    /// Buluttan gelen kaydı doğrular (web parseFundPrice); yalnız bilinen alanlar.
    public static func parseCloud(code: String, data: JSONValue) -> PriceBook.Quote? {
        guard validCode(code), let o = data.object, let price = o.num("price"), price.isFinite, price > 0,
              let date = o.str("date"), validDay(date) else { return nil }
        let name = o.str("name").map { String($0.prefix(200)) } ?? code
        let prev = o.num("prevPrice").flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
        return PriceBook.Quote(name: name, price: price, prevPrice: prev, date: date)
    }

    /// Buluta yazılacak satırlar (put_fund_prices p_rows): geçersiz ve tahmini olanlar atılır.
    public static func cloudRows(_ quotes: [String: PriceBook.Quote]) -> JSONObject {
        var rows: JSONObject = [:]
        for (code, q) in quotes where !q.isEstimate && validCode(code) && q.price.isFinite && q.price > 0
            && validDay(String(q.date.prefix(10))) {
            var o: JSONObject = ["code": .string(code), "name": .string(String(q.name.prefix(200))),
                                 "price": .number(q.price), "date": .string(String(q.date.prefix(10)))]
            if let p = q.prevPrice, p.isFinite, p > 0 { o["prevPrice"] = .number(p) }
            rows[code] = .object(o)
        }
        return rows
    }

    /// Fiyatı hiç bilinmeyen ya da yalnız tahmini olan eldeki varlıklar: (varlık, anahtar).
    public static func gaps(_ assets: [String], book: PriceBook) -> [(asset: String, key: String)] {
        assets.compactMap { a in
            guard let k = priceKey(a) else { return nil }
            if let q = book.quotes[k], !q.isEstimate { return nil }
            return (a, k)
        }
    }

    /// Verilen varlıklar için son işlemin birim fiyatından tahmin (web tradePriceFallback).
    public static func tradeFallback(_ txs: [InvestmentTransaction], assets: [String]) -> [String: PriceBook.Quote] {
        let want = Set(assets)
        var last: [String: InvestmentTransaction] = [:]
        for t in txs where t.isLive && want.contains(t.asset) && t.pricePerUnit > 0 {
            if let cur = last[t.asset],
               !(t.date > cur.date || (t.date == cur.date && t.createdAt > cur.createdAt)) { continue }
            last[t.asset] = t
        }
        var out: [String: PriceBook.Quote] = [:]
        for (asset, t) in last {
            guard let key = priceKey(asset) else { continue }
            let label = Asset.label(asset)
            out[key] = PriceBook.Quote(name: label, price: t.pricePerUnit, prevPrice: nil,
                                       date: String(t.date.prefix(10)), source: "trade")
        }
        return out
    }

    /// Eksikleri doldurur: önce buluttaki son fiyat, o da yoksa son işlem fiyatı.
    /// Bu arada gelmiş gerçek fiyat korunur.
    public static func fill(_ book: PriceBook, gaps: [(asset: String, key: String)],
                            cloud: [String: PriceBook.Quote], txs: [InvestmentTransaction]) -> PriceBook {
        var b = book
        var missing: [String] = []
        for g in gaps {
            if let cur = b.quotes[g.key], !cur.isEstimate { continue }
            if let c = cloud[g.key] { b.quotes[g.key] = c }
            else { missing.append(g.asset) }
        }
        for (k, q) in tradeFallback(txs, assets: missing) { b.quotes[k] = q }
        return b
    }

    /// "ZBJ güncel fiyatı alınamadı; son işlem fiyatı (8 Eki) kullanılıyor" — yoksa nil.
    public static func note(_ book: PriceBook, heldAssets: [String]) -> String? {
        let list = Set(heldAssets.compactMap(priceKey)).compactMap { k -> (label: String, date: String)? in
            guard let q = book.quotes[k], q.isEstimate else { return nil }
            return (k.contains(":") ? Asset.code(k) : k, q.date)
        }.sorted { $0.label < $1.label }
        guard !list.isEmpty else { return nil }
        if list.count == 1 {
            return "\(list[0].label) güncel fiyatı alınamadı; son işlem fiyatı (\(DateUtil.display(list[0].date, "d MMM"))) kullanılıyor"
        }
        let names = list.count > 3 ? "\(list.count) varlığın" : list.map(\.label).joined(separator: ", ")
        return "\(names) güncel fiyatı alınamadı; son işlem fiyatları kullanılıyor"
    }
}

/// Buluttaki son fon/hisse fiyatlarına erişim (AppModel Supabase ile bağlar;
/// demo/oturumsuzda nil). Hata sessizce boş döner.
public struct FundPriceCloud: Sendable {
    public var read: @Sendable ([String]) async -> [String: PriceBook.Quote]
    public var write: @Sendable (JSONObject) async -> Void
    public init(read: @escaping @Sendable ([String]) async -> [String: PriceBook.Quote],
                write: @escaping @Sendable (JSONObject) async -> Void) {
        self.read = read; self.write = write
    }
}
