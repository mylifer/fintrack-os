import Testing
@testable import FinTrackCore

@Suite("Günün özeti")
struct DayGreetingTests {
    @Test func dayParts() {
        let expected: [(Int, DayPart)] = [(0, .night), (4, .night), (5, .morning), (11, .morning), (12, .day),
                                          (17, .day), (18, .evening), (22, .evening), (23, .night)]
        for (hour, part) in expected { #expect(DayPart(hour: hour) == part) }
        #expect(DayPart.evening.greeting == "İyi akşamlar")
    }

    @Test func daySpendingMatchesFlow() {
        let day = "2026-12-26"
        let txs = [
            tx(["type": "expense", "amount": 842.5, "amountTry": 842.5, "date": .string(day)]),
            tx(["type": "expense", "amount": 145, "amountTry": 145, "date": .string(day)]),
            tx(["type": "expense", "amount": -45, "amountTry": -45, "date": .string(day)]),
            tx(["type": "income", "amount": 62000, "amountTry": 62000, "date": .string(day)]),
            tx(["type": "expense", "amount": 500, "amountTry": 500, "date": "2026-12-25"]),
            tx(["type": "expense", "amount": 9999, "amountTry": 9999, "date": .string(day), "systemKind": "reconciliation"]),
        ]
        let s = DaySpending(txs, day: day, fx: fx)
        #expect(s == DaySpending(amount: 942.5, count: 3))
        #expect(s.amount == Calc.periodFlow(txs, from: day, to: day, fx: fx, asOf: day).expense)
        #expect(s.note == "3 işlem")
        #expect(DaySpending(txs, day: "2026-12-24", fx: fx).note == "Henüz harcama yok")
    }
}
