import Foundation
import Testing
@testable import FinTrackCore

private func account(_ id: String, _ name: String, _ cur: String = "TRY") -> Account {
    Account(raw: ["id": .string(id), "name": .string(name), "type": "checking", "currency": .string(cur), "initialBalance": 0, "color": "#000000"])
}
private func category(_ id: String, _ scope: String) -> FinTrackCore.Category {
    FinTrackCore.Category(raw: ["id": .string(id), "name": .string(id), "scope": .string(scope), "icon": "tag", "color": "#000000", "sortOrder": 1])
}

/// "Tek cümleyle yaz": cümle → form (web quick-fill.test.ts karşılığı). Cümlenin
/// okunması ortak test setinde ("quick").
@Suite("tek cümleyle yaz")
struct QuickFillTests {
    let ctx = QuickFill.Context(
        accounts: [account("bonus", "Garanti Bonus"), account("nakit", "Nakit"), account("usd", "Dolar", "USD"), account("vadeli", "Garanti Vadeli")],
        categories: [category("market", "expense"), category("maas", "income")],
        people: [Person(raw: ["id": "p1", "name": "Shell", "role": "recipient"])],
        index: Suggestions.Index([
            tx(["description": "MİGROS", "categoryId": "market", "accountId": "nakit", "amount": 90]),
            tx(["description": "Maaş", "type": "income", "categoryId": "maas", "accountId": "nakit", "amount": 5]),
        ]))
    var base: QuickFill {
        var d = TransactionDraft()
        d.accountId = "nakit"
        d.date = DateUtil.parseDay("2026-12-26")!
        return QuickFill(d)
    }
    func fill(_ s: String, _ b: QuickFill? = nil) -> QuickFill {
        QuickFill.build(ctx.parse(s, today: "2026-12-26"), base: b ?? base, ctx)
    }

    @Test func formuDoldurur() {
        let f = fill("dün migros 250,50 bonus")
        #expect(f.description == "MİGROS" && f.amountText == "250,5" && f.accountId == "bonus")
        #expect(f.categoryId == "market" && f.day == "2026-12-25" && f.type == .expense && f.installments == 1)
        #expect(fill("Shell 1500").recipientId == "p1")
        #expect(fill("Migros 1200 6 taksit").installments == 6)
        #expect(fill("Migros iade 100").amountText == "-100")
    }

    @Test func turGecmistenGelir() {
        let f = fill("maaş 50000")
        #expect(f.type == .income && f.categoryId == "maas" && f.amountText == "50000")
        // Tür yazılmadı, geçmişte yok: formun türü kalır
        #expect(fill("Kitap 90").type == .expense)
    }

    @Test func transferdeKaynakHedefleAyniOlmaz() {
        let f = fill("nakite 500")
        #expect(f.type == .transfer && f.toAccountId == "nakit" && f.accountId == nil && f.categoryId == nil)
        let g = fill("bonustan nakite 500")
        #expect(g.accountId == "bonus" && g.toAccountId == "nakit")
    }

    @Test func paraBirimiUyusmazsaTutarYazilmaz() {
        let e = ctx.parse("Netflix 20 dolar bonus", today: "2026-12-26")
        #expect(QuickFill.build(e, base: base, ctx).amountText == "")
        #expect(QuickFill.hint(e, account: ctx.accounts[0])?.contains("$") == true)
        #expect(fill("Netflix 20 dolar").accountId == "usd")
        #expect(QuickFill.hint(ctx.parse("Kitap 90 garanti", today: "2026-12-26"), account: ctx.accounts[1])?.contains("garanti") == true)
    }

    @Test func elleDegistirilenEzilmez() {
        let last = fill("migros 250")
        var form = last
        form.accountId = "bonus"        // kullanıcı hesabı kendisi seçti
        form.categoryId = nil           // kategoriyi kaldırdı
        let out = form.merged(last: last, next: fill("migros 275"))
        #expect(out.accountId == "bonus" && out.categoryId == nil && out.amountText == "275")
        // Cümle silinince dokunulmayan alanlar eski hâline döner
        let back = form.merged(last: last, next: base)
        #expect(back.amountText == "" && back.description == "" && back.accountId == "bonus")
    }

    @Test func taslagaYazilir() {
        var d = TransactionDraft()
        d.tags = ["Tatil"]
        fill("dün migros 250 bonus").write(to: &d)
        #expect(d.amount == 250 && d.accountId == "bonus" && d.tags == ["Tatil"] && DateUtil.day(d.date) == "2026-12-25")
        #expect(d.validationError() == nil)
    }
}
