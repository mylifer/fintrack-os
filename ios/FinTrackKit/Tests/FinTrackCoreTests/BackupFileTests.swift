import Foundation
import Testing
@testable import FinTrackCore

/// Klasöre yazılan yedek kopyası. Tablo listesi ortak test setinde ("backup").
@Suite("yedek kopyası")
struct BackupFileTests {
    let uid = "ab12cd34-0000-4000-8000-000000000000"
    let file = BackupFile(rows: [
        "accounts": [["id": "a1", "user_id": "u", "workspaceId": "w1", "name": "Nakit", "initialBalance": 10.5, "deleted_at": .null],
                     ["id": "a2", "workspaceId": "w1", "deleted_at": "2026-01-01T00:00:00Z"],
                     ["id": "a3", "workspaceId": "aile"]],
        "workspaces": [["id": "w1", "name": "Genel"], ["id": "aile", "name": "Aile"]],
    ], memberIds: ["aile"], exportedAt: "2026-12-26T10:00:00.000Z")

    @Test func silinenVeBaskasininAlaniGirmez() {
        #expect(file.data["accounts"]?.compactMap { $0["id"]?.string } == ["a1"])
        #expect(file.data["workspaces"]?.compactMap { $0["id"]?.string } == ["w1"])
        #expect(file.data["accounts"]?.first?.keys.contains("user_id") == false)
        // Sitenin yedeğindeki 13 anahtarın hepsi var (olmayan tablo "bilinmiyor" sayılır)
        #expect(Set(file.data.keys) == Set(BackupFile.tables.keys) && file.data.count == 13)
        #expect(file.recordCount == 2)
    }

    @Test func dosyaGeriOkunur() throws {
        let data = try file.encoded()
        #expect(file.matches(data))
        #expect(!file.matches(data.prefix(data.count / 2)))   // yarım yazılmış dosya
        let json = try JSONDecoder().decode(JSONObject.self, from: data)
        #expect(json["version"]?.double == 2 && json["exportedAt"]?.string == "2026-12-26T10:00:00.000Z")
        #expect(json["data"]?.object?["accounts"]?.array?.first?.object?["initialBalance"]?.double == 10.5)
    }

    @Test func yalnizKendiEskiKopyalariSilinir() {
        let mine = (1...10).map { BackupFile.fileName(day: String(format: "2026-10-%02d", $0), userId: uid) }
        #expect(mine[0] == "FinTrack-yedek-2026-10-01-ab12.json")
        let others = ["FinTrack-yedek-2020-01-01-ffff.json", "fintrack-backup-2020-01-01.json", "Tatil.jpg", "FinTrack-yedek-2026-10-01-ab12.json.eski"]
        #expect(Set(BackupFile.expired(mine.shuffled() + others, userId: uid)) == Set(mine.prefix(2)))
        // Buluta taşınmış kopya da kendi gününe göre sıralanır
        #expect(BackupFile.expired(["." + mine[0] + ".icloud"] + mine.dropFirst(), userId: uid).contains("." + mine[0] + ".icloud"))
        #expect(BackupFile.expired(Array(mine.prefix(8)), userId: uid).isEmpty)
    }

    @Test func haftadaBir() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(BackupFile.isDue(last: nil, now: now))
        #expect(!BackupFile.isDue(last: now.addingTimeInterval(-6 * 86_400), now: now))
        #expect(BackupFile.isDue(last: now.addingTimeInterval(-7 * 86_400), now: now))
        #expect(BackupFile.isDue(last: now.addingTimeInterval(86_400), now: now))   // telefonun saati geri alınmış
    }
}
