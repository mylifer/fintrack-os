import Testing
@testable import FinTrackCore

/* Web src/lib/utils/subscription-renewals.test.ts ile AYNI girdiler ve beklenen
   sonuçlar. Biri değişirse diğeri de değişmeli. */

private let today = "2026-12-25"

private func pay(_ id: String, _ date: String, _ name: String = "Netflix", _ amount: Double = 200,
                 installment: Bool = false) -> Transaction {
    tx(["id": .string(id), "amount": .number(amount), "date": .string(date), "description": .string(name),
        "tags": .array(["abonelik"]), "isInstallment": .bool(installment), "createdAt": .string(date)])
}

private func template(active: Bool = true) -> RecurringTransaction {
    RecurringTransaction(raw: ["id": "r", "name": "Netflix", "type": "expense", "amount": 230, "currency": "TRY",
                               "accountId": "a", "description": "Netflix", "frequency": "monthly",
                               "startDate": "2026-01-10", "nextDueDate": "2027-01-10", "isActive": .bool(active)])
}

private func upcoming(_ txs: [Transaction], to: String, _ r: [RecurringTransaction] = []) -> [SubscriptionCalendarItem] {
    SubscriptionRenewals.upcoming(Subscriptions.groupSubscriptions(txs, fx: fx), recurring: r, today: today, to: to, fx: fx)
}

@Suite("abonelik yenilemeleri")
struct SubscriptionRenewalsTests {
    @Test func shortMonthsClampThenReturn() {
        #expect(SubscriptionRenewals.addMonths("2027-01-31", 1, anchor: 31) == "2027-02-28")
        #expect(SubscriptionRenewals.addMonths("2027-02-28", 1, anchor: 31) == "2027-03-31")
        #expect(SubscriptionRenewals.addMonths("2027-01-15", -1, anchor: 15) == "2026-12-15")
    }
    @Test func labelsUseCalendarDays() {
        let labels = ["2026-12-25", "2026-12-26", "2026-12-30", "2026-12-22"].map { SubscriptionRenewals.untilLabel($0, today: today) }
        #expect(labels == ["bugün", "yarın", "5 gün sonra", "3 gün önce"])
    }
    @Test func monthly() {
        #expect(upcoming([pay("1", "2026-11-12"), pay("2", "2026-12-12")], to: "2027-02-28").map(\.date) == ["2027-01-12", "2027-02-12"])
        #expect(upcoming([pay("1", "2026-12-20")], to: "2027-01-31").map(\.date) == ["2027-01-20"])
        #expect(upcoming([pay("1", "2026-11-10"), pay("2", "2026-12-13")], to: "2027-01-31").map(\.date) == ["2027-01-13"])
    }
    @Test func yearly() {
        #expect(upcoming([pay("1", "2025-01-08"), pay("2", "2026-01-08")], to: "2027-12-31").map(\.date) == ["2027-01-08"])
    }
    @Test func pausedMonthlyIsNotQuarterly() {
        let paused = [pay("1", "2026-09-08", "Cursor", 1000), pay("2", "2026-09-16", "Cursor", 2500), pay("3", "2026-12-05", "Cursor", 2600)]
        #expect(upcoming(paused, to: "2027-01-31").map(\.date) == ["2027-01-05"])
        #expect(upcoming([pay("1", "2026-09-08"), pay("2", "2026-12-05")], to: "2027-01-31").map(\.date) == ["2027-01-05"])
        #expect(upcoming([pay("1", "2025-12-10"), pay("2", "2026-01-10"), pay("3", "2026-12-10")], to: "2027-01-31").map(\.date) == ["2027-01-10"])
    }
    @Test func quarterlyNeedsTwoIntervals() {
        let txs = [pay("1", "2026-06-20"), pay("2", "2026-09-20"), pay("3", "2026-12-20")]
        #expect(upcoming(txs, to: "2027-06-30").map(\.date) == ["2027-03-20", "2027-06-20"])
    }
    @Test func yearlyIgnoresSmallMonthlyOfSameBrand() {
        let txs = [pay("1", "2025-12-20", "APPLE.COM/BILL", 1000), pay("2", "2026-11-03", "APPLE.COM/BILL", 40),
                   pay("3", "2026-12-03", "APPLE.COM/BILL", 40), pay("4", "2026-12-20", "APPLE.COM/BILL", 1200)]
        #expect(upcoming(txs, to: "2027-01-31").map(\.date) == ["2027-01-03"])
    }
    @Test func keepsThirtyFirst() {
        #expect(upcoming([pay("1", "2026-10-31"), pay("2", "2026-11-30")], to: "2027-01-31").map(\.date) == ["2026-12-31", "2027-01-31"])
    }
    @Test func twoChargesOfOneBrand() {
        let txs = [pay("1", "2026-11-03", "APPLE.COM/BILL", 40), pay("2", "2026-12-03", "APPLE.COM/BILL", 40),
                   pay("3", "2026-11-18", "APPLE.COM/BILL", 60), pay("4", "2026-12-18", "APPLE.COM/BILL", 60)]
        #expect(upcoming(txs, to: "2027-01-31").map(\.date) == ["2027-01-03", "2027-01-18"])
    }
    @Test func endedRefundAndInstallmentAreSkipped() {
        #expect(upcoming([pay("1", "2026-09-01"), pay("2", "2026-10-01")], to: "2027-03-31").isEmpty)
        #expect(upcoming([pay("1", "2026-12-10", "Netflix", -200)], to: "2027-03-31").isEmpty)
        #expect(upcoming([pay("1", "2026-12-10", installment: true)], to: "2027-03-31").isEmpty)
        // Ekstresi henüz yüklenmemiş ödeme sürüyor sayılır
        #expect(upcoming([pay("1", "2026-11-05")], to: "2027-01-31").map(\.date) == ["2027-01-05"])
    }
    @Test func activeTemplateWins() {
        let items = upcoming([pay("1", "2026-12-12")], to: "2027-02-28", [template()])
        #expect(items.map(\.date) == ["2027-01-10", "2027-02-10"])
        #expect(items.allSatisfy { $0.amount == 230 && $0.kind == .planned })
        #expect(upcoming([pay("1", "2026-12-12")], to: "2027-01-31", [template(active: false)]).map(\.kind) == [.estimate])
    }
    @Test func calendarMixesPaidAndExpected() {
        let groups = Subscriptions.groupSubscriptions([pay("1", "2026-12-12"), pay("2", "2026-12-28", "Spotify", 60)], fx: fx)
        let dec = SubscriptionRenewals.calendar(groups, recurring: [], month: "2026-12", today: today, fx: fx)
        #expect(dec.map(\.date) == ["2026-12-12", "2026-12-28"])
        #expect(dec.map(\.kind) == [.paid, .planned])
        let jan = SubscriptionRenewals.calendar(groups, recurring: [], month: "2027-01", today: today, fx: fx)
        #expect(jan.map(\.date) == ["2027-01-12", "2027-01-28"])
        let next = SubscriptionRenewals.next(groups, recurring: [], today: today, fx: fx)
        #expect(next["brand:netflix"]?.date == "2027-01-12")
        #expect(next["brand:spotify"]?.date == "2026-12-28")
    }
}
