import XCTest
@testable import FinTrackCore

/// Web price-history.ts makePriceAt ve NetWorthChart ile aynı kurallar
final class PriceHistoryTests: XCTestCase {
    let gold = [PricePoint(date: "2026-01-01", price: 100), PricePoint(date: "2026-06-01", price: 200)]

    func testAnchorsSeriesToLivePrice() {
        let at = PriceHistory.resolver(histories: ["GOLD": gold]) { _ in 220 }
        XCTAssertEqual(at("GOLD_GRAM", "2026-03-01"), 110, accuracy: 1e-9)   // 100 × 220/200
        XCTAssertEqual(at("GOLD_GRAM", "2025-12-01"), 110, accuracy: 1e-9)   // seri öncesi: ilk nokta
        XCTAssertEqual(at("GOLD_GRAM", "2026-07-01"), 220, accuracy: 1e-9)
    }

    func testGoldMultiplierSharesGramSeries() {
        let live = 220 * 1.6067
        let at = PriceHistory.resolver(histories: ["GOLD": gold]) { _ in live }
        XCTAssertEqual(at("GOLD_QUARTER", "2026-03-01"), 110 * 1.6067, accuracy: 1e-6)
    }

    func testNoSeriesFallsBackToLive() {
        let at = PriceHistory.resolver(histories: [:]) { _ in 42 }
        XCTAssertEqual(at("TEFAS:AFT", "2026-03-01"), 42)
    }

    func testNetWorthValuesHoldingsAtThatDaysPrice() {
        let acc = Account(raw: ["id": "a", "type": "checking", "currency": "TRY", "initialBalance": 0])
        let buy = InvestmentTransaction(raw: ["id": "i", "type": "buy", "asset": "GOLD_GRAM", "quantity": 2,
                                              "pricePerUnit": 100, "date": "2026-08-01", "createdAt": "2026-08-01T10:00:00Z"])
        var book = PriceBook()
        book.usdTry = 1; book.eurTry = 1; book.gbpTry = 1; book.goldGramTry = 200
        let fx = FX(rates: book.fxRates)
        let hist = ["GOLD": [PricePoint(date: "2026-07-31", price: 100), PricePoint(date: "2026-08-31", price: 150),
                             PricePoint(date: "2026-09-20", price: 200)]]
        let s = NetWorthHistory.monthly(accounts: [acc], balances: ["a": 0], transactions: [], investments: [buy],
                                        prices: book, debts: [], fx: fx, histories: hist, months: 3, today: "2026-09-20")
        XCTAssertEqual(s.map(\.value), [0, 0, 300, 400])
    }

    func testAllTimeDatesAdaptResolution() {
        XCTAssertEqual(NetWorthHistory.allTimeDates(first: "2026-09-17", today: "2026-09-20"),
                       ["2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20"])
        let weekly = NetWorthHistory.allTimeDates(first: "2026-01-01", today: "2026-09-20")
        XCTAssertEqual(weekly.prefix(2), ["2026-01-01", "2026-01-08"])
        XCTAssertEqual(weekly.last, "2026-09-20")
        XCTAssertEqual(NetWorthHistory.allTimeDates(first: "2024-11-10", today: "2026-01-05").prefix(3),
                       ["2024-11-10", "2024-11-30", "2024-12-31"])
    }
}
