import Foundation

/* ── Raporların dönem modeli ─────────────────────────────────────────────────
   Web karşılığı: src/lib/reports/period.ts (Preset, PRESET_UNIT, presetAnchor,
   getPresetRange, formatPresetLabel).

   Hazır dönemler bir "çapa" (anchor) üzerinden çalışır: `offset` çapayı kendi
   biriminde kaydırır, aralık hep o çapadan hesaplanır. Böylece tek yerden hem
   "Bu ay" hem "Son 3 ay" ileri geri gezilebilir olur.

   "Tümü" sabittir: aralığı yoktur (nil), gezinti şeridi gizlenir.
──────────────────────────────────────────────────────────────────────────── */
public struct ReportPeriod: Hashable, Sendable {
    public enum Preset: String, CaseIterable, Sendable {
        case today, thisWeek, thisMonth, lastMonth, threeMonths, thisYear, allTime

        public var label: String {
            switch self {
            case .today: "Bugün"
            case .thisWeek: "Bu hafta"
            case .thisMonth: "Bu ay"
            case .lastMonth: "Geçen ay"
            case .threeMonths: "Son 3 ay"
            case .thisYear: "Bu yıl"
            case .allTime: "Tümü"
            }
        }

        /// ‹ › gezintisinin birimi; nil ise dönem sabittir (web PRESET_UNIT).
        public var unit: Calendar.Component? {
            switch self {
            case .today: .day
            case .thisWeek: .weekOfYear
            case .thisMonth, .lastMonth, .threeMonths: .month
            case .thisYear: .year
            case .allTime: nil
            }
        }
    }

    public var preset: Preset
    public var offset: Int

    public init(_ preset: Preset = .thisMonth, offset: Int = 0) {
        self.preset = preset
        self.offset = offset
    }

    public var canNavigate: Bool { preset.unit != nil }

    /// Nakit akışı çubuklarının en az / en çok ay sayısı: tek güne ya da haftaya
    /// bakarken bile seyir görünsün, "Tümü"de de grafik okunaksız uzamasın.
    static let minMonths = 6
    static let maxMonths = 12

    private func anchor(_ today: String) -> Date {
        let now = DateUtil.parseDay(today) ?? Date()
        guard offset != 0, let unit = preset.unit else { return now }
        return DateUtil.calendar.date(byAdding: unit, value: offset, to: now) ?? now
    }

    private static func monthRange(_ d: Date) -> (from: String, to: String) {
        DateUtil.monthRange(MonthYear.current(d))
    }

    /// Dönemin [başlangıç, bitiş] günleri; "Tümü"de nil.
    public func range(today: String = DateUtil.today()) -> (from: String, to: String)? {
        let cal = DateUtil.calendar
        let now = anchor(today)
        switch preset {
        case .allTime:
            return nil
        case .today:
            let d = DateUtil.day(now)
            return (d, d)
        case .thisWeek:
            guard let week = cal.dateInterval(of: .weekOfYear, for: now),
                  let end = cal.date(byAdding: .day, value: 6, to: week.start) else { return nil }
            return (DateUtil.day(week.start), DateUtil.day(end))
        case .thisMonth:
            return Self.monthRange(now)
        case .lastMonth:
            guard let d = cal.date(byAdding: .month, value: -1, to: now) else { return nil }
            return Self.monthRange(d)
        case .threeMonths:
            guard let start = cal.date(byAdding: .month, value: -2, to: now) else { return nil }
            return (Self.monthRange(start).from, Self.monthRange(now).to)
        case .thisYear:
            return DateUtil.yearRange(cal.component(.year, from: now))
        }
    }

    /// Gezinilen dönemin adı — "Bugün", "1–7 Ara 2026", "Aralık 2026",
    /// "Eki – Ara 2026", "2026", "Tüm zamanlar".
    public func title(today: String = DateUtil.today()) -> String {
        guard let r = range(today: today) else { return "Tüm zamanlar" }
        switch preset {
        case .allTime:
            return "Tüm zamanlar"
        case .today:
            if offset == 0 { return "Bugün" }
            if offset == -1 { return "Dün" }
            return DateUtil.display(r.from, "d MMMM yyyy")
        case .thisWeek:
            let sameMonth = r.from.prefix(7) == r.to.prefix(7)
            return "\(DateUtil.display(r.from, sameMonth ? "d" : "d MMM"))–\(DateUtil.display(r.to, "d MMM yyyy"))"
        case .thisMonth, .lastMonth:
            return DateUtil.display(r.from, "LLLL yyyy").capitalized(with: Locale(identifier: "tr_TR"))
        case .threeMonths:
            return "\(DateUtil.display(r.from, "MMM")) – \(DateUtil.display(r.to, "MMM yyyy"))"
        case .thisYear:
            return String(r.from.prefix(4))
        }
    }

    /// Nakit akışı çubukları ve kategori trendi için dönemin ayları (eskiden
    /// yeniye). Kısa dönemlerde en az `minMonths` aya geriye uzatılır, uzun
    /// dönemlerde son `maxMonths` ay tutulur.
    public func months(today: String = DateUtil.today()) -> [MonthYear] {
        let endDay = range(today: today)?.to ?? today
        // Bitiş ileri bir tarihse (dönem sürüyor) bugünün ayında dur
        let end = MonthYear.current(DateUtil.parseDay(min(endDay, today)) ?? Date())
        let startDay = range(today: today)?.from
        var count = Self.minMonths
        if let startDay, let s = DateUtil.parseDay(startDay), let e = DateUtil.parseDay(min(endDay, today)) {
            let months = DateUtil.calendar.dateComponents([.month], from: s, to: e).month ?? 0
            count = months + 1
        } else {
            count = Self.maxMonths   // Tümü
        }
        count = max(Self.minMonths, min(Self.maxMonths, count))
        var out: [MonthYear] = [end]
        while out.count < count { out.insert(out[0].previous, at: 0) }
        return out
    }
}
