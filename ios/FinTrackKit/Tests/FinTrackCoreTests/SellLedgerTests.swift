import Foundation
import Testing
@testable import FinTrackCore

/* Web sell-ledger.test.ts, sell-limit.test.ts ve sell-limit-timeline.test.ts ile
   aynı girdiler: satışın defter tutarları kuruşta (K/Z = bedel − maliyet),
   satış sınırı satış TARİHİNDEKİ miktar, kesirli "Tümünü sat" kaydedilebilir. */

@Suite("yatırım satışı — kuruş ve satış sınırı")
struct SellLedgerTests {
    let acc = Account(raw: ["id": "a", "name": "Vadesiz", "type": "checking", "currency": "TRY", "initialBalance": 0])
    let ids = ["inv", "led", "pnl", "tax"]
    let rates = FX(rates: FXRates(usdTry: 35, eurTry: 37, gbpTry: 43))

    private func trade(_ id: String, _ type: String, _ q: Double, _ p: Double, _ d: String) -> InvestmentTransaction {
        InvestmentTransaction(raw: ["id": .string(id), "type": .string(type), "asset": "GOLD_GRAM", "quantity": .number(q),
                                    "pricePerUnit": .number(p), "date": .string(d), "createdAt": .string(d + "T10:00:00.000Z")])
    }

    // MARK: planSellLedger

    @Test func saleAndPnlAlwaysSumToProceeds() {
        for (p, c) in [(1000.005, 333.333), (12.345, 6.789), (99.995, 100.004), (0.015, 0.005)] {
            let plan = InvestmentTrade.planSellLedger(proceedsTry: p, costTry: c, taxRate: 0, rate: 1)
            #expect(Money.toMinor(plan.sale) + Money.toMinor(plan.pnl) == Money.toMinor(p))
        }
    }

    @Test func foreignAccountSumsInAccountCurrency() {
        let plan = InvestmentTrade.planSellLedger(proceedsTry: 3500, costTry: 2000, taxRate: 0, rate: 35)
        #expect(plan.sale == 57.14)
        #expect(Money.toMinor(plan.sale) + Money.toMinor(plan.pnl) == 10_000)
        #expect(plan.saleTry == 2000 && plan.pnlTry == 1500)
    }

    @Test func noCostSingleRow() {
        let plan = InvestmentTrade.planSellLedger(proceedsTry: 500, costTry: 0, taxRate: 10, rate: 1)
        #expect(!plan.hasCost && plan.sale == 500 && plan.pnl == 0 && plan.tax == 0)
    }

    @Test func taxOnlyOnGain() {
        #expect(InvestmentTrade.planSellLedger(proceedsTry: 1500, costTry: 1000, taxRate: 10, rate: 1).tax == 50)
        #expect(InvestmentTrade.planSellLedger(proceedsTry: 900, costTry: 1000, taxRate: 10, rate: 1).tax == 0)
    }

    @Test func ledgerRowsAreKurusExact() throws {
        let out = try InvestmentTrade.make(.init(type: "sell", asset: "GOLD_GRAM", quantity: 1, pricePerUnit: 12.345,
                                                 date: "2026-02-01", accountId: "a", note: nil),
                                           editing: nil, account: acc, investments: [trade("b", "buy", 1, 6.789, "2026-01-01")],
                                           fundTax: .init(), categories: [], fx: rates, workspaceId: "w",
                                           now: "2026-02-01T12:00:00.000Z", ids: ids, today: "2026-02-01")
        #expect(out.ledger.count == 2)
        #expect(out.ledger[0].amount == 6.79)
        #expect(Money.toMinor(out.ledger[0].amount) + Money.toMinor(out.ledger[1].amount) == Money.toMinor(12.345))
        #expect(out.ledger.allSatisfy { $0.amountTry == $0.amount })
    }

    // MARK: Satış sınırı

    @Test func toleranceAllowsSellAll() {
        for qs in [[0.7, 0.1], [0.1, 0.2], [12.3456, 0.0011], [100.25, 33.33, 0.01]] {
            let held = qs.reduce(0, +)
            let filled = Double(String(format: "%.8f", held))!
            #expect(!InvestmentTrade.exceedsQty(filled, held))
        }
        #expect(InvestmentTrade.exceedsQty(0.81, 0.8))
        #expect(InvestmentTrade.exceedsQty(10.000001, 10))
        #expect(InvestmentTrade.exceedsQty(1_000_001, 1_000_000))
    }

    @Test func limitIsHeldOnSellDate() {
        let base = [trade("b1", "buy", 10, 1, "2026-01-10"), trade("b2", "buy", 10, 1, "2026-03-10")]
        let now = "2026-12-10T12:00:00.000Z"
        #expect(InvestmentTrade.sellLimitAt(base, asset: "GOLD_GRAM", date: "2026-02-01", createdAt: now)
                == .init(held: 10, max: 10))
        #expect(InvestmentTrade.sellLimitAt(base, asset: "GOLD_GRAM", date: "2026-12-10", createdAt: now)
                == .init(held: 20, max: 20))
        // Nisan'da 15 gr satılmışsa Şubat'ta en çok 5 (sonraki satış eksiye düşmesin)
        let withSale = base + [trade("s1", "sell", 15, 1, "2026-04-01")]
        #expect(InvestmentTrade.sellLimitAt(withSale, asset: "GOLD_GRAM", date: "2026-02-01", createdAt: now)
                == .init(held: 10, max: 5))
        // Düzenlenen satış kendini saymaz
        #expect(InvestmentTrade.sellLimitAt(withSale, asset: "GOLD_GRAM", date: "2026-04-01",
                                            createdAt: "2026-04-01T10:00:00.000Z", excluding: "s1").max == 20)
    }

    @Test func backdatedSellBeyondHeldThrows() {
        let base = [trade("b1", "buy", 10, 100, "2026-01-10"), trade("b2", "buy", 10, 100, "2026-03-10")]
        #expect(throws: InvestmentTrade.TradeError.sellExceeds(10)) {
            try InvestmentTrade.make(.init(type: "sell", asset: "GOLD_GRAM", quantity: 15, pricePerUnit: 120,
                                           date: "2026-02-01", accountId: nil, note: nil), editing: nil, account: nil,
                                     investments: base, fundTax: .init(), categories: [], fx: rates, workspaceId: nil,
                                     now: "2026-12-10T12:00:00.000Z", ids: ids)
        }
    }

    @Test func fractionalSellAllSaves() throws {
        let buys = [trade("b1", "buy", 0.7, 100, "2026-01-10"), trade("b2", "buy", 0.1, 100, "2026-01-11")]
        let out = try InvestmentTrade.make(.init(type: "sell", asset: "GOLD_GRAM", quantity: 0.8, pricePerUnit: 120,
                                                 date: "2026-02-01", accountId: nil, note: nil), editing: nil, account: nil,
                                           investments: buys, fundTax: .init(), categories: [], fx: rates, workspaceId: nil,
                                           now: "2026-12-10T12:00:00.000Z", ids: ids)
        #expect(out.investment.quantity == 0.8)
    }
}
