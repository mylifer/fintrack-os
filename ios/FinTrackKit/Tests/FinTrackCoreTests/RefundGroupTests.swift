import Testing
@testable import FinTrackCore

/* Web src/lib/utils/refund-target.ts: taksitli alımda "İade işle" grubun
   toplamı üzerinden çalışır; iade 1. taksite bağlanır, sınır grup düzeyindedir. */

@Suite("taksitli alımın iadesi")
struct RefundGroupTests {
    /// 6.000 TL'lik 6 taksitli alım (her taksit 1.000 TL)
    let group: [Transaction] = (1...6).map { i in
        tx(["id": .string("g\(i)"), "type": "expense", "amount": 1000, "amountTry": 1000, "categoryId": "c",
            "description": "Telefon", "isInstallment": true, "installGroupId": "G",
            "installIndex": .number(Double(i)), "installTotal": 6])
    }

    @Test func hedefGrubunToplami() {
        let t = Refund.target(group[2], in: group)
        #expect(t.anchor.id == "g1")
        #expect(t.total == 6000 && t.refunded == 0 && t.remaining == 6000)
        #expect(t.installments == 6)
    }

    @Test func tamIadeTumAlimi1TaksiteBaglar() throws {
        let r = try Refund.make(group[2], amount: nil, date: "2026-01-20", all: group, fx: fx, now: "n", id: "r")
        #expect(r.amount == -6000 && r.refundOfId == "g1" && !r.isInstallment)
        #expect(Refund.remaining(group[4], in: group + [r]) == 0)
    }

    @Test func sinirGrupDuzeyinde() throws {
        let p = try Refund.make(group[2], amount: 1000, date: "2026-01-20", all: group, fx: fx, now: "n", id: "p")
        #expect(p.refundOfId == "g1")
        // Başka taksitten açılınca önceki iade sayılır; alım tutarı aşılamaz
        #expect(Refund.remaining(group[4], in: group + [p]) == 5000)
        #expect(throws: Refund.RefundError.exceeds(5000)) {
            try Refund.make(group[4], amount: 5500, date: "2026-01-21", all: group + [p], fx: fx, now: "n")
        }
        // Eski veride bir ara taksite bağlı iade de grubun sınırına sayılır
        let legacy = tx(["id": "l", "type": "expense", "amount": -500, "refundOfId": "g3"])
        #expect(Refund.remaining(group[0], in: group + [p, legacy]) == 4500)
    }

    @Test func tekilAlimDegismez() {
        let single = tx(["id": "s", "type": "expense", "amount": 1000])
        let t = Refund.target(single, in: [single] + group)
        #expect(t.anchor.id == "s" && t.total == 1000 && t.installments == 0)
    }
}

@Suite("transfer: kaynak ile hedef")
struct TransferSameAccountTests {
    private func transfer(from: String?, to: String?) -> TransactionDraft {
        var d = TransactionDraft()
        d.type = .transfer
        d.amountText = "100"
        d.accountId = from
        d.toAccountId = to
        return d
    }

    @Test func ayniHesapKaydedilemez() {
        #expect(transfer(from: "a", to: "a").validationError() == TransactionDraft.sameAccountError)
        #expect(TransactionDraft.sameAccountError == "Kaynak ile hedef aynı hesap olamaz.")
        #expect(transfer(from: "a", to: "b").validationError() == nil)
    }

    @Test func kaynakHedefeDonunceHedefTemizlenir() {
        var d = transfer(from: "a", to: "b")
        d.accountId = "b"
        d.clearTargetIfSameAsSource()
        #expect(d.toAccountId == nil)
        #expect(d.validationError() == "Hedef hesabı seçin.")

        var other = transfer(from: "a", to: "b")
        other.accountId = "c"
        other.clearTargetIfSameAsSource()
        #expect(other.toAccountId == "b")
    }
}
