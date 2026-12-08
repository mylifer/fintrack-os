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

/// Web installments.ts groupCategorySplits
final class InstallmentCollapseSplitTests: XCTestCase {
    func testSplitsSumAcrossInstallments() {
        let rows = (1...12).map { i in
            Transaction(raw: ["id": .string("t\(i)"), "type": "expense", "amount": 1000, "currency": "TRY",
                              "date": .string(String(format: "2026-%02d-01", i)), "accountId": "a", "description": "x",
                              "isInstallment": true, "installGroupId": "G", "installIndex": .number(Double(i)),
                              "categoryId": "m", "createdAt": "", "updatedAt": "",
                              "categorySplits": .array([.object(["categoryId": "m", "amount": 500]),
                                                         .object(["categoryId": "g", "amount": 500])])])
        }
        let c = Installments.collapse(rows)
        XCTAssertEqual(c.count, 1)
        XCTAssertEqual(c[0].categorySplits?.map(\.amount), [6000, 6000])
    }
}

/// Web recurring-amount.ts amountAt
final class RecurringAmountChangeTests: XCTestCase {
    func testAmountStepsFromMonth() {
        let r = RecurringTransaction(raw: ["id": "r", "amount": 30000, "startDate": "2026-01-05",
                                           "amountChanges": .array([.object(["from": "2027-03", "amount": 32500]),
                                                                    .object(["from": "bozuk", "amount": 1])])])
        XCTAssertEqual(r.amount(at: "2027-02-05"), 30000)
        XCTAssertEqual(r.amount(at: "2027-03-05"), 32500)
        XCTAssertEqual(r.nextChange(after: "2026-12-08")?.from, "2027-03")
    }
}

/// Web period-pnl.ts / board/period.ts
final class InvestmentPeriodTests: XCTestCase {
    func testSaleIsNotALoss() {
        // Başta 10.000, dönemde 1.000 kazanç, 500 satış → bitiş 10.500; K/Z 1.000
        let r = InvestmentPeriod.periodPnl(startDate: "2026-11-30", startValue: 10_000, endDate: "2026-12-31",
                                           endValue: 10_500, flows: [CashFlow(date: "2026-12-15", amount: -500)])
        XCTAssertEqual(r.pnl, 1000, accuracy: 1e-9)
    }

    func testAssetStatsUsesStartAndEndPrice() {
        func inv(_ type: String, _ q: Double, _ p: Double, _ d: String) -> InvestmentTransaction {
            InvestmentTransaction(raw: ["id": .string(type + d), "type": .string(type), "asset": "USD", "quantity": .number(q),
                                        "pricePerUnit": .number(p), "date": .string(d), "createdAt": .string(d + "T10:00:00Z")])
        }
        let txs = [inv("buy", 100, 30, "2026-01-10"), inv("buy", 100, 42, "2026-12-10")]
        let s = InvestmentPeriod.assetStats("USD", txs, from: "2026-12-01", to: "2026-12-31", start: 40, end: 43,
                                            endDate: "2026-12-20")
        // 200 × 43 − 100 × 40 − 4.200 alım = 400
        XCTAssertEqual(s?.pnl ?? 0, 400, accuracy: 1e-9)
        XCTAssertEqual(s?.costEnd ?? 0, 7200, accuracy: 1e-9)
    }
}
