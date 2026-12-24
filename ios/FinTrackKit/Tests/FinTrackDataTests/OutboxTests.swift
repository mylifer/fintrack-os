import Foundation
import Testing
import FinTrackCore
@testable import FinTrackData

@Suite("çevrimdışı kuyruk", .serialized)
struct OutboxTests {
    let uid = "test-\(UUID().uuidString)"

    @Test func ayniSatirinEskiSurumuDusur() {
        var o = Outbox(userId: uid)
        defer { o.clear() }
        o.enqueue(table: "transactions", row: ["id": "t1", "amount": 10, "updatedAt": "a"])
        o.enqueue(table: "transactions", row: ["id": "t2", "amount": 5])
        o.enqueue(table: "transactions", row: ["id": "t1", "amount": 20, "updatedAt": "b"])
        #expect(o.count == 2)
        #expect(o.entries.last?.row["amount"] == 20)
        #expect(o.entries.map(\.seq) == [2, 3])
    }

    @Test func diskteKalirVeKullaniciyaOzel() {
        var o = Outbox(userId: uid)
        o.enqueue(table: "savings_goals", row: ["id": "g"])
        #expect(Outbox(userId: uid).count == 1)
        #expect(Outbox(userId: uid + "-baska").count == 0)
        let e = o.entries[0]
        o.remove(e)
        #expect(Outbox(userId: uid).isEmpty)
    }

    @Test func birlikteYazilanlarTekSeferdeKuyruga() {
        // Borç ödemesi + borç (veri denetimi #5): ikisi birlikte diske yazılır
        var o = Outbox(userId: uid)
        defer { o.clear() }
        o.enqueue(table: "debts", row: ["id": "d1", "paidAmount": 100, "updatedAt": "a"])
        let added = o.enqueueAll([(table: "transactions", row: ["id": "t1", "amount": 50]),
                                  (table: "debts", row: ["id": "d1", "paidAmount": 150, "updatedAt": "b"])])
        #expect(added.map(\.table) == ["transactions", "debts"])
        #expect(added.map(\.seq) == [2, 3])
        // Aynı satırın bekleyen eski sürümü düştü; disktekiler birimin tamamı
        let disk = Outbox(userId: uid)
        #expect(disk.count == 2)
        #expect(disk.entries.first { $0.table == "debts" }?.row["paidAmount"] == 150)
        // Gönderilen girdi kuyruktan düşer, kalan bekler
        o.remove(added[0])
        #expect(Outbox(userId: uid).entries.map(\.table) == ["debts"])
    }

    @Test func islemKaydiAnlattigiDegisikligiBekler() {
        var o = Outbox(userId: uid)
        defer { o.clear() }
        o.enqueue(table: "transactions", row: ["id": "t1"])
        o.enqueueLogs([["id": "k1", "entity": "transactions", "entityId": "t1"],
                       ["id": "k2", "entity": "transactions", "entityId": "t2"]])
        #expect(o.count == 1)   // kullanıcıya görünen sayı yalnız gerçek değişiklik
        #expect(o.sendableLogs(limit: 10).map { $0.row["id"] } == ["k2"])
        o.remove(o.entries[0])
        #expect(o.sendableLogs(limit: 10).count == 2)
        #expect(o.sendableLogs(limit: 1).count == 1)
        #expect(!o.isEmpty)
        // Sunucu t1'i reddetti: onu anlatan kayıt da düşer
        o.dropLogs(table: "transactions", id: "t1")
        o.remove(o.sendableLogs(limit: 10))
        #expect(Outbox(userId: uid).isEmpty)
    }

    @Test func dogrudanYazilanSatirinEskiKuyrukSurumuDuser() {
        var o = Outbox(userId: uid)
        defer { o.clear() }
        o.enqueue(table: "transactions", row: ["id": "t1", "updatedAt": "2026-12-24T10:00:00.000Z"])
        o.enqueue(table: "transactions", row: ["id": "t2", "updatedAt": "2026-12-24T10:00:00.000Z"])
        o.enqueueLogs([["id": "k1", "entity": "transactions", "entityId": "t1"]])
        let eskisiDustu = o.dropSuperseded(table: "transactions", by: ["id": "t1", "updatedAt": "2026-12-24T10:05:00.000Z"])
        #expect(eskisiDustu)
        #expect(o.entries.filter { $0.table == "transactions" }.map { $0.row["id"] } == ["t2"])
        // İşlem kaydı satırı durur ve artık gönderilebilir
        #expect(o.sendableLogs(limit: 10).map { $0.row["id"] } == ["k1"])
        // Yazma sürerken kuyruğa giren daha yeni sürüm kaybolmaz
        let yenisiDustu = o.dropSuperseded(table: "transactions", by: ["id": "t2", "updatedAt": "2026-12-24T09:00:00.000Z"])
        #expect(!yenisiDustu)
        #expect(o.count == 1)
    }

    @Test func bulutGoruntusununUstuneYerlesir() {
        var snap = Snapshot()
        snap.transactions = [Transaction(raw: ["id": "t1", "amount": 10])]
        snap.overlay(table: "transactions", row: ["id": "t1", "amount": 99])
        snap.overlay(table: "transactions", row: ["id": "yeni", "amount": 1])
        snap.overlay(table: "recurring_transactions", row: ["id": "r", "name": "Kira"])
        #expect(snap.transactions.map(\.amount) == [99, 1])
        #expect(snap.recurring.first?.name == "Kira")
        // iOS'un yazdığı diğer tablolar da (kişi, kategori, yatırım, alan) üste gelir
        snap.overlay(table: "people", row: ["id": "p", "name": "İTC"])
        snap.overlay(table: "categories", row: ["id": "c", "name": "Market"])
        snap.overlay(table: "investment_transactions", row: ["id": "i", "asset": "USD"])
        snap.overlay(table: "workspaces", row: ["id": "w", "name": "Aile"])
        #expect(snap.people.first?.name == "İTC")
        #expect(snap.categories.first?.name == "Market")
        #expect(snap.investments.first?.asset == "USD")
        #expect(snap.workspaces.first?.name == "Aile")
    }
}

@Suite("yazma damgası")
struct StampTests {
    @Test func satirdakindenEskiOlmaz() {
        // Satır saati ileri bir cihazdan: damga +1 ms
        #expect(AppModel.stamp(after: "2026-10-02T12:00:00.000Z", now: "2026-10-02T11:59:00.000Z") == "2026-10-02T12:00:00.001Z")
        #expect(AppModel.stamp(after: "2026-10-02T11:00:00.000Z", now: "2026-10-02T11:59:00.000Z") == "2026-10-02T11:59:00.000Z")
        #expect(AppModel.stamp(after: nil, now: "2026-10-02T11:59:00.000Z") == "2026-10-02T11:59:00.000Z")
        #expect(AppModel.stamp(after: "2026-10-02T11:59:00.000Z", now: "2026-10-02T11:59:00.000Z") == "2026-10-02T11:59:00.001Z")
    }
}

@MainActor
@Suite("kullanıcı eylemi")
struct UserActionTests {
    /// Ağ beklenirken ikinci işlem onaylandı: iki ayrı eylem, iki ayrı kimlik.
    @Test func ustUsteBinenEylemlerKarismaz() async {
        func approve() async -> [String?] {
            await UserAction.run {
                let first = UserAction.id
                try? await Task.sleep(for: .milliseconds(30))
                return [first, UserAction.id]
            }
        }
        async let a = approve()
        async let b = approve()
        let (x, y) = await (a, b)
        #expect(x[0] != nil && x[0] == x[1])
        #expect(y[0] != nil && y[0] == y[1])
        #expect(x[0] != y[0])
        #expect(UserAction.id == nil)
    }

    @Test func icIceEylemDistakineKatilir() async {
        await UserAction.run {
            let outer = UserAction.id
            await UserAction.run { #expect(UserAction.id == outer) }
            // Borç sırası ayrı görevde çalışır; kimlik ona da geçer
            let inTask = await Task { @MainActor in UserAction.id }.value
            #expect(inTask == outer)
            #expect(UserAction.currentOrNew() == outer)
        }
        #expect(UserAction.currentOrNew() != UserAction.currentOrNew())
    }
}
