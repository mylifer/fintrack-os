import Foundation
import FinTrackCore

extension AppModel {
    /// Tüm verinin yedeği, buluttan taze okunur. Eksik dosya iyi bir yedek gibi
    /// durmasın: herhangi bir tablo okunamazsa hata döner, dosya hiç oluşmaz.
    public func makeBackup() async throws -> BackupFile {
        guard !isDemo, let service, let uid = userId else { throw ServiceError.notSignedIn }
        let unreachable = ServiceError.message("Veriler buluttan okunamadı. Bağlantını kontrol edip yeniden dene.")
        guard await service.sessionStatus() == .valid else { throw unreachable }
        let members = await service.memberWorkspaceIds(userId: uid)
        guard members.complete else { throw unreachable }

        let rows: [String: [JSONObject]]
        do {
            rows = try await withThrowingTaskGroup(of: (String, [JSONObject]).self) { group in
                for (key, table) in BackupFile.tables {
                    group.addTask { (key, try await service.backupRows(table, userId: uid)) }
                }
                var out: [String: [JSONObject]] = [:]
                for try await (key, r) in group { out[key] = r }
                return out
            }
        } catch { throw unreachable }

        // Okuma sürerken oturum düştüyse sunucu boş liste döner; kullanıcı değiştiyse bu onun yedeği değil
        guard userId == uid, await service.sessionStatus() == .valid else { throw unreachable }
        let file = BackupFile(rows: rows, memberIds: members.ids, exportedAt: Self.nowISO())
        let shared = Set(members.ids)
        let expected = [("accounts", all.accounts.filter(\.isLive).map(\.workspaceId)),
                        ("transactions", all.transactions.filter(\.isLive).map(\.workspaceId))]
        for (key, workspaces) in expected where file.data[key]?.isEmpty != false {
            if workspaces.contains(where: { !shared.contains($0 ?? "") }) { throw unreachable }
        }
        guard file.recordCount > 0 else { throw ServiceError.message("Yedeklenecek kayıt yok.") }
        return file
    }
}
