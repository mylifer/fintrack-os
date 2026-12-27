import Foundation

/* ── Seyahatler — web src/lib/trips/index.ts ile aynı kural (ortak sette "trips") ──
   O günlerdeki harcamalar kendiliğinden sayılır; bağ türetilir, işlemlere yazılmaz.
   Borç ödemesi, abonelik ve düzenli ödeme (şablonu olan ya da her ay benzer günde benzer
   tutarla yinelenen; ör. kira) sayılmaz, `skipped`te gösterilir. Elle düzeltme kuraldan
   üstündür. Bağlı iade, iade ettiği alışverişle aynı yere sayılır.
   ──────────────────────────────────────────────────────────────────────────────── */
public enum Trips {
    public enum Status: String, Sendable { case upcoming, active, past }
    public enum SkipReason: String, Sendable { case debt, subscription, regular, manual }

    public struct Skipped: Hashable, Sendable, Identifiable {
        public var tx: Transaction
        public var reason: SkipReason
        public var id: String { tx.id }
    }

    public struct CategoryRow: Hashable, Sendable, Identifiable {
        public var categoryId: String?
        public var amount: Double
        public var share: Double
        public var id: String { categoryId ?? "" }
    }

    public struct Summary: Sendable {
        public var status: Status
        /// Seyahatin uzunluğu ve bugüne kadar geçen günleri
        public var days: Int
        public var elapsed: Int
        /// Sayılan harcamalar ve o günlerde olup sayılmayanlar, yeni → eski
        public var items: [Transaction]
        public var skipped: [Skipped]
        public var total: Double
        /// Seyahat günlerinin dışında ödenenler (önceden alınan bilet, otel)
        public var outside: Double
        /// Yalnız seyahat günlerindeki harcama ÷ geçen gün; başlamadıysa nil
        public var daily: Double?
        public var categories: [CategoryRow]
    }

    public struct Input: Sendable {
        /// Installments.collapse'tan geçmiş defter (seyahatin alanındaki satırlar)
        public var transactions: [Transaction]
        public var recurring: [RecurringTransaction]
        public var fx: FX
        public var asOf: String

        public init(transactions: [Transaction], recurring: [RecurringTransaction], fx: FX, asOf: String = DateUtil.today()) {
            self.transactions = transactions
            self.recurring = recurring
            self.fx = fx
            self.asOf = asOf
        }
    }

    /// Kira zammı ya da değişken fatura düzenli ödemeyi "düzensiz" yapmasın
    static let regularMaxRatio = 2.0
    static let regularWindowMonths = 6

    /// Elle düzeltme listelerindeki kimlik: taksitli alışverişte grup, değilse satır
    public static func key(_ t: Transaction) -> String {
        if let g = t.installGroupId, !g.isEmpty { return g }
        return t.id
    }

    private enum Place { case counted, skipped(SkipReason) }

    /// Bir satırın seyahatteki yeri; nil = seyahatle ilgisi yok
    private struct Rules {
        let trip: Trip
        let asOf: String
        let included: Set<String>, excluded: Set<String>
        let byId: [String: Transaction]
        let recipients: Set<String>
        let texts: [[String]]
        let regular: Set<String>

        init(_ trip: Trip, _ input: Input) {
            self.trip = trip
            asOf = input.asOf
            included = Set(trip.includedIds)
            excluded = Set(trip.excludedIds)
            byId = Dictionary(input.transactions.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
            let templates = input.recurring.filter { $0.isLive && $0.type == .expense }
            recipients = Set(templates.compactMap(\.recipientId).filter { !$0.isEmpty })
            texts = templates.map { [RecurringDetect.keyText($0.name), RecurringDetect.keyText($0.description)].filter { !$0.isEmpty } }

            // Şablonu olmayan düzenli ödemeler: seyahat günlerindeki satırların son 6 aydaki benzerleri
            var groups: [String: [Transaction]] = [:]
            for t in input.transactions where Self.inDays(t, trip) {
                if let k = RecurringDetect.groupKey(t) { groups[k] = [] }
            }
            if !groups.isEmpty,
               let from = DateUtil.parseDay(trip.startDate).flatMap({ DateUtil.calendar.date(byAdding: .month, value: -Trips.regularWindowMonths, to: $0) }).map(DateUtil.day) {
                let accounts = Set(input.transactions.lazy.filter { Self.inDays($0, trip) }.map(\.accountId))
                for t in input.transactions where accounts.contains(t.accountId) {
                    let d = String(t.date.prefix(10))
                    if d < from || d > trip.endDate { continue }
                    if let k = RecurringDetect.groupKey(t), groups[k] != nil { groups[k]?.append(t) }
                }
            }
            regular = Set(groups.filter { RecurringDetect.isMonthlyPattern($0.value.sorted { $0.date < $1.date }, maxRatio: Trips.regularMaxRatio) }.keys)
        }

        static func inDays(_ t: Transaction, _ trip: Trip) -> Bool {
            let d = String(t.date.prefix(10))
            return d >= trip.startDate && d <= trip.endDate
        }

        func original(_ t: Transaction) -> Transaction? { t.refundOfId.flatMap { byId[$0] } }

        func place(_ t: Transaction) -> Place? {
            guard t.type == .expense, t.isLive, (t.icon ?? "").isEmpty, Calc.isFlow(t, asOf: asOf) else { return nil }
            let key = Trips.key(t), original = self.original(t)
            if included.contains(key) { return .counted }
            if excluded.contains(key) { return Self.inDays(original ?? t, trip) ? .skipped(.manual) : nil }
            if let original, original.id != t.id, original.refundOfId == nil { return place(original) }
            guard Self.inDays(t, trip) else { return nil }
            if t.debtId != nil { return .skipped(.debt) }
            if Subscriptions.isSubscriptionTx(t) { return .skipped(.subscription) }
            if hasTemplate(t) || RecurringDetect.groupKey(t).map({ regular.contains($0) }) == true { return .skipped(.regular) }
            return .counted
        }

        private func hasTemplate(_ t: Transaction) -> Bool {
            if let r = t.recipientId, recipients.contains(r) { return true }
            let text = RecurringDetect.keyText(t.description)
            return texts.contains { RecurringSettle.textMatches($0, text) }
        }
    }

    public static func status(_ t: Trip, asOf: String = DateUtil.today()) -> Status {
        t.startDate > asOf ? .upcoming : t.endDate < asOf ? .past : .active
    }

    static func dayCount(_ from: String, _ to: String) -> Int { Deposit.daysBetween(from, to) + 1 }

    /// Aynı gün içindeki sıra korunur
    private static func newestFirst<T>(_ rows: [T], _ date: (T) -> String) -> [T] {
        rows.enumerated().sorted { a, b in
            let da = date(a.element).prefix(10), db = date(b.element).prefix(10)
            return da != db ? da > db : a.offset < b.offset
        }.map(\.element)
    }

    public static func summary(_ trip: Trip, _ input: Input) -> Summary {
        let rules = Rules(trip, input)
        var items: [Transaction] = [], skipped: [Skipped] = []
        var totalMinor = 0, daysMinor = 0
        for t in input.transactions {
            switch rules.place(t) {
            case nil: continue
            case .skipped(let reason): skipped.append(Skipped(tx: t, reason: reason))
            case .counted:
                items.append(t)
                let minor = Money.toMinor(input.fx.baseAmount(t))
                totalMinor += minor
                // İade, iade ettiği alışverişin gününe yazılır
                if Rules.inDays(rules.original(t) ?? t, trip) { daysMinor += minor }
            }
        }
        let status = Self.status(trip, asOf: input.asOf)
        let days = max(1, dayCount(trip.startDate, trip.endDate))
        let elapsed = status == .past ? days : status == .upcoming ? 0 : dayCount(trip.startDate, input.asOf)

        let byCat = Calc.expenseByCategory(items, fx: input.fx).filter { $0.value > 0 }
            .sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }
        let catTotal = byCat.reduce(0) { $0 + Money.toMinor($1.value) }
        return Summary(
            status: status, days: days, elapsed: elapsed,
            items: newestFirst(items) { $0.date }, skipped: newestFirst(skipped) { $0.tx.date },
            total: Money.toMajor(totalMinor), outside: Money.toMajor(totalMinor - daysMinor),
            daily: elapsed > 0 ? Money.toMajor(Money.safeInt(Money.jsRound(Double(daysMinor) / Double(elapsed)))) : nil,
            categories: byCat.map { c in
                CategoryRow(categoryId: c.key.isEmpty ? nil : c.key, amount: c.value,
                            share: catTotal > 0 ? Double(Money.toMinor(c.value)) / Double(catTotal) * 100 : 0)
            })
    }

    /// Bir harcamayı elle ekler / çıkarır. Kuralın zaten verdiği sonuç için listeye
    /// yazılmaz: tarih sonradan değişirse kural yine işlesin.
    public static func setMember(_ trip: Trip, _ tx: Transaction, _ member: Bool, _ input: Input) -> Trip {
        let k = key(tx)
        var out = trip
        out.includedIds.removeAll { $0 == k }
        out.excludedIds.removeAll { $0 == k }
        var auto = false
        if case .counted? = Rules(out, input).place(tx) { auto = true }
        if member && !auto { out.includedIds.append(k) }
        if !member && auto { out.excludedIds.append(k) }
        return out
    }

    /// Süren → yaklaşan (yakın önce) → biten (yeni önce)
    public static func sorted(_ trips: [Trip], asOf: String = DateUtil.today()) -> [Trip] {
        func rank(_ s: Status) -> Int { s == .active ? 0 : s == .upcoming ? 1 : 2 }
        return trips.sorted { a, b in
            let sa = status(a, asOf: asOf), sb = status(b, asOf: asOf)
            if sa != sb { return rank(sa) < rank(sb) }
            if a.startDate != b.startDate { return sa == .upcoming ? a.startDate < b.startDate : a.startDate > b.startDate }
            return a.name.compare(b.name, locale: Locale(identifier: "tr_TR")) == .orderedAscending
        }
    }
}
