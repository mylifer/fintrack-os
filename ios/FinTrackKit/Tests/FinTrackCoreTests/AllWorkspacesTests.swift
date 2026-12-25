import Testing
@testable import FinTrackCore

/* Web src/lib/all-workspaces.test.ts ile aynı girdiler. */

private func tx(_ id: String, _ type: String, _ amount: Double, account: String, ws: String,
                _ extra: JSONObject = [:]) -> Transaction {
    var raw: JSONObject = ["id": .string(id), "type": .string(type), "amount": .number(amount), "currency": "TRY",
                           "date": "2026-12-10", "accountId": .string(account), "description": "",
                           "isInstallment": false, "createdAt": "2026-12-10", "workspaceId": .string(ws)]
    for (k, v) in extra { raw[k] = v }
    return Transaction(raw: raw)
}

private func wsCat(_ id: String, _ name: String = "Market", ws: String? = nil, scope: String = "expense",
                 parent: String? = nil) -> Category {
    Category(raw: ["id": .string(id), "name": .string(name), "icon": "x", "color": "#000", "scope": .string(scope),
                   "parentId": JSONValue(parent), "isSystem": false, "sortOrder": 0, "workspaceId": JSONValue(ws)])
}

@Suite("Tüm alanlar — alanlar arası transfer")
struct AllWorkspacesTransferTests {
    let out = tx("o", "expense", 15_000, account: "kisisel", ws: "K",
                 ["workspaceTransferId": "L", "peerWorkspaceId": "E", "categoryId": "xfer"])
    let inc = tx("i", "income", 15_000, account: "ev", ws: "E", ["workspaceTransferId": "L", "peerWorkspaceId": "K"])
    let market = tx("m", "expense", 500, account: "ev", ws: "E", ["categoryId": "market"])

    @Test func pairBecomesOneTransfer() {
        let merged = AllWorkspaces.mergeTransfers([out, inc, market])
        #expect(merged.map(\.id) == ["o", "m"])
        let t = merged[0]
        #expect(t.type == .transfer && t.accountId == "kisisel" && t.toAccountId == "ev" && t.amount == 15_000)
        #expect(t.categoryId == nil && t.workspaceTransferId == nil)
        // Transfer gelir/gider sayılmaz: dönemin gideri yalnız market.
        let flow = Calc.periodFlow(merged, from: "2026-12-01", to: "2026-12-31", fx: fx, asOf: "2026-12-31")
        #expect(flow.expense == 500 && flow.income == 0)
    }

    @Test func balancesUnchanged() {
        let before = [out, inc, market]
        let after = AllWorkspaces.mergeTransfers(before)
        for id in ["kisisel", "ev"] {
            #expect(Calc.transactionEffect(accountId: id, currency: .TRY, after, fx: fx)
                    == Calc.transactionEffect(accountId: id, currency: .TRY, before, fx: fx))
        }
    }

    @Test func singleLegUntouched() {
        #expect(AllWorkspaces.mergeTransfers([out, market]).map(\.id) == ["o", "m"])
        #expect(AllWorkspaces.mergeTransfers([out, market])[0].type == .expense)
    }

    @Test func debtPaymentLegKept() {
        let pay = tx("p", "transfer", 15_000, account: "ev", ws: "E", ["workspaceTransferId": "L", "debtId": "d"])
        let merged = AllWorkspaces.mergeTransfers([out, inc, pay])
        #expect(merged.map(\.id) == ["o", "p"])
        #expect(merged[1].debtId == "d")
    }
}

@Suite("Tüm alanlar — kategoriler adına göre birleşir")
struct AllWorkspacesCategoryTests {
    let order = ["K", "E"]

    @Test func sameNameMerges() {
        let r = AllWorkspaces.mergeCategories([wsCat("mE", "market ", ws: "E"), wsCat("kira", "Kira", ws: "E"), wsCat("mK", ws: "K")],
                                              order: order, defaultWorkspaceId: "K")
        #expect(Set(r.categories.map(\.id)) == ["kira", "mK"])
        #expect(r.alias == ["mE": "mK"])
    }

    @Test func differentScopeOrParentStaysApart() {
        let r = AllWorkspaces.mergeCategories([
            wsCat("e1", "Diğer", ws: "K"), wsCat("i1", "Diğer", ws: "E", scope: "income"),
            wsCat("p1", "Ev", ws: "K"), wsCat("p2", "Araç", ws: "E"),
            wsCat("c1", "Bakım", ws: "K", parent: "p1"), wsCat("c2", "Bakım", ws: "E", parent: "p2"),
        ], order: order, defaultWorkspaceId: "K")
        #expect(r.alias.isEmpty)
    }

    @Test func childrenFollowMergedParent() {
        let r = AllWorkspaces.mergeCategories([
            wsCat("pE", "Ulaşım", ws: "E"), wsCat("yE", "Yakıt", ws: "E", parent: "pE"), wsCat("oE", "Otopark", ws: "E", parent: "pE"),
            wsCat("pK", "Ulaşım", ws: "K"), wsCat("yK", "Yakıt", ws: "K", parent: "pK"),
        ], order: order, defaultWorkspaceId: "K")
        #expect(r.alias["pE"] == "pK" && r.alias["yE"] == "yK")
        #expect(r.categories.first { $0.id == "oE" }?.parentId == "pK")
    }

    @Test func legacyRowCountsAsDefault() {
        let r = AllWorkspaces.mergeCategories([wsCat("mE", ws: "E"), wsCat("old")], order: order, defaultWorkspaceId: "K")
        #expect(r.alias == ["mE": "old"])
        #expect(Set(r.categories.map(\.id)) == ["old"])
    }

    @Test func remapTransactions() {
        let a = tx("a", "expense", 10, account: "x", ws: "E", ["categoryId": "mE"])
        let b = tx("b", "expense", 100, account: "x", ws: "E", [
            "categoryId": "kira",
            "categorySplits": .array([.object(["categoryId": "kira", "amount": 60]), .object(["categoryId": "mE", "amount": 40])]),
        ])
        let out = AllWorkspaces.remapCategories([a, b], alias: ["mE": "mK"])
        #expect(out[0].categoryId == "mK")
        #expect(out[1].categorySplits?.map(\.categoryId) == ["kira", "mK"])
    }
}
