import Foundation
import Testing
@testable import FinTrackCore

@Suite("yatırım grubu — tüm altın")
struct InvestmentGroupTests {
    private func t(_ id: String, _ type: String, _ asset: String, _ q: Double, _ p: Double, _ d: String) -> InvestmentTransaction {
        InvestmentTransaction(raw: ["id": .string(id), "type": .string(type), "asset": .string(asset), "quantity": .number(q),
                                    "pricePerUnit": .number(p), "date": .string(d), "createdAt": .string(d + "T10:00:00.000Z")])
    }

    var txs: [InvestmentTransaction] {[
        t("g1", "buy", "GOLD_GRAM", 10, 3000, "2026-01-10"),
        t("q1", "buy", "GOLD_QUARTER", 2, 5000, "2026-02-10"),
        t("g2", "sell", "GOLD_GRAM", 4, 3500, "2026-03-10"),
        t("u1", "buy", "USD", 100, 35, "2026-01-05"),
    ]}

    @Test func degerVeMaliyetGunGun() {
        let price: (String, String) -> Double = { a, _ in a == "GOLD_GRAM" ? 4000 : a == "GOLD_QUARTER" ? 6500 : 40 }
        let pts = InvestmentGroup.timeline(txs, kind: .gold, dates: ["2026-01-01", "2026-01-15", "2026-02-15", "2026-03-15"],
                                           priceAt: price)
        #expect(pts.map(\.value) == [0, 40_000, 53_000, 37_000])
        #expect(pts.map(\.cost) == [0, 30_000, 40_000, 28_000])   // satışta ortalama maliyetle düşer
        #expect(pts[2].byAsset == ["GOLD_GRAM": 40_000, "GOLD_QUARTER": 13_000])
    }

    @Test func dovizAltinaKarismaz() {
        #expect(InvestmentGroup.assets(txs, kind: .gold) == ["GOLD_GRAM", "GOLD_QUARTER"])
        #expect(InvestmentGroup.firstDay(txs, kind: .gold) == "2026-01-10")
    }

    @Test func gramKarsiligi() {
        let hs = Portfolio.holdings(txs, prices: PriceBook())
        let g = InvestmentGroup.goldGrams(hs) ?? 0
        #expect(abs(g - (6 + 2 * 1.6067)) < 1e-9)
        #expect(InvestmentGroup.goldGrams(hs.filter { $0.kind == .currency }) == nil)
    }

    @Test func aralikGunleri() {
        let d = InvestmentGroup.dates(.month, first: "2025-01-01", today: "2026-12-11")
        #expect(d.first == "2026-11-11" && d.last == "2026-12-11" && d.count == 31)
        let short = InvestmentGroup.dates(.year, first: "2026-12-01", today: "2026-12-11")
        #expect(short.first == "2026-12-01" && short.last == "2026-12-11")
    }
}
