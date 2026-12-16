import Foundation
import Testing
@testable import FinTrackCore

@Suite("widget özeti")
struct WidgetSnapshotTests {
    @Test func eskiOzetOkunur() throws {
        let old = """
        {"month":"2026-09","monthTitle":"Eylül 2026","expense":1,"income":2,"net":1,"netWorth":5,
         "budgetSpent":0,"budgetLimit":0,"budgets":[],"amountsHidden":false,"updatedAt":0}
        """
        let s = try JSONDecoder().decode(WidgetSnapshot.self, from: Data(old.utf8))
        #expect(s.pendingCount == 0)
        #expect(s.upcoming.isEmpty)
        #expect(s.expense == 1)
    }

    @Test func gidipGelir() throws {
        let s = WidgetSnapshot(month: "2026-09", monthTitle: "Eylül 2026", expense: 1, income: 2, net: 1, netWorth: 5,
                               budgetSpent: 0, budgetLimit: 0, budgets: [], amountsHidden: true, updatedAt: Date(timeIntervalSince1970: 0),
                               pendingCount: 3,
                               upcoming: [.init(title: "Kira", date: "2026-10-04", amount: 22_000, currency: "TRY",
                                                isIncome: false, kind: "recurring")])
        let back = try JSONDecoder().decode(WidgetSnapshot.self, from: JSONEncoder().encode(s))
        #expect(back == s)
    }

    /* Widget'taki net varlık da "her şey dahil" (15 Ara 2026, web #269):
       AppModel.netWorth taksitlerle düzeltilmiş bakiyeyi kullanır, snapshot da
       o değeri taşır. Burada AppModel'in kurduğu zincirin aynısı denetlenir —
       widget ile uygulama aynı rakamı yazsın. */
    @Test func netWorthIncludesPendingInstallments() throws {
        let card = Account(raw: ["id": "c", "name": "Kart", "type": "credit_card", "currency": "TRY",
                                 "initialBalance": 0, "creditLimit": 50_000])
        let bank = Account(raw: ["id": "a", "name": "Vadesiz", "type": "checking", "currency": "TRY",
                                 "initialBalance": 0])
        let txs = ["2026-12-05", "2027-01-05", "2027-02-05"].enumerated().map { i, d in
            tx(["id": .string("t\(i)"), "type": "expense", "amount": 1000, "date": .string(d), "accountId": "c",
                "isInstallment": true, "installGroupId": "g"])
        }
        let balances = ["c": -1000.0, "a": 20_000.0]
        let wealth = Calc.withPendingInstallments([card, bank], balances: balances, txs, asOf: "2026-12-10")
        let netWorth = Calc.netWorth([card, bank], balances: wealth, fx: FX())
        #expect(netWorth == 17_000)   // ham bakiyeyle 19.000 çıkardı
        let snap = WidgetSnapshot(month: "2026-12", monthTitle: "Aralık 2026", expense: 0, income: 0, net: 0,
                                  netWorth: netWorth, budgetSpent: 0, budgetLimit: 0, budgets: [],
                                  amountsHidden: false, updatedAt: Date(timeIntervalSince1970: 0),
                                  pendingCount: 0, upcoming: [])
        let back = try JSONDecoder().decode(WidgetSnapshot.self, from: JSONEncoder().encode(snap))
        #expect(back.netWorth == 17_000)
    }
}
