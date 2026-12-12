import Foundation
import Testing
@testable import FinTrackCore

/* Web sell-limit-timeline.test.ts (findNewOversell) ve sell-ledger.test.ts
   (planSellResync) ile aynı girdiler. */

private func t(_ id: String, _ type: String, _ q: Double, _ d: String,
               asset: String = "GOLD_GRAM", extra: JSONObject = [:]) -> InvestmentTransaction {
    var raw: JSONObject = ["id": .string(id), "type": .string(type), "asset": .string(asset), "quantity": .number(q),
                           "pricePerUnit": 0, "date": .string(d), "createdAt": .string(d + "T10:00:00.000Z")]
    for (k, v) in extra { raw[k] = v }
    return InvestmentTransaction(raw: raw)
}

private func with(_ x: InvestmentTransaction, _ fields: JSONObject) -> InvestmentTransaction {
    var raw = x.raw
    for (k, v) in fields { raw[k] = v }
    return InvestmentTransaction(raw: raw)
}

@Suite("yatırım — yeni aşım engeli")
struct OversellTests {
    let before = [t("b1", "buy", 10, "2026-01-10"), t("s1", "sell", 8, "2026-02-01")]

    @Test func alimSilinceSatisAsimaDuser() {
        let p = InvestmentTrade.findNewOversell(before: before, after: before.filter { $0.id != "b1" }, assets: ["GOLD_GRAM"])
        #expect(p?.sale.id == "s1")
        #expect(p?.held == 0)
    }

    @Test func alimAzaltilinca() {
        func edit(_ q: Double) -> [InvestmentTransaction] { before.map { $0.id == "b1" ? with($0, ["quantity": .number(q)]) : $0 } }
        #expect(InvestmentTrade.findNewOversell(before: before, after: edit(5), assets: ["GOLD_GRAM"])?.held == 5)
        #expect(InvestmentTrade.findNewOversell(before: before, after: edit(8), assets: ["GOLD_GRAM"]) == nil)
    }

    @Test func alimSatistanSonrayaTasininca() {
        let after = before.map { $0.id == "b1" ? with($0, ["date": "2026-03-01"]) : $0 }
        #expect(InvestmentTrade.findNewOversell(before: before, after: after, assets: ["GOLD_GRAM"])?.sale.id == "s1")
    }

    @Test func eskiAsimTekBasinaEngelDegil() {
        let broken = before + [t("s2", "sell", 5, "2026-03-01")]
        let fix = broken.map { $0.id == "s2" ? with($0, ["quantity": 3]) : $0 }
        #expect(InvestmentTrade.findNewOversell(before: broken, after: fix, assets: ["GOLD_GRAM"]) == nil)
        #expect(InvestmentTrade.findNewOversell(before: broken, after: broken, assets: ["GOLD_GRAM"]) == nil)
    }

    @Test func mesajSenDilinde() {
        let p = InvestmentTrade.findNewOversell(before: before, after: before.filter { $0.id != "b1" }, assets: ["GOLD_GRAM"])!
        let m = InvestmentTrade.oversellMessage(p, changedId: "b1")
        #expect(m.hasPrefix("Bu değişiklikle "))
        #expect(m.hasSuffix("Önce o satışı düzelt ya da sil."))
        #expect(InvestmentTrade.oversellMessage(p, changedId: "s1").hasSuffix("daha fazlasını satamazsın."))
    }
}

@Suite("yatırım — sonraki satışın defterini yeniden hesapla")
struct SellResyncTests {
    let sale = t("s", "sell", 1000, "2026-02-01", asset: "TEFAS:AFA", extra: [
        "pricePerUnit": 2, "targetAccountId": "acc", "linkedTransactionId": "sr", "pnlLinkedTransactionId": "pr",
    ])

    func row(_ id: String, _ amount: Double, type: String = "income", extra: JSONObject = [:]) -> Transaction {
        var raw: JSONObject = ["id": .string(id), "type": .string(type), "amount": .number(amount), "currency": "TRY",
                               "date": "2026-02-01", "accountId": "acc", "description": "", "isInstallment": false,
                               "createdAt": "c", "updatedAt": "c"]
        for (k, v) in extra { raw[k] = v }
        return Transaction(raw: raw)
    }

    func buy(_ price: Double) -> InvestmentTransaction {
        t("b", "buy", 1000, "2026-01-01", asset: "TEFAS:AFA", extra: ["pricePerUnit": .number(price)])
    }

    func ctx(_ invs: [InvestmentTransaction], _ ledger: [Transaction]) -> InvestmentTrade.SellResyncContext {
        var n = 0
        return .init(investments: invs, ledger: ledger, fx: FX(), fundTax: .init(), categories: [],
                     newId: { n += 1; return "new-\(n)" }, now: "now")
    }

    func fix(_ r: InvestmentTrade.SellResyncResult?) -> InvestmentTrade.SellResync? {
        if case .fix(let f)? = r { return f }
        return nil
    }

    func isManual(_ r: InvestmentTrade.SellResyncResult?) -> Bool {
        if case .manual? = r { return true }
        return false
    }

    @Test func alimDuzelinceKarVeAnaparaDegisir() throws {
        let r = try #require(fix(InvestmentTrade.planSellResync(sale, ctx([buy(1.5), sale], [row("sr", 1000), row("pr", 1000)]))))
        #expect(r.pnlFrom == 1000 && r.pnlTo == 500)
        guard r.changes.count == 2,
              case .patch(let b0, let a0) = r.changes[0], case .patch(let b1, let a1) = r.changes[1] else {
            Issue.record("iki satır düzeltmesi bekleniyordu"); return
        }
        #expect(b0.id == "sr" && a0.amount == 1500 && a0.amountTry == 1500)
        #expect(a0.description.hasPrefix("1.000 AFA Satışı (maliyet; satış bedeli "))
        #expect(b1.id == "pr" && a1.type == .income && a1.amount == 500)
    }

    @Test func satirlarDogruysaDegisiklikYok() {
        #expect(InvestmentTrade.planSellResync(sale, ctx([buy(1), sale], [row("sr", 1000), row("pr", 1000)])) == nil)
    }

    @Test func karZararaDonerseTurDegisir() throws {
        let r = try #require(fix(InvestmentTrade.planSellResync(sale, ctx([buy(2.5), sale], [row("sr", 1000), row("pr", 1000)]))))
        #expect(r.pnlTo == -500)
        guard case .patch(_, let a1) = r.changes[1] else { Issue.record("düzeltme yok"); return }
        #expect(a1.type == .expense && a1.amount == 500)
    }

    @Test func maliyetBedeleEsitseKarSatiriSilinir() throws {
        let r = try #require(fix(InvestmentTrade.planSellResync(sale, ctx([buy(2), sale], [row("sr", 1000), row("pr", 1000)]))))
        #expect(r.changes.contains { if case .delete(let x) = $0 { return x.id == "pr" }; return false })
        #expect(r.linkPatch["pnlLinkedTransactionId"] == .null)
    }

    @Test func karSatiriYokkenYeniSatirAcar() throws {
        let noPnl = with(sale, ["pnlLinkedTransactionId": .null])
        let r = try #require(fix(InvestmentTrade.planSellResync(noPnl, ctx([buy(1), noPnl], [row("sr", 2000)]))))
        let created = r.changes.compactMap { c -> Transaction? in if case .create(let x) = c { return x }; return nil }
        #expect(created.count == 1)
        #expect(r.linkPatch["pnlLinkedTransactionId"] == .string(created[0].id))
        #expect(created[0].description == "AFA Satış Kârı" && created[0].amount == 1000)
    }

    @Test func borcaBagliYaDaBolunmusSatirElleKontrol() {
        let r1 = InvestmentTrade.planSellResync(sale, ctx([buy(1.5), sale], [row("sr", 1000, extra: ["debtId": "d"]), row("pr", 1000)]))
        #expect(isManual(r1))
        let splits: JSONValue = .array([.object(["categoryId": "a", "amount": 1]), .object(["categoryId": "b", "amount": 1])])
        let r2 = InvestmentTrade.planSellResync(sale, ctx([buy(1.5), sale], [row("sr", 1000), row("pr", 1000, extra: ["categorySplits": splits])]))
        #expect(isManual(r2))
    }

    @Test func birKurusFarkDegisiklikSayilmaz() {
        #expect(InvestmentTrade.planSellResync(sale, ctx([buy(1), sale], [row("sr", 1000.01), row("pr", 999.99)])) == nil)
    }

    @Test func bagsizEskiSatisaDokunmaz() {
        let old = with(sale, ["linkedTransactionId": .null])
        #expect(InvestmentTrade.planSellResync(old, ctx([old], [])) == nil)
    }

    @Test func yalnizSonrakiSatislar() {
        let c = ctx([buy(1.5), sale], [row("sr", 1000), row("pr", 1000)])
        #expect(InvestmentTrade.laterSaleFixes(assets: ["TEFAS:AFA"], fromDate: "2026-01-01",
                                               fromCreatedAt: "2026-01-01T10:00:00.000Z", skipId: "b", c).count == 1)
        #expect(InvestmentTrade.laterSaleFixes(assets: ["TEFAS:AFA"], fromDate: "2026-03-01",
                                               fromCreatedAt: "x", skipId: "b", c).isEmpty)
        #expect(InvestmentTrade.laterSaleFixes(assets: ["GOLD_GRAM"], fromDate: "2026-01-01",
                                               fromCreatedAt: "x", skipId: nil, c).isEmpty)
    }
}
