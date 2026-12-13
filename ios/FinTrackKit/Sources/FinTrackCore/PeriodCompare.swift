import Foundation

/* ── Karşılaştırma dönemi ────────────────────────────────────────────────────
   Web karşılığı: src/lib/utils/period-compare.ts ('previous' kipi).

   Hemen önceki aralık. Aralık TAM takvim aylarıysa (Bu ay, Son 3 ay, Bu yıl)
   aynı sayıda önceki tam ay: Eylül → 1–31 Ağustos (gün sayısıyla kaydırmak
   2–31 Ağustos verirdi). Diğer aralıklarda aynı uzunlukta önceki günler
   (10 günlük aralık → önceki 10 gün).

   SÜREN DÖNEM: aralık bugün henüz bitmediyse (from ≤ asOf < to) içinde yalnız
   bugüne kadarki günler vardır; bunu önceki TAM dönemle kıyaslamak her dönem
   başında "harcama düştü %67" gösterir. Kıyas aralığı da aynı geçen süreye
   kırpılır:
     - takvim ayına hizalı kıyasta aynı ay gününe kadar (1–10 Ara ↔ 1–10 Kas;
       kısa ayda ay sonuna),
     - diğerlerinde geçen gün sayısı kadar (Pzt–Per ↔ Pzt–Per).
   Net varlık gibi STOK değerlerde kullanılmaz: onlar dönem sonuyla kıyaslanır.
──────────────────────────────────────────────────────────────────────────── */
public enum PeriodCompare {
    public typealias Range = (from: String, to: String)

    /// `asOf` verilirse ve aralık henüz bitmediyse kıyas aralığı da aynı geçen
    /// süreye kırpılır — akış (gelir/gider) kıyasları için.
    public static func previous(_ range: Range, asOf: String? = nil) -> Range {
        let prev = full(range)
        guard let asOf else { return prev }
        return clipToElapsed(range, prev, asOf: asOf)
    }

    static func full(_ range: Range) -> Range {
        let cal = DateUtil.calendar
        guard let from = DateUtil.parseDay(range.from), let to = DateUtil.parseDay(range.to) else { return range }
        if cal.component(.day, from: from) == 1, isLastDayOfMonth(to) {
            let months = (cal.dateComponents([.month], from: from, to: to).month ?? 0) + 1
            guard let f = cal.date(byAdding: .month, value: -months, to: from),
                  let t = cal.date(byAdding: .month, value: -months, to: to) else { return range }
            return (DateUtil.day(f), DateUtil.day(endOfMonth(t)))
        }
        let days = (cal.dateComponents([.day], from: from, to: to).day ?? 0) + 1
        guard let f = cal.date(byAdding: .day, value: -days, to: from),
              let t = cal.date(byAdding: .day, value: -1, to: from) else { return range }
        return (DateUtil.day(f), DateUtil.day(t))
    }

    static func clipToElapsed(_ range: Range, _ prev: Range, asOf: String) -> Range {
        guard range.from <= asOf, asOf < range.to else { return prev }
        let cal = DateUtil.calendar
        guard let from = DateUtil.parseDay(range.from), let prevFrom = DateUtil.parseDay(prev.from),
              let now = DateUtil.parseDay(asOf) else { return prev }
        let monthsBack = cal.dateComponents([.month], from: prevFrom, to: from).month ?? 0
        let monthAligned = cal.component(.day, from: from) == 1
            && cal.component(.day, from: prevFrom) == 1 && monthsBack > 0
        let end = monthAligned
            ? cal.date(byAdding: .month, value: -monthsBack, to: now)
            : cal.date(byAdding: .day, value: -(cal.dateComponents([.day], from: prevFrom, to: from).day ?? 0), to: now)
        guard let end else { return prev }
        let endStr = DateUtil.day(end)
        let to = endStr < prev.to ? endStr : prev.to
        return (prev.from, to < prev.from ? prev.from : to)
    }

    /// Yüzde değişim; önceki 0 ise ve şimdiki > 0 ise nil ("yeni").
    public static func pctChange(_ current: Double, _ prev: Double) -> Double? {
        if prev == 0 { return current == 0 ? 0 : nil }
        return (current - prev) / abs(prev) * 100
    }

    static func endOfMonth(_ d: Date) -> Date {
        let cal = DateUtil.calendar
        guard let start = cal.dateInterval(of: .month, for: d)?.start,
              let next = cal.date(byAdding: .month, value: 1, to: start),
              let last = cal.date(byAdding: .day, value: -1, to: next) else { return d }
        return last
    }

    static func isLastDayOfMonth(_ d: Date) -> Bool {
        DateUtil.day(endOfMonth(d)) == DateUtil.day(d)
    }
}
