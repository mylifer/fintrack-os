import Testing
@testable import FinTrackCore

@Suite("işlem kaydı")
struct ActivityLogTests {
    @Test func cokBuyukDegerKirpilirVeGeriAlinamazIsaretlenir() throws {
        let row = try #require(ActivityLog.row(table: "transactions", prev: ["id": "t"],
                                               next: ["id": "t", "notes": .string(String(repeating: "a", count: 20_001))],
                                               at: "x", id: "k", batchId: "g"))
        #expect(row["partial"] == true)
        #expect(row["changes"]?.object?["notes"]?.array?.last?.string?.count == 201)
    }

    /// Uygulamanın kendi yolu: değişmeyen kayıt gürültü üretmez, değişen tek alan yazılır
    @Test func modeldenGecenKayitYalnizDegiseniYazar() throws {
        let old = Transaction(raw: ["id": "t", "type": "expense", "amount": 80, "currency": "TRY", "date": "2026-12-01",
                                    "accountId": "h", "description": "Kahve", "updatedAt": "a"])
        let before = old.rowForWrite(updatedAt: "a")
        #expect(ActivityLog.row(table: "transactions", prev: before, next: old.rowForWrite(updatedAt: "b"),
                                at: "x", id: "k", batchId: "g") == nil)
        var new = old
        new.amount = 95.5
        let row = try #require(ActivityLog.row(table: "transactions", prev: before, next: new.rowForWrite(updatedAt: "b"),
                                               at: "x", id: "k", batchId: "g"))
        #expect(row["changes"]?.object?["amount"] == .array([80, 95.5]))
        #expect(row["action"] == "update")
        #expect(row["rowUpdatedAt"] == "b")
    }
}
