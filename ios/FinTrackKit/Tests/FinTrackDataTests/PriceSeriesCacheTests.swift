import Foundation
import Testing
import FinTrackCore
@testable import FinTrackData

/* Web src/lib/price-history-cache.test.ts karşılığı (#243): kaynak kapalıyken
   grafikler saklanan seriyle çizilsin. */
@Suite("geçmiş fiyat serisi önbelleği")
struct PriceSeriesCacheTests {
    /// Her test kendi deposunda çalışır; `.standard` kirlenmesin.
    private func store(_ name: String) -> UserDefaults {
        let d = UserDefaults(suiteName: "fintrack.test.\(name).\(UUID().uuidString)")!
        return d
    }

    @Test func writesAndReadsSorted() {
        let s = store("sorted")
        PriceSeriesCache.merge("TEFAS:AFA", [
            PricePoint(date: "2026-01-03", price: 3),
            PricePoint(date: "2026-01-01", price: 1),
        ], store: s)
        let out = PriceSeriesCache.read("TEFAS:AFA", store: s)
        #expect(out.map(\.date) == ["2026-01-01", "2026-01-03"])
        #expect(out.map(\.price) == [1, 3])
    }

    @Test func mergeKeepsOldDaysAndOverwritesSameDay() {
        let s = store("merge")
        PriceSeriesCache.merge("TEFAS:AFA", [PricePoint(date: "2026-01-01", price: 1),
                                            PricePoint(date: "2026-01-02", price: 2)], store: s)
        PriceSeriesCache.merge("TEFAS:AFA", [PricePoint(date: "2026-01-02", price: 2.5),
                                            PricePoint(date: "2026-01-03", price: 3)], store: s)
        let out = PriceSeriesCache.read("TEFAS:AFA", store: s)
        #expect(out.map(\.date) == ["2026-01-01", "2026-01-02", "2026-01-03"])
        #expect(out.first(where: { $0.date == "2026-01-02" })?.price == 2.5)
    }

    @Test func seriesAreIndependent() {
        let s = store("keys")
        PriceSeriesCache.merge("TEFAS:AFA", [PricePoint(date: "2026-01-01", price: 1)], store: s)
        PriceSeriesCache.merge("MARKET:BIST:THYAO", [PricePoint(date: "2026-01-01", price: 300)], store: s)
        #expect(PriceSeriesCache.read("TEFAS:AFA", store: s).first?.price == 1)
        #expect(PriceSeriesCache.read("MARKET:BIST:THYAO", store: s).first?.price == 300)
    }

    @Test func fallbackClipsFromStartDay() {
        let s = store("clip")
        PriceSeriesCache.merge("TEFAS:AFA", (1...5).map {
            PricePoint(date: String(format: "2026-01-%02d", $0), price: Double($0))
        }, store: s)
        #expect(PriceSeriesCache.fallback("TEFAS:AFA", from: "2026-01-03", store: s).map(\.date)
                == ["2026-01-03", "2026-01-04", "2026-01-05"])
        #expect(PriceSeriesCache.fallback("TEFAS:YOK", from: "2026-01-01", store: s).isEmpty)
    }

    @Test func badRowsAreDropped() {
        let s = store("bad")
        PriceSeriesCache.merge("TEFAS:AFA", [
            PricePoint(date: "2026-01-01", price: 1),
            PricePoint(date: "bozuk", price: 2),      // tarih değil
            PricePoint(date: "2026-01-02", price: 0), // fiyat yok
            PricePoint(date: "2026-01-03", price: -5), // eksi fiyat
            PricePoint(date: "2026-01-04", price: .nan),
        ], store: s)
        #expect(PriceSeriesCache.read("TEFAS:AFA", store: s).map(\.date) == ["2026-01-01"])
    }

    @Test func capsAtMaxPointsKeepingNewest() {
        let s = store("cap")
        let start = DateUtil.parseDay("2000-01-01")!
        let pts = (0..<(PriceSeriesCache.maxPoints + 10)).map { i in
            PricePoint(date: DateUtil.day(start.addingTimeInterval(Double(i) * 86_400)), price: Double(i + 1))
        }
        PriceSeriesCache.merge("TEFAS:AFA", pts, store: s)
        let out = PriceSeriesCache.read("TEFAS:AFA", store: s)
        #expect(out.count == PriceSeriesCache.maxPoints)
        #expect(out.last?.date == pts.last?.date)
        #expect(out.first?.date == pts[10].date)
    }
}
