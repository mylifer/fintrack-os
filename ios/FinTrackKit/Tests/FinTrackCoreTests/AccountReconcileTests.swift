import Foundation
import Testing
@testable import FinTrackCore

/* Web src/lib/utils/account-reconcile.test.ts karşılığı (#248/#256): mutabakat
   defteri, tazelik ve damganın yazdığı düzeltmenin geri bulunması. */
@Suite("hesap mutabakatı")
struct AccountReconcileTests {
    private func stamp(_ through: String, at: String = "2026-12-01T10:00:00Z",
                       balance: Double = 1000, diff: Double = 0) -> ReconcileStamp {
        ReconcileStamp(at: at, through: through, balance: balance, diff: diff)
    }

    private func account(_ stamps: [ReconcileStamp]) -> Account {
        Account(raw: ["id": "b", "type": "checking", "currency": "TRY"]).withReconciliations(stamps)
    }

    @Test func defteredenOkunurVeYazilir() {
        let a = account([stamp("2026-11-30", balance: -4500, diff: -120.5)])
        #expect(a.reconciliations.count == 1)
        let s = a.reconciliations[0]
        #expect(s.through == "2026-11-30" && s.balance == -4500 && s.diff == -120.5)
        // Ham satırdaki diğer sütunlara dokunulmaz
        #expect(a.raw.str("type") == "checking")
    }

    @Test func bozukDamgaAtilir() {
        let a = Account(raw: ["id": "b", "reconciliations": .array([
            .object(["at": "A", "through": "2026-11-30", "balance": 100]),   // diff yok → 0
            .object(["through": "2026-11-29", "balance": 100]),              // at yok → atılır
            .string("çöp"),
        ])])
        #expect(a.reconciliations.count == 1)
        #expect(a.reconciliations[0].diff == 0)
    }

    @Test func enYeniDamgaThroughaGore() {
        let list = [stamp("2026-10-31"), stamp("2026-11-30"), stamp("2026-09-30")]
        #expect(AccountReconcile.lastStamp(list)?.through == "2026-11-30")
        // Aynı gün iki damga: sonra atılan kazanır
        let same = [stamp("2026-11-30", at: "2026-12-01T08:00:00Z"),
                    stamp("2026-11-30", at: "2026-12-01T20:00:00Z")]
        #expect(AccountReconcile.lastStamp(same)?.at == "2026-12-01T20:00:00Z")
        #expect(AccountReconcile.lastStamp([]) == nil)
    }

    @Test func ayniGunIkinciDamgaEskisininYerineGecer() {
        var list = AccountReconcile.pushStamp([], stamp("2026-11-30", at: "A", balance: 100))
        list = AccountReconcile.pushStamp(list, stamp("2026-11-30", at: "B", balance: 200))
        #expect(list.count == 1 && list[0].balance == 200)
    }

    @Test func enYenisiBastaVeSinirliTutulur() {
        var list: [ReconcileStamp] = []
        for d in 1...30 { list = AccountReconcile.pushStamp(list, stamp(String(format: "2026-01-%02d", d))) }
        #expect(list.count == AccountReconcile.stampLimit)
        #expect(list.first?.through == "2026-01-30")        // en yenisi başta
        #expect(list.last?.through == "2026-01-07")         // en eskisi düştü
    }

    @Test func damgaSilinir() {
        let a = stamp("2026-11-30", at: "A"), b = stamp("2026-10-31", at: "B")
        let left = AccountReconcile.removeStamp([a, b], a)
        #expect(left.map(\.through) == ["2026-10-31"])
        // Eşleşme yoksa liste aynı kalır
        #expect(AccountReconcile.removeStamp([b], a).count == 1)
    }

    @Test func tazelikEsigi() {
        let fresh = AccountReconcile.state(account([stamp("2026-12-01")]), [], asOf: "2026-12-13")
        #expect(fresh.status == .ok && fresh.staleDays == 12 && fresh.verifiedThrough == "2026-12-01")

        let old = AccountReconcile.state(account([stamp("2026-10-01")]), [], asOf: "2026-12-13")
        #expect(old.status == .stale && old.staleDays == 73)

        let never = AccountReconcile.state(account([]), [], asOf: "2026-12-13")
        #expect(never.status == .none && never.staleDays == nil && never.verifiedThrough == nil)

        // Tam eşikte hâlâ taze
        let edge = AccountReconcile.state(account([stamp("2026-10-29")]), [], asOf: "2026-12-13")
        #expect(edge.staleDays == AccountReconcile.staleDays && edge.status == .ok)
    }

    @Test func sonIslemGelecekTarihliyiSaymaz() {
        let txs = [
            tx(["id": "1", "accountId": "b", "date": "2026-12-05"]),
            tx(["id": "2", "accountId": "b", "date": "2026-12-20"]),          // planlı
            tx(["id": "3", "accountId": "x", "date": "2026-12-10"]),          // başka hesap
            tx(["id": "4", "toAccountId": "b", "date": "2026-12-08", "type": "transfer"]),
            tx(["id": "5", "accountId": "b", "date": "2026-12-09", "deleted_at": "N"]),  // silinmiş
        ]
        #expect(AccountReconcile.lastEntryDate(txs, accountId: "b", asOf: "2026-12-13") == "2026-12-08")
        #expect(AccountReconcile.lastEntryDate([], accountId: "b", asOf: "2026-12-13") == nil)
    }

    @Test func damgayiYazanDuzeltmeGeriBulunur() {
        let fix = tx(["id": "f", "accountId": "b", "date": "2026-11-30", "amount": 120.5,
                      "type": "expense", "systemKind": "reconciliation"])
        let other = tx(["id": "o", "accountId": "b", "date": "2026-11-30", "amount": 120.5, "type": "expense"])
        let s = stamp("2026-11-30", diff: -120.5)
        #expect(AccountReconcile.stampCorrection([other, fix], accountId: "b", stamp: s)?.id == "f")
        // Fark yoksa düzeltme de yok
        #expect(AccountReconcile.stampCorrection([fix], accountId: "b", stamp: stamp("2026-11-30")) == nil)
        // Başka gün ya da başka tutar eşleşmez
        #expect(AccountReconcile.stampCorrection([fix], accountId: "b", stamp: stamp("2026-11-29", diff: -120.5)) == nil)
        #expect(AccountReconcile.stampCorrection([fix], accountId: "b", stamp: stamp("2026-11-30", diff: -999)) == nil)
    }

    @Test func farkKurusHassasiyetinde() {
        #expect(AccountReconcile.delta(actual: 1120.5, balance: 1000) == 120.5)
        #expect(AccountReconcile.delta(actual: 1000, balance: 1000.004) == 0)
        #expect(AccountReconcile.round2(1000.555) == 1000.56)
    }
}
