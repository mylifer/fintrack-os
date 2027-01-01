import Foundation

/// Günün bölümü: ana sayfadaki selam satırı ve dönüş ekranı (Günün özeti) aynı yeri kullanır.
public enum DayPart: Int, CaseIterable, Sendable {
    case morning, day, evening, night

    public init(hour: Int) {
        switch hour {
        case 5..<12: self = .morning
        case 12..<18: self = .day
        case 18..<23: self = .evening
        default: self = .night
        }
    }

    public static func now(_ date: Date = Date()) -> DayPart {
        DayPart(hour: DateUtil.calendar.component(.hour, from: date))
    }

    public var greeting: String {
        switch self {
        case .morning: "Günaydın"
        case .day: "İyi günler"
        case .evening: "İyi akşamlar"
        case .night: "İyi geceler"
        }
    }
}

/// Bir günün gideri ve onu oluşturan işlem sayısı. Tutar `periodFlow` ile aynı kuraldır
/// (iade düşer; mutabakat, anapara hareketi ve planlı kayıt sayılmaz).
public struct DaySpending: Equatable, Sendable {
    public var amount: Double
    public var count: Int

    public init(amount: Double, count: Int) {
        self.amount = amount
        self.count = count
    }

    public init(_ txs: [Transaction], day: String = DateUtil.today(), fx: FX) {
        let list = txs.filter { $0.type == .expense && $0.date.hasPrefix(day) && Calc.isFlow($0, asOf: day) }
        self.init(amount: Money.sum(list) { fx.baseAmount($0) }, count: list.count)
    }

    public var note: String { count == 0 ? "Henüz harcama yok" : "\(count) işlem" }
}
