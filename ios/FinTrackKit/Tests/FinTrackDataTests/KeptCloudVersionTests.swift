import Foundation
import Testing
import FinTrackCore
@testable import FinTrackData

/// Sunucu eski damgalı yazmayı sessizce reddedince (keep_newer_row) bulut sürümü
/// tanınır (veri denetimi #1, web keptCloudVersion testleri).
@Suite("sunucunun tuttuğu sürüm")
struct KeptCloudVersionTests {
    let sent: JSONObject = ["id": "r1", "amount": 999, "updatedAt": "2026-12-10T10:00:00.000Z"]

    @Test func ayniDamgaKabulEdildi() {
        #expect(SupabaseService.keptCloudVersion(sent: sent, returned: [sent]) == nil)
        // timestamptz sütunu aynı anı "+00:00" biçiminde döndürür
        let tz: JSONObject = ["id": "r1", "amount": 999, "updatedAt": "2026-12-10T10:00:00+00:00"]
        #expect(SupabaseService.keptCloudVersion(sent: sent, returned: [tz]) == nil)
    }

    @Test func dahaYeniSurumReddedildi() {
        let cloud: JSONObject = ["id": "r1", "amount": 500, "updatedAt": "2026-12-10T11:00:00.000Z"]
        let kept = SupabaseService.keptCloudVersion(sent: sent, returned: [cloud])
        #expect(kept?.newer == true)
        #expect(kept?.row["amount"] == 500)
    }

    @Test func sunucuDamgayiDuzeltti() {
        // 0039: ileri tarihli damga sunucu saatiyle değişir — eşitlenir ama "reddedildi" sayılmaz
        let cloud: JSONObject = ["id": "r1", "amount": 999, "updatedAt": "2026-12-10T09:59:00.000Z"]
        let kept = SupabaseService.keptCloudVersion(sent: sent, returned: [cloud])
        #expect(kept?.newer == false)
    }

    @Test func bilgiYoksaEskiDavranis() {
        #expect(SupabaseService.keptCloudVersion(sent: sent, returned: []) == nil)
        #expect(SupabaseService.keptCloudVersion(sent: sent, returned: [["id": "baska", "updatedAt": "x"]]) == nil)
        #expect(SupabaseService.keptCloudVersion(sent: ["id": "r1"], returned: [sent]) == nil)
    }

    @Test func damgaMilisaniye() {
        #expect(SupabaseService.stampMillis("2026-12-10T10:00:00.001Z") == SupabaseService.stampMillis("2026-12-10T10:00:00.001+00:00"))
        #expect(SupabaseService.stampMillis("2026-12-10T10:00:00Z") == 1_796_896_800_000)
        #expect(SupabaseService.stampMillis("bozuk") == nil)
    }
}

/// Eski (önbellekten) altın kotasyonu kullanılır ama ortak fiyat kaydına
/// yazılmaz (veri denetimi Yatırımlar #6, web pickTurkishGold).
@Suite("altın kotasyonu seçimi")
struct TurkishGoldPickTests {
    let now = Date(timeIntervalSince1970: 1_796_896_800)

    @Test func tazeKotasyonEskiDegil() {
        let fresh = ["GRA": PricesService.TrQuote(current: 5850, prev: 5800)]
        let cache = PricesService.TrCache(at: now.addingTimeInterval(-3600), quotes: ["GRA": [5600, 5550]])
        let r = PricesService.pickTurkishGold(fresh: fresh, cache: cache, now: now)
        #expect(r.quotes["GRA"]?.current == 5850)
        #expect(!r.stale)
    }

    @Test func onbellekKullanilirAmaEski() {
        let cache = PricesService.TrCache(at: now.addingTimeInterval(-23 * 3600), quotes: ["GRA": [5600, 5550], "CEYREKALTIN": [9300]])
        let r = PricesService.pickTurkishGold(fresh: [:], cache: cache, now: now)
        #expect(r.quotes["GRA"]?.current == 5600)
        #expect(r.quotes["CEYREKALTIN"] == nil)   // bozuk kayıt atlanır
        #expect(r.stale)
    }

    @Test func gunuGecenOnbellekKullanilmaz() {
        let cache = PricesService.TrCache(at: now.addingTimeInterval(-25 * 3600), quotes: ["GRA": [5600, 5550]])
        let r = PricesService.pickTurkishGold(fresh: [:], cache: cache, now: now)
        #expect(r.quotes.isEmpty)
        #expect(!r.stale)   // altın spottan: taze sayılır, ortak kayda yazılabilir
        #expect(PricesService.pickTurkishGold(fresh: [:], cache: nil, now: now).stale == false)
    }
}
