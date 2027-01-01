import Foundation
import Testing
@testable import FinTrackCore

/* Web ile iPhone'un ORTAK test seti: Golden/girdi.json iki uygulamada da
   hesaplanır, Golden/sonuc.json beklenir. Sonucu web üretir
   (src/lib/ortak-kurallar.test.ts); burada elle değiştirilmez. Kırılırsa web
   kuralı değişmiş, Swift karşılığı geride kalmış demektir. */
@Suite("ortak kurallar (web = iPhone)")
struct SharedRulesTests {
    private static func load(_ name: String) throws -> JSONObject {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Golden/\(name).json")
        return try JSONDecoder().decode(JSONObject.self, from: Data(contentsOf: url))
    }

    private func rows(_ o: JSONObject, _ key: String) -> [JSONObject] { (o[key]?.array ?? []).compactMap(\.object) }
    private func n(_ v: Double) -> JSONValue { .number(v) }

    /// İki ağacın farkları ("yol: beklenen ≠ bulunan"); sayılar kuruş altı toleransla
    private func diff(_ path: String, _ want: JSONValue?, _ got: JSONValue?) -> [String] {
        switch (want, got) {
        case let (.number(a)?, .number(b)?):
            return abs(a - b) < 0.001 ? [] : ["\(path): \(a) ≠ \(b)"]
        case let (.array(a)?, .array(b)?):
            if a.count != b.count { return ["\(path): \(a.count) ≠ \(b.count) öğe"] }
            return a.indices.flatMap { diff("\(path)[\($0)]", a[$0], b[$0]) }
        case let (.object(a)?, .object(b)?):
            return Set(a.keys).union(b.keys).sorted().flatMap { diff("\(path).\($0)", a[$0], b[$0]) }
        default:
            return want == got ? [] : ["\(path): \(String(describing: want)) ≠ \(String(describing: got))"]
        }
    }

    @Test func ayniGirdiAyniSonuc() throws {
        let g = try Self.load("girdi"), want = try Self.load("sonuc")
        let asOf = g.str("asOf") ?? "", horizon = g.str("horizon") ?? ""
        let r = g["rates"]?.object ?? [:]
        let fx = FX(rates: FXRates(usdTry: r.num("usdTry") ?? 0, eurTry: r.num("eurTry") ?? 0, gbpTry: r.num("gbpTry") ?? 0))
        let txs = rows(g, "transactions").map(Transaction.init(raw:))
        let accounts = rows(g, "accounts").map(Account.init(raw:))
        let categories = rows(g, "categories").map(Category.init(raw:))
        let months = (g["months"]?.array ?? []).compactMap(\.string)
        func my(_ m: String) -> MonthYear { MonthYear(month: Int(m.suffix(2)) ?? 1, year: Int(m.prefix(4)) ?? 0) }

        let posted = Calc.excludeFuture(txs, asOf: asOf)
        var balances: [String: Double] = [:]
        for a in accounts { balances[a.id] = Calc.balance(of: a, posted: posted, fx: fx) }
        let withPending = Calc.withPendingInstallments(accounts, balances: balances, txs, asOf: asOf)

        var got: JSONObject = [:]
        got["accounts"] = .array(accounts.map { a in
            let b = balances[a.id] ?? 0
            return .object(["id": .string(a.id), "balance": n(b), "pending": n(Calc.pendingInstallments(a, txs, asOf: asOf)),
                            "available": n(Calc.availableCredit(a, balance: b, txs, asOf: asOf))])
        })
        got["netWorth"] = n(Calc.netWorth(accounts, balances: balances, fx: fx))
        got["netWorthAll"] = n(Calc.netWorth(accounts, balances: withPending, fx: fx))
        got["flows"] = .array(months.map { m in
            let f = Calc.monthlyFlow(txs, my(m), fx: fx, asOf: asOf)
            return .object(["month": .string(m), "income": n(f.income), "expense": n(f.expense), "net": n(f.net)])
        })
        got["expenseByCategory"] = .object(Calc.amountByCategory(posted, type: .expense, fx: fx).mapValues(n))
        got["incomeByCategory"] = .object(Calc.amountByCategory(posted, type: .income, fx: fx).mapValues(n))
        let budgets = rows(g, "budgets").map(Budget.init(raw:))
        got["budgets"] = .array(months.flatMap { m in
            budgets.map { b -> JSONValue in
                let s = Calc.enrichBudget(b, txs, my(m), categories: categories, fx: fx, asOf: asOf)
                return .object(["id": .string(b.id), "month": .string(m), "spent": n(s.spent), "carryover": n(s.carryover),
                                "limit": n(s.limit), "remaining": n(s.remaining), "status": .string(s.status.rawValue)])
            }
        })
        got["deposits"] = .array(rows(g, "deposits").map { d in
            let t = Deposit.Terms(rate: d.num("rate") ?? 0, start: d.str("start") ?? "", end: d.str("end") ?? "", taxPct: d.num("taxPct") ?? 0)
            let p = Deposit.project(d.num("principal") ?? 0, t, asOf: asOf)
            return .object(["days": n(Double(p.days)), "gross": n(p.gross), "tax": n(p.tax), "net": n(p.net),
                            "maturityValue": n(p.maturityValue), "accruedNet": n(p.accruedNet),
                            "daysLeft": n(Double(p.daysLeft)), "matured": .bool(p.matured)])
        })
        got["interest"] = .array(rows(g, "interest").map { i in
            let s = InterestTax.split(i.num("amount") ?? 0, ratePct: i.num("rate") ?? 0,
                                      mode: InterestTax.Mode(rawValue: i.str("mode") ?? "") ?? .net)
            return .object(["gross": n(s.gross), "tax": n(s.tax), "net": n(s.net)])
        })
        let range = (g["cardRange"]?.array ?? []).compactMap(\.string)
        got["cards"] = .array(rows(g, "cards").map { c in
            let days = CardDays(statementDay: c.int("statementDay"), dueDay: c.int("dueDay"), gapDays: c.int("gapDays"),
                                holidayRule: c.str("holidayRule").flatMap(HolidayRule.init(rawValue:)))
            let ov = (c["overrides"]?.object ?? [:]).mapValues { v in
                CycleOverride(statementDate: v.object?.str("statementDate"), dueDate: v.object?.str("dueDate"))
            }
            return .array(CardCycles.cardCycles(days, overrides: ov, from: range[0], to: range[1]).map { x in
                .string("\(x.month) \(x.from) \(x.closing) \(x.dueDate ?? "-") \(x.closingShifted) \(x.dueShifted) \(x.invalid)")
            })
        })
        let templates = rows(g, "recurring").map(RecurringTransaction.init(raw:))
        let settled = RecurringSettle.settle(templates, transactions: txs, asOf: asOf)
        got["recurring"] = .array(templates.enumerated().map { i, t in
            .object(["id": .string(t.id), "occurrences": .array(Recurrence.occurrences(t, asOf: horizon).map { .string($0) }),
                     "after": .string(Recurrence.nextDueAfter(t, asOf: asOf)),
                     "firstId": .string(Recurrence.transactionId(templateId: t.id, date: t.nextDueDate)),
                     "settledNext": .string(settled.recurring[i].nextDueDate),
                     "settledPeriods": n(Double(settled.periods[t.id] ?? 0))])
        })

        got["activity"] = .array(rows(g, "activity").map { a in
            ActivityLog.row(table: a.str("table") ?? "", prev: a["prev"]?.object, next: a["next"]?.object ?? [:],
                            at: asOf, id: "k1", batchId: "g1").map { .object($0) } ?? .null
        })

        let subs = Subscriptions.groupSubscriptions(rows(g, "subscriptions").map(Transaction.init(raw:)), fx: fx)
        let calendar = ["2026-12", "2027-01", "2027-02"].flatMap {
            SubscriptionRenewals.calendar(subs, recurring: templates, month: $0, today: asOf, fx: fx)
        }
        let next = SubscriptionRenewals.next(subs, recurring: templates, today: asOf, fx: fx)
        got["subscriptions"] = .object([
            "calendar": .array(calendar.map { i -> JSONValue in
                .object(["id": .string(i.id), "group": .string(i.groupKey), "amount": n(i.amount),
                         "amountTry": n(i.amountTry), "kind": .string("\(i.kind)")])
            }),
            "next": .object(next.mapValues { .string($0.date) }),
        ])

        let q = g["quick"]?.object ?? [:]
        let quickAccounts = rows(q, "accounts").map {
            QuickEntry.AccountRef(id: $0.str("id") ?? "", name: $0.str("name") ?? "", currency: CurrencyCode(rawValue: $0.str("currency") ?? "") ?? .TRY)
        }
        let places = Set((q["places"]?.array ?? []).compactMap(\.string))
        got["quick"] = .array((q["lines"]?.array ?? []).compactMap(\.string).map { line in
            let e = QuickEntry.parse(line, accounts: quickAccounts, today: q.str("today") ?? "", places: places)
            var o: JSONObject = [:]
            o["line"] = .string(line)
            o["type"] = JSONValue(e.type?.rawValue)
            o["refund"] = .bool(e.refund)
            o["amount"] = JSONValue(e.amount)
            o["currency"] = JSONValue(e.currency?.rawValue)
            o["date"] = JSONValue(e.date)
            o["accountId"] = JSONValue(e.accountId)
            o["toAccountId"] = JSONValue(e.toAccountId)
            o["installments"] = JSONValue(e.installments.map { Double($0) })
            o["description"] = .string(e.description)
            o["ambiguous"] = JSONValue(e.ambiguous)
            return .object(o)
        })

        let y = g["year"]?.object ?? [:]
        let yearTxs = txs + rows(y, "transactions").map(Transaction.init(raw:))
        // Uygulama Yıl Özeti'ne AppModel.reportTransactions'ı (taksitleri toplanmış liste) verir
        let yearReport = Installments.collapse(yearTxs, fx: fx)
        let yearCats = categories + rows(y, "categories").map(Category.init(raw:))
        let people = rows(y, "people").map(Person.init(raw:))
        func flow(_ f: YearSummary.Flow) -> JSONValue {
            .object(["income": n(f.income), "expense": n(f.expense), "net": n(f.net), "savingsRate": JSONValue(f.savingsRate)])
        }
        got["year"] = .array((y["years"]?.array ?? []).compactMap(\.double).map { v in
            let s = YearSummary.build(yearReport, year: Int(v), people: people, fx: fx, asOf: asOf)
            let fees = BankFees.build(yearTxs, year: Int(v), categories: yearCats, accounts: accounts, fx: fx, asOf: asOf)
            var o: JSONObject = [:]
            o["year"] = n(v)
            o["partial"] = .bool(s.partial)
            o["current"] = flow(s.current)
            o["previous"] = JSONValue.null
            if let p = s.previous { o["previous"] = flow(p) }
            o["months"] = .array(s.months.map { m -> JSONValue in
                .object(["month": .string(m.month), "income": n(m.income), "expense": n(m.expense), "future": .bool(m.future)])
            })
            o["topMonth"] = JSONValue.null
            if let t = s.topMonth { o["topMonth"] = .object(["month": .string(t.month), "expense": n(t.expense)]) }
            o["bestMonth"] = JSONValue.null
            if let b = s.bestMonth { o["bestMonth"] = .object(["month": .string(b.month), "net": n(b.net)]) }
            o["avgExpense"] = n(s.avgExpense)
            o["categories"] = .array(s.categories.map { c -> JSONValue in
                .object(["categoryId": JSONValue(c.categoryId), "amount": n(c.amount), "share": n(c.share), "change": JSONValue(c.change)])
            })
            o["places"] = .array(s.places.map { p -> JSONValue in
                .object(["key": .string(p.key), "name": .string(p.name), "amount": n(p.amount), "count": n(Double(p.count))])
            })
            o["largest"] = .array(s.largest.map { .string($0.id) })
            o["txCount"] = n(Double(s.txCount))
            o["fees"] = .object(["total": n(fees.total), "kinds": .array(fees.kinds.map { k -> JSONValue in
                .object(["kind": .string(k.kind.rawValue), "amount": n(k.amount)])
            })])
            return .object(o)
        })
        let tr = g["trips"]?.object ?? [:]
        let trips = rows(tr, "trips").map(Trip.init(raw:))
        let tripInput = Trips.Input(transactions: Installments.collapse(rows(tr, "transactions").map(Transaction.init(raw:)), fx: fx),
                                    recurring: rows(tr, "recurring").map(RecurringTransaction.init(raw:)), fx: fx, asOf: asOf)
        func ids(_ a: [String]) -> JSONValue { .array(a.map { .string($0) }) }
        var tripsOut: JSONObject = [:]
        tripsOut["order"] = ids(Trips.sorted(trips, asOf: asOf).map(\.id))
        tripsOut["summaries"] = .array(trips.map { t -> JSONValue in
            let s = Trips.summary(t, tripInput)
            var o: JSONObject = [:]
            o["status"] = .string(s.status.rawValue)
            o["days"] = n(Double(s.days))
            o["elapsed"] = n(Double(s.elapsed))
            o["items"] = ids(s.items.map(\.id))
            o["skipped"] = .array(s.skipped.map { ids([$0.tx.id, $0.reason.rawValue]) })
            o["total"] = n(s.total)
            o["outside"] = n(s.outside)
            o["daily"] = JSONValue(s.daily)
            o["categories"] = .array(s.categories.map { c -> JSONValue in
                .object(["categoryId": JSONValue(c.categoryId), "amount": n(c.amount), "share": n(c.share)])
            })
            return .object(o)
        })
        tripsOut["changes"] = .array(try rows(tr, "changes").map { c -> JSONValue in
            let trip = try #require(trips.first { $0.id == c.str("trip") })
            let tx = try #require(tripInput.transactions.first { $0.id == c.str("tx") })
            let out = Trips.setMember(trip, tx, c.flag("member") ?? false, tripInput)
            return .object(["includedIds": ids(out.includedIds), "excludedIds": ids(out.excludedIds)])
        })
        got["trips"] = .object(tripsOut)
        got["backup"] = .object(BackupFile.tables.mapValues { .string($0) })

        let d = diff("", .object(want), .object(got))
        #expect(d.isEmpty, "\(d.prefix(40).joined(separator: "\n"))")
    }
}
