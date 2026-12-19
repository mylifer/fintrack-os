import Foundation

/// Kategori işlemleri ekranının özet kutucukları — web src/lib/reports/report-data.ts
/// `buildDrilldownSummary`. Bölünmüş işlemde yalnız seçili kategorilerin payı sayılır;
/// işlem bir kez sayılır. Tutarlar TRY (kayıttaki kur damgası, yoksa güncel kur).
public enum CategoryDrilldown {
    public struct Summary: Equatable, Sendable {
        public var count: Int
        public var total: Double
        /// total / count, kuruşa yuvarlı
        public var average: Double
        public var largest: (amount: Double, description: String)?

        public static func == (a: Summary, b: Summary) -> Bool {
            a.count == b.count && a.total == b.total && a.average == b.average
                && a.largest?.amount == b.largest?.amount && a.largest?.description == b.largest?.description
        }
    }

    /// `matches`: payın kategorisi seçili mi (kategorisiz pay için nil gelir)
    public static func summary(_ txs: [Transaction], fx: FX, matches: (String?) -> Bool) -> Summary {
        var totalMinor = 0
        var largestMinor = -1
        var largest: (amount: Double, description: String)?
        var ids = Set<String>()
        for t in txs {
            for s in Calc.categorySlices(t) {
                let c = s.categoryId.flatMap { $0.isEmpty ? nil : $0 }
                guard matches(c) else { continue }
                let m = abs(Money.toMinor(s.amountTry ?? fx.toBaseTry(s.amount, t.currency)))
                totalMinor += m
                ids.insert(t.id)
                if m > largestMinor { largestMinor = m; largest = (Money.toMajor(m), t.description) }
            }
        }
        let count = ids.count
        let average = count == 0 ? 0 : Money.toMajor(Money.safeInt(Money.jsRound(Double(totalMinor) / Double(count))))
        return Summary(count: count, total: Money.toMajor(totalMinor), average: average, largest: largest)
    }
}
