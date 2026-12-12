import Foundation
import Testing
@testable import FinTrackCore

@Suite("fon fiyatı yedeği — bulut ve son işlem")
struct FundPriceFallbackTests {
    private func t(_ id: String, _ asset: String, _ p: Double, _ d: String, created: String? = nil,
                   deleted: Bool = false) -> InvestmentTransaction {
        var raw: JSONObject = ["id": .string(id), "type": .string("buy"), "asset": .string(asset),
                               "quantity": .number(1), "pricePerUnit": .number(p), "date": .string(d),
                               "createdAt": .string(created ?? d + "T10:00:00.000Z")]
        if deleted { raw["deleted_at"] = .string("2026-12-01T00:00:00.000Z") }
        return InvestmentTransaction(raw: raw)
    }

    @Test func anahtar() {
        #expect(FundPriceFallback.priceKey("TEFAS:ZBJ") == "ZBJ")
        #expect(FundPriceFallback.priceKey("BIST:THYAO") == "BIST:THYAO")
        #expect(FundPriceFallback.priceKey("GOLD_GRAM") == nil)
        #expect(FundPriceFallback.priceKey("USD") == nil)
    }

    @Test func buluttanOkumaDogrular() {
        let ok = FundPriceFallback.parseCloud(code: "ZBJ", data: .object([
            "code": "ZBJ", "name": "Ziraat Fon", "price": 1.25, "prevPrice": 1.2, "date": "2026-12-11"]))
        #expect(ok?.price == 1.25)
        #expect(ok?.prevPrice == 1.2)
        #expect(ok?.isEstimate == false)
        #expect(FundPriceFallback.parseCloud(code: "ZBJ", data: .object(["price": 0, "date": "2026-12-11"])) == nil)
        #expect(FundPriceFallback.parseCloud(code: "ZBJ", data: .object(["price": 1, "date": "11.12.2026"])) == nil)
        #expect(FundPriceFallback.parseCloud(code: "zbj; drop", data: .object(["price": 1, "date": "2026-12-11"])) == nil)
        #expect(FundPriceFallback.parseCloud(code: "ZBJ", data: .string("x")) == nil)
    }

    @Test func bulutaTahminYazilmaz() {
        let rows = FundPriceFallback.cloudRows([
            "ZBJ": .init(name: "Ziraat", price: 1.5, prevPrice: nil, date: "2026-12-11"),
            "AFA": .init(name: "AFA", price: 2, prevPrice: nil, date: "2026-10-08", source: "trade"),
            "BAD": .init(name: "Bad", price: 0, prevPrice: nil, date: "2026-12-11"),
        ])
        #expect(Set(rows.keys) == ["ZBJ"])
        #expect(rows["ZBJ"]?.object?["price"] == .number(1.5))
        #expect(rows["ZBJ"]?.object?["prevPrice"] == nil)
    }

    @Test func sonIslemFiyati() {
        let txs = [
            t("1", "TEFAS:ZBJ", 1.0, "2026-09-01"),
            t("2", "TEFAS:ZBJ", 1.3, "2026-10-08", created: "2026-10-08T09:00:00.000Z"),
            t("3", "TEFAS:ZBJ", 1.4, "2026-10-08", created: "2026-10-08T08:00:00.000Z"),
            t("4", "TEFAS:ZBJ", 9.9, "2026-11-01", deleted: true),
        ]
        let q = FundPriceFallback.tradeFallback(txs, assets: ["TEFAS:ZBJ"])["ZBJ"]
        #expect(q?.price == 1.3)
        #expect(q?.date == "2026-10-08")
        #expect(q?.isEstimate == true)
    }

    @Test func doldurmaSirasi() {
        var book = PriceBook()
        book.quotes["AFA"] = .init(name: "AFA", price: 5, prevPrice: nil, date: "2026-12-11")
        let assets = ["TEFAS:AFA", "TEFAS:ZBJ", "TEFAS:TP2", "GOLD_GRAM"]
        let gaps = FundPriceFallback.gaps(assets, book: book)
        #expect(Set(gaps.map(\.key)) == ["ZBJ", "TP2"])
        let cloud: [String: PriceBook.Quote] = [
            "ZBJ": .init(name: "Ziraat", price: 1.5, prevPrice: nil, date: "2026-12-10"),
            "AFA": .init(name: "AFA", price: 1, prevPrice: nil, date: "2026-01-01"),
        ]
        let txs = [t("1", "TEFAS:TP2", 3, "2026-10-08"), t("2", "TEFAS:ZBJ", 9, "2026-10-08")]
        let out = FundPriceFallback.fill(book, gaps: gaps, cloud: cloud, txs: txs)
        #expect(out.quotes["AFA"]?.price == 5)          // gerçek fiyat korunur
        #expect(out.quotes["ZBJ"]?.price == 1.5)        // önce bulut
        #expect(out.quotes["ZBJ"]?.isEstimate == false)
        #expect(out.quotes["TP2"]?.price == 3)          // son çare işlem fiyatı
        #expect(out.quotes["TP2"]?.isEstimate == true)
        // Diske yazılırken tahmin atılır
        #expect(out.withoutEstimates.quotes["TP2"] == nil)
        #expect(out.withoutEstimates.quotes["ZBJ"] != nil)
        // Tahmin bir sonraki turda yine boşluk sayılır; gerçek fiyat gelince yerine geçer
        #expect(FundPriceFallback.gaps(["TEFAS:TP2"], book: out).map(\.key) == ["TP2"])
    }

    @Test func not() {
        var book = PriceBook()
        #expect(FundPriceFallback.note(book, heldAssets: ["TEFAS:ZBJ"]) == nil)
        book.quotes["ZBJ"] = .init(name: "ZBJ", price: 1, prevPrice: nil, date: "2026-10-08", source: "trade")
        let one = FundPriceFallback.note(book, heldAssets: ["TEFAS:ZBJ"])
        #expect(one?.hasPrefix("ZBJ güncel fiyatı alınamadı; son işlem fiyatı (8 ") == true)
        #expect(one?.hasSuffix(") kullanılıyor") == true)
        book.quotes["BIST:THYAO"] = .init(name: "THYAO", price: 1, prevPrice: nil, date: "2026-10-08", source: "trade")
        #expect(FundPriceFallback.note(book, heldAssets: ["TEFAS:ZBJ", "BIST:THYAO"])
                == "THYAO, ZBJ güncel fiyatı alınamadı; son işlem fiyatları kullanılıyor")
        // Elde olmayan varlığın tahmini not yazdırmaz
        #expect(FundPriceFallback.note(book, heldAssets: []) == nil)
    }

    @Test func eskiKayitCozulur() throws {
        // source alanı olmayan eski diskteki fiyat defteri açılabilmeli
        let json = #"{"name":"AFA","price":2,"date":"2026-12-01"}"#
        let q = try JSONDecoder().decode(PriceBook.Quote.self, from: Data(json.utf8))
        #expect(q.isEstimate == false)
    }
}
