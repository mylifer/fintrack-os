import XCTest
@testable import FinTrackCore

/// İşlem eşitliği ham satırın parmak iziyle yapılır (hızlı); anlamı değişmemeli.
final class TransactionEqualityTests: XCTestCase {
    private let raw: JSONObject = [
        "id": .string("t1"), "type": .string("expense"), "amount": .number(120.5),
        "currency": .string("TRY"), "date": .string("2026-12-01"), "accountId": .string("a1"),
        "description": .string("Market"), "tags": .array([.string("ev")]),
    ]

    func testSameRawIsEqual() {
        let a = Transaction(raw: raw), b = Transaction(raw: raw)
        XCTAssertEqual(a, b)
        XCTAssertEqual(a.hashValue, b.hashValue)
    }

    func testEditedFieldIsNotEqual() {
        let a = Transaction(raw: raw)
        var b = a
        b.amount = 99
        XCTAssertNotEqual(a, b)
    }

    func testRawOnlyChangeIsNotEqual() {
        let a = Transaction(raw: raw)
        var r2 = raw
        r2["tags"] = .array([.string("iş")])
        XCTAssertNotEqual(a, Transaction(raw: r2))
        var c = a
        c.raw["receipt"] = .object(["path": .string("x.jpg")])
        XCTAssertNotEqual(a, c)
    }
}
