import Foundation
import FinTrackCore

// Tekrarlayanlar ve yaklaşan ödemeler

extension AppModel {
    // MARK: Tekrarlayanlar

    public var dueRecurring: [RecurringTransaction] { settledRecurring.filter { Recurrence.isDue($0) } }

    /// Kaçırılan tüm dönemler için işlem yaz, sonra imleci ilerlet (web approveRecurring).
    /// Kimlikler deterministik: aynı dönem web'de de onaylandıysa kopya oluşmaz.
    public func approveRecurring(_ r: RecurringTransaction) async throws {
        let today = DateUtil.today()
        let existing = Set(all.transactions.filter(\.isLive).map(\.id))
        let out = Recurrence.approve(r, asOf: today, existingIds: existing,
                                     workspaceId: r.workspaceId ?? activeWorkspaceId, fx: fx, now: Self.nowISO())
        try await batched {
            for t in out.transactions { try await write(t, in: \.transactions) }
            try await write(out.template, in: \.recurring)
        }
    }

    public func skipRecurring(_ r: RecurringTransaction) async throws {
        try await write(Recurrence.skip(r, asOf: DateUtil.today()), in: \.recurring)
    }

    /// Duraklat / sürdür. Sürdürürken duraklatılan dönemler "bekleyen" sayılmaz:
    /// imleç bugünden önceyse bugün ya da sonrasındaki ilk döneme alınır (web
    /// resumedNextDue, ödeme denetimi #9).
    public func setRecurringActive(_ r: RecurringTransaction, _ active: Bool) async throws {
        var t = r
        t.isActive = active
        if active && !r.isActive {
            t.nextDueDate = Recurrence.resumedNextDue(r, asOf: DateUtil.today())
        }
        try await write(t, in: \.recurring)
    }

    // MARK: Yaklaşanlar

    public struct Upcoming: Identifiable, Hashable, Sendable {
        public enum Kind: Hashable, Sendable { case recurring, planned, cardDue }
        public var id: String
        public var kind: Kind
        public var title: String
        public var date: String
        public var amount: Double
        public var currency: CurrencyCode
        public var type: TransactionType
        public var refId: String

        public init(id: String, kind: Kind, title: String, date: String, amount: Double,
                    currency: CurrencyCode, type: TransactionType, refId: String) {
            self.id = id; self.kind = kind; self.title = title; self.date = date
            self.amount = amount; self.currency = currency; self.type = type; self.refId = refId
        }
    }

    /// Önümüzdeki `days` gün (bugün hariç): sırası gelecek tekrarlayanlar, onay
    /// bekleyecek planlı işlemler, ödenmemiş kart ekstrelerinin son ödeme günleri.
    public func upcoming(days: Int = 7) -> [Upcoming] {
        let today = DateUtil.today()
        guard let t = DateUtil.parseDay(today),
              let h = DateUtil.calendar.date(byAdding: .day, value: days, to: t) else { return [] }
        let horizon = DateUtil.day(h)
        var out: [Upcoming] = []
        for r in settledRecurring where r.isActive {
            for d in Recurrence.occurrences(r, asOf: horizon) where d > today {
                out.append(.init(id: "r:\(r.id):\(d)", kind: .recurring, title: r.name, date: d,
                                 amount: r.amount, currency: r.currency, type: r.type, refId: r.id))
            }
        }
        for tx in upcomingApprovals {
            out.append(.init(id: "t:\(tx.id)", kind: .planned,
                             title: tx.description.isEmpty ? (category(tx.categoryId)?.name ?? tx.type.label) : tx.description,
                             date: String(tx.date.prefix(10)), amount: tx.amount, currency: tx.currency,
                             type: tx.type, refId: tx.id))
        }
        for a in activeAccounts where a.type == .credit_card {
            guard let s = cardStatements(a, count: 1).statements.first, let due = s.dueDate,
                  due >= today, due <= horizon, s.status == .open || s.status == .partial else { continue }
            out.append(.init(id: "c:\(a.id):\(due)", kind: .cardDue, title: "\(a.name) son ödeme", date: due,
                             amount: max(0, Money.sub(s.total, s.paid)), currency: a.currency, type: .transfer, refId: a.id))
        }
        return out.sorted { $0.date != $1.date ? $0.date < $1.date : $0.title < $1.title }
    }
}
