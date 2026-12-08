import Foundation
import Testing
@testable import FinTrackCore

struct PriceSnapshotTests {
    @Test func decodesWebPriceData() throws {
        // web PriceData (src/types PriceData) — updatedAt ms
        let json = #"{"usdTry":42.5,"eurTry":49.1,"gbpTry":56.2,"goldGramTry":6209.12,"goldQuarterTry":10150,"prevUsdTry":42.4,"updatedAt":1765159200000}"#
        let s = try JSONDecoder().decode(PriceSnapshot.self, from: Data(json.utf8))
        #expect(s.isValid)
        var old = PriceBook()
        old.quotes["AFA"] = .init(name: "Fon", price: 1.5, prevPrice: nil, date: "2026-12-07")
        let b = s.apply(to: old)
        #expect(b.usdTry == 42.5 && b.goldGramTry == 6209.12 && b.goldQuarterTry == 10150)
        #expect(b.goldHalfTry == nil && b.prevUsdTry == 42.4)
        #expect(b.quotes["AFA"]?.price == 1.5)
        #expect(b.updatedAt == Date(timeIntervalSince1970: 1_765_159_200))
    }

    @Test func encodesWebKeysOnly() throws {
        var b = PriceBook()
        b.usdTry = 42.5; b.eurTry = 49.1; b.gbpTry = 56.2; b.goldGramTry = 6209.12
        b.updatedAt = Date(timeIntervalSince1970: 1_765_159_200)
        let o = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PriceSnapshot(b))) as? [String: Any]
        #expect(o?["usdTry"] as? Double == 42.5)
        #expect(o?["updatedAt"] as? Double == 1_765_159_200_000)
        #expect(o?["goldHalfTry"] == nil)
        #expect(o?["quotes"] == nil)
    }

    @Test func rejectsBrokenSnapshot() throws {
        let json = #"{"usdTry":0,"eurTry":49.1,"gbpTry":56.2,"goldGramTry":6209.12}"#
        let s = try JSONDecoder().decode(PriceSnapshot.self, from: Data(json.utf8))
        #expect(!s.isValid)
    }
}
