import XCTest
@testable import FinTrackCore

final class InvestmentReturnsTests: XCTestCase {
    private func tx(_ type: String, _ asset: String, _ q: Double, _ p: Double, _ date: String) -> InvestmentTransaction {
        InvestmentTransaction(raw: ["id": .string("\(type)-\(asset)-\(date)"), "type": .string(type), "asset": .string(asset),
                                    "quantity": .number(q), "pricePerUnit": .number(p), "date": .string(date),
                                    "createdAt": .string(date + "T10:00:00Z")])
    }

    func testRealizedUsesAverageAtSale() {
        let txs = [tx("buy", "USD", 10, 100, "2026-01-01"), tx("buy", "USD", 10, 200, "2026-02-01"),
                   tx("sell", "USD", 5, 300, "2026-03-01"), tx("sell", "USD", 15, 100, "2026-04-01")]
        let s = InvestmentReturns.realizedSales(txs)
        XCTAssertEqual(s.map(\.gain), [750, -750])
        let closed = InvestmentReturns.closedPositions(txs)
        XCTAssertEqual(closed.count, 1)
        XCTAssertEqual(closed[0].realized, 0)
        XCTAssertEqual(closed[0].soldCost, 3000)
        XCTAssertEqual(closed[0].bought, 3000)
        XCTAssertEqual(closed[0].sold, 3000)
        XCTAssertEqual(closed[0].daysHeld, 90)
    }

    func testOpenPositionNotClosed() {
        let txs = [tx("buy", "GOLD", 2, 100, "2026-01-01"), tx("sell", "GOLD", 1, 150, "2026-02-01")]
        XCTAssertTrue(InvestmentReturns.closedPositions(txs).isEmpty)
        XCTAssertEqual(InvestmentReturns.realizedSales(txs).first?.gain, 50)
    }

    func testXirr() {
        // 1000 yatır, bir yıl sonra 1100 → %10
        let r = InvestmentReturns.xirr([("2025-01-01", -1000), ("2026-01-01", 1100)])
        XCTAssertEqual(r ?? 0, 0.1, accuracy: 1e-6)
        XCTAssertNil(InvestmentReturns.xirr([("2025-01-01", -1000)]))
        let short = [tx("buy", "USD", 1, 100, "2026-12-01")]
        XCTAssertNil(InvestmentReturns.investmentXirr(short, currentValue: 120, today: "2026-12-10"))
    }
}
