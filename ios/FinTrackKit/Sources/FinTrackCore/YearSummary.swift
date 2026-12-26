import Foundation

/// Yıl Özeti — web src/lib/reports/year-summary.ts birebir (ortak test setinde
/// "year"). Aylık Özet'in yıllık hâli, aynı hesap kuralları: taksit alım ayına
/// toplu, yalnız gerçekleşenler, mutabakat hariç, "Fon getirileri" kapalıyken
/// satış kâr/zararı hariç. Devam eden yılda geçen yıl aynı güne kadar kırpılır.
public struct YearSummary: Sendable {
    public struct Flow: Sendable, Equatable {
        public var income: Double
        public var expense: Double
        public var net: Double
        /// net / gelir × 100; gelir yoksa nil
        public var savingsRate: Double?
    }
    public struct Month: Sendable, Identifiable {
        /// "yyyy-MM"
        public var month: String
        public var income: Double
        public var expense: Double
        public var future: Bool
        public var id: String { month }
    }
    public struct CategoryRow: Sendable, Identifiable {
        public var categoryId: String?
        public var amount: Double
        /// Toplam gider içindeki payı, %
        public var share: Double
        /// geçen yıla göre % değişim; geçen yıl yoksa ya da 0 ise nil
        public var change: Double?
        public var id: String { categoryId ?? "__none__" }
    }
    /// En çok ödenen yer (alıcı, yoksa işyeri)
    public struct Place: Sendable, Identifiable {
        public var key: String
        public var name: String
        public var amount: Double
        public var count: Int
        public var id: String { key }
    }

    public var year: Int
    public var partial: Bool
    public var current: Flow
    /// Geçen yılda hiç kayıt yoksa nil: "%100 arttı" denmesin
    public var previous: Flow?
    public var months: [Month]
    public var topMonth: (month: String, expense: Double)?
    public var bestMonth: (month: String, net: Double)?
    public var avgExpense: Double
    public var categories: [CategoryRow]
    public var places: [Place]
    public var largest: [Transaction]
    public var txCount: Int

    /// Ocak ayında "yıl özeti" biten yıldır.
    public static func defaultYear(today: String = DateUtil.today()) -> Int {
        (Int(today.prefix(4)) ?? 0) - (today.dropFirst(5).prefix(2) == "01" ? 1 : 0)
    }

    /// `reportTransactions`: taksitleri toplanmış liste (AppModel.reportTransactions).
    public static func build(_ reportTransactions: [Transaction], year: Int, people: [Person], fx: FX,
                             includeRealizedPnl: Bool = true,
                             asOf: String = DateUtil.today()) -> YearSummary {
        let ledger = Calc.excludeFuture(reportTransactions, asOf: asOf).filter {
            !Calc.isReconciliation($0) && (includeRealizedPnl || !Statistics.isRealizedInvestmentPnl($0))
        }
        let monthDay = String(asOf.prefix(10).suffix(5)), thisMonth = String(asOf.prefix(7))
        let partial = asOf.prefix(4) == String(year) && monthDay < "12-31"
        let day = partial ? monthDay : "12-31"
        func range(_ y: Int) -> (from: String, to: String) { ("\(y)-01-01", "\(y)-\(day)") }
        func flow(_ r: (from: String, to: String)) -> Flow {
            let f = Calc.periodFlow(ledger, from: r.from, to: r.to, fx: fx, asOf: asOf)
            return Flow(income: f.income, expense: f.expense, net: f.net,
                        savingsRate: f.income > 0 ? f.net / f.income * 100 : nil)
        }
        let cur = range(year), prev = range(year - 1)
        let curTxs = ledger.filter { DateUtil.isInRange($0.date, cur.from, cur.to) }
        let prevTxs = ledger.filter { DateUtil.isInRange($0.date, prev.from, prev.to) }
        let current = flow(cur)

        let months = (1...12).map { i -> Month in
            let m = "\(year)-" + String(format: "%02d", i)
            let f = Calc.periodFlow(curTxs, from: "\(m)-01", to: "\(m)-31", fx: fx, asOf: asOf)
            return Month(month: m, income: f.income, expense: f.expense, future: m > thisMonth)
        }
        let used = months.filter { $0.income != 0 || $0.expense != 0 }
        var top: (month: String, expense: Double)?
        for m in used where m.expense > 0 && m.expense > (top?.expense ?? 0) { top = (m.month, m.expense) }
        // "En çok biriktirdiğin ay" yarım kalan ay olmasın: gideri henüz tamamlanmadı
        var best: (month: String, net: Double)?
        for m in used where m.month != thisMonth {
            let net = Money.sub(m.income, m.expense)
            if net > (best?.net ?? 0) { best = (m.month, net) }
        }

        let byCat = Calc.expenseByCategory(curTxs, fx: fx), byPrev = Calc.expenseByCategory(prevTxs, fx: fx)
        let catTotal = byCat.values.reduce(0) { $0 + max(0, Money.toMinor($1)) }
        // Eşit tutarda web'deki gibi ilk görülme sırası (Map ekleme sırası)
        var firstSeen: [String: Int] = [:]
        for t in curTxs where t.type == .expense && t.icon == nil {
            for sl in Calc.categorySlices(t) where firstSeen[sl.categoryId ?? ""] == nil {
                firstSeen[sl.categoryId ?? ""] = firstSeen.count
            }
        }
        let categories = byCat.filter { $0.value > 0 }
            .sorted { a, b in
                a.value != b.value ? a.value > b.value : (firstSeen[a.key] ?? .max) < (firstSeen[b.key] ?? .max)
            }
            .map { k, v in
                CategoryRow(categoryId: k.isEmpty ? nil : k, amount: v,
                            share: catTotal > 0 ? Double(Money.toMinor(v)) / Double(catTotal) * 100 : 0,
                            change: prevTxs.isEmpty ? nil : MonthlySummary.pctChange(v, byPrev[k] ?? 0))
            }

        let names = Dictionary(people.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let spend = curTxs.filter { $0.type == .expense && $0.icon == nil && Calc.isFlow($0, asOf: asOf) }
        var order: [String] = []
        var places: [String: (name: String, minor: Int, count: Int)] = [:]
        for t in spend {
            guard let name = t.recipientId.flatMap({ names[$0] }) ?? t.merchant, !name.isEmpty else { continue }
            let key = name.lowercased(with: Locale(identifier: "tr_TR"))
            if places[key] == nil { order.append(key); places[key] = (name, 0, 0) }
            places[key]!.minor += Money.toMinor(fx.baseAmount(t))
            if t.amount > 0 { places[key]!.count += 1 }
        }
        let topPlaces = order.enumerated()
            .map { (offset: $0.offset, key: $0.element, p: places[$0.element]!) }
            .filter { $0.p.minor > 0 }
            .sorted { $0.p.minor != $1.p.minor ? $0.p.minor > $1.p.minor : $0.offset < $1.offset }
            .prefix(5)
            .map { Place(key: $0.key, name: $0.p.name, amount: Money.toMajor($0.p.minor), count: $0.p.count) }

        let largest = spend.filter { $0.amount > 0 }.enumerated()
            .map { (offset: $0.offset, t: $0.element, base: fx.baseAmount($0.element)) }
            .sorted { $0.base != $1.base ? $0.base > $1.base : $0.offset < $1.offset }
            .prefix(5).map { $0.t }

        let elapsed = partial ? Int(monthDay.prefix(2)) ?? 12 : 12
        // Kayıtlar yıl ortasında başladıysa boş aylar ortalamayı düşürmesin
        let firstUsed = used.first.flatMap { Int($0.month.suffix(2)) } ?? 1
        let spanned = Double(max(1, elapsed - firstUsed + 1))
        return YearSummary(
            year: year, partial: partial, current: current,
            previous: prevTxs.contains { $0.type != .transfer } ? flow(prev) : nil,
            months: months, topMonth: top, bestMonth: best,
            avgExpense: Money.toMajor(Money.safeInt(Money.jsRound(Double(Money.toMinor(current.expense)) / spanned))),
            categories: Array(categories), places: Array(topPlaces), largest: Array(largest),
            txCount: curTxs.filter { $0.type != .transfer }.count)
    }
}

/// "Bankalara ne ödedim?" — web src/lib/reports/bank-fees.ts: kategorisi "Banka
/// Giderleri" (ya da altı) olan her gider; değilse açıklaması bankaya özgü masraf
/// (gecikme faizi, KKDF, kart aidatı, EFT ücreti …). "Ücret"/"aidat" tek başına
/// yetmez; mevduat stopajı sayılmaz. İade edilen aidat toplamdan düşer.
public enum BankFees {
    public enum Kind: String, Sendable, CaseIterable {
        case interest, card, tax, service
        public var label: String {
            switch self {
            case .interest: "Faizler"
            case .card: "Kart aidatı"
            case .tax: "Faiz vergileri (KKDF, BSMV)"
            case .service: "Komisyon ve ücretler"
            }
        }
    }

    private static func re(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p) }
    nonisolated(unsafe) private static let tax = re(#"\b(kkdf|bsmv)\b"#)
    nonisolated(unsafe) private static let card = re(#"\bkart[a-z0-9_]* (yillik )?(uyelik )?(aidat|ucret)|\byillik kart|\bkart uyelik|\bkart aidat"#)
    nonisolated(unsafe) private static let membership = re(#"\byillik (uyelik|ucret|aidat)|\buyelik (ucret|aidat)"#)
    nonisolated(unsafe) private static let interest = re(#"\b(donem|gecikme|gec odeme|temerrut|nakit avans|akdi|alisveris|kredi karti|kart|kmh|ek hesap|kredili mevduat)( [a-z0-9_]+)? faiz"#)
    nonisolated(unsafe) private static let service = re(#"\b(eft|havale|fast|swift|atm|para cekme|para transfer[a-z0-9_]*|nakit avans|hesap isletim|sms|ekstre|mkk|banka|bankacilik|kart basim)( [a-z0-9_]+)? (ucret|masraf|komisyon|aidat)"#)

    static func kind(description: String, merchant: String?, bankCategory: Bool, card isCard: Bool) -> Kind? {
        let f = BankRules.foldText(description)
        func has(_ r: NSRegularExpression) -> Bool { r.firstMatch(in: f, range: NSRange(f.startIndex..., in: f)) != nil }
        if has(tax) { return .tax }
        if has(interest) { return .interest }
        if has(card) || (has(membership) && (bankCategory || (isCard && (merchant ?? "").isEmpty))) { return .card }
        if has(service) { return .service }
        guard bankCategory else { return nil }
        return f.contains("faiz") ? .interest : f.contains("aidat") || f.contains("uyelik") ? .card : .service
    }

    public struct Item: Sendable, Identifiable {
        public var kind: Kind
        public var amount: Double
        public var id: Kind { kind }
    }
    public struct Summary: Sendable {
        public var total: Double
        /// Büyükten küçüğe
        public var kinds: [Item]
    }

    /// `transactions`: taksitleri toplanmamış liste (web gibi).
    public static func build(_ transactions: [Transaction], year: Int, categories: [Category], accounts: [Account],
                             fx: FX, asOf: String = DateUtil.today()) -> Summary {
        let bank = Calc.expandCategoryIds(categories.filter { BankRules.foldText($0.name) == "banka giderleri" }.map(\.id), categories)
        let cards = Set(accounts.filter { $0.type == .credit_card }.map(\.id))
        let y = String(year)
        var order: [Kind] = []
        var minor: [Kind: Int] = [:]
        for t in transactions where t.date.hasPrefix(y) && t.type == .expense && t.debtId == nil && t.icon == nil
            && t.workspaceTransferId == nil && !Calc.isReconciliation(t) && Calc.isPosted(t, asOf: asOf) {
            for s in Calc.categorySlices(t) {
                guard let k = kind(description: t.description, merchant: t.merchant,
                                   bankCategory: s.categoryId.map(bank.contains) ?? false, card: cards.contains(t.accountId))
                else { continue }
                if minor[k] == nil { order.append(k) }
                minor[k, default: 0] += Money.toMinor(s.amountTry ?? fx.toBaseTry(s.amount, t.currency))
            }
        }
        let kinds = order.enumerated().filter { minor[$0.element] != 0 }
            .sorted { minor[$0.element]! != minor[$1.element]! ? minor[$0.element]! > minor[$1.element]! : $0.offset < $1.offset }
            .map { Item(kind: $0.element, amount: Money.toMajor(minor[$0.element]!)) }
        return Summary(total: Money.toMajor(minor.values.reduce(0, +)), kinds: kinds)
    }
}
