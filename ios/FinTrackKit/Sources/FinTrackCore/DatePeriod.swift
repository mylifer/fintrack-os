import Foundation

/// Dönem seçimi — web PeriodTabs (Günlük / Haftalık / Aylık / Yıllık / Tüm Zamanlar)
/// + ‹ › ile önceki/sonraki dönem. `offset` 0 = içinde bulunulan dönem.
public struct DatePeriod: Hashable, Sendable {
    public enum Kind: String, CaseIterable, Sendable {
        case daily, weekly, monthly, yearly, all
        public var label: String {
            switch self {
            case .daily: "Gün"
            case .weekly: "Hafta"
            case .monthly: "Ay"
            case .yearly: "Yıl"
            case .all: "Tümü"
            }
        }
    }

    public var kind: Kind
    public var offset: Int

    public init(_ kind: Kind = .all, offset: Int = 0) {
        self.kind = kind
        self.offset = offset
    }

    /// [başlangıç, bitiş] günleri ("yyyy-MM-dd"); tüm zamanlar için nil.
    public func range(today: String = DateUtil.today()) -> (from: String, to: String)? {
        let cal = DateUtil.calendar
        guard let now = DateUtil.parseDay(today) else { return nil }
        switch kind {
        case .all:
            return nil
        case .daily:
            let d = cal.date(byAdding: .day, value: offset, to: now)!
            return (DateUtil.day(d), DateUtil.day(d))
        case .weekly:
            let start = cal.dateInterval(of: .weekOfYear, for: now)!.start
            let s = cal.date(byAdding: .day, value: offset * 7, to: start)!
            let e = cal.date(byAdding: .day, value: 6, to: s)!
            return (DateUtil.day(s), DateUtil.day(e))
        case .monthly:
            let start = cal.dateInterval(of: .month, for: now)!.start
            let s = cal.date(byAdding: .month, value: offset, to: start)!
            let e = cal.date(byAdding: .day, value: -1, to: cal.date(byAdding: .month, value: 1, to: s)!)!
            return (DateUtil.day(s), DateUtil.day(e))
        case .yearly:
            let y = cal.component(.year, from: now) + offset
            return DateUtil.yearRange(y)
        }
    }

    /// Başlık: "Bugün", "1–7 Ara 2026", "Aralık 2026", "2026", "Tüm zamanlar"
    public func title(today: String = DateUtil.today()) -> String {
        guard let r = range(today: today) else { return "Tüm zamanlar" }
        switch kind {
        case .all: return "Tüm zamanlar"
        case .daily:
            if offset == 0 { return "Bugün" }
            if offset == -1 { return "Dün" }
            return DateUtil.display(r.from, "d MMMM yyyy")
        case .weekly:
            let sameMonth = r.from.prefix(7) == r.to.prefix(7)
            let a = DateUtil.display(r.from, sameMonth ? "d" : "d MMM")
            return "\(a)–\(DateUtil.display(r.to, "d MMM yyyy"))"
        case .monthly:
            return DateUtil.display(r.from, "LLLL yyyy").capitalized(with: Locale(identifier: "tr_TR"))
        case .yearly:
            return String(r.from.prefix(4))
        }
    }

    public func contains(_ date: String, today: String = DateUtil.today()) -> Bool {
        guard let r = range(today: today) else { return true }
        return DateUtil.isInRange(date, r.from, r.to)
    }
}
