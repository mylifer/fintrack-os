import Foundation

/// Yedek dosyası — sitenin yedeğiyle birebir aynı biçim (web auto-backup.ts
/// `readSnapshot` + BackupManager `handleExport`), site → Ayarlar → "Yedekten geri
/// yükle" ile açılır. Silinmiş satırlar ve üyesi olunan (sahibi başkası olan)
/// paylaşılan alanların satırları yedeğe girmez.
public struct BackupFile: Codable, Sendable {
    public var version: Int
    public var exportedAt: String
    public var data: [String: [JSONObject]]

    /// Yedekteki anahtar → bulut tablosu (ortak test setinde "backup")
    public static let tables: [String: String] = [
        "accounts": "accounts", "transactions": "transactions", "categories": "categories", "budgets": "budgets",
        "debts": "debts", "investmentTransactions": "investment_transactions", "people": "people",
        "recurringTransactions": "recurring_transactions", "paymentPlans": "payment_plans",
        "paymentOccurrences": "payment_occurrences", "savingsGoals": "savings_goals", "trips": "trips",
        "transactionRules": "transaction_rules", "workspaces": "workspaces",
    ]

    /// `rows`: yedek anahtarı → buluttan gelen ham satırlar. `memberIds`: üyesi olduğum alanlar.
    public init(rows: [String: [JSONObject]], memberIds: [String], exportedAt: String) {
        let shared = Set(memberIds)
        version = 2
        self.exportedAt = exportedAt
        data = [:]
        for key in Self.tables.keys {
            data[key] = (rows[key] ?? []).filter { r in
                // Alanın kendisi workspaceId taşımaz: kendi kimliğinden elenir
                let ws = key == "workspaces" ? r.str("id") : r.str("workspaceId")
                return (r["deleted_at"]?.isNull ?? true) && !(ws.map(shared.contains) ?? false)
            }.map { r in
                var r = r
                r.removeValue(forKey: "user_id")   // geri yüklemede oturumdan yazılır
                return r
            }
        }
    }

    public var recordCount: Int { data.values.reduce(0) { $0 + $1.count } }

    public func encoded() throws -> Data {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return try e.encode(self)
    }

    /// Yazılan dosya eksiksiz mi: yeniden okunup kayıt sayıları karşılaştırılır.
    public func matches(_ written: Data) -> Bool {
        guard let back = try? JSONDecoder().decode(BackupFile.self, from: written) else { return false }
        return back.version == version && back.exportedAt == exportedAt
            && back.data.mapValues(\.count) == data.mapValues(\.count)
    }

    // MARK: Klasördeki kopyalar

    /// Klasörde en çok bu kadar kopya durur; fazlası en eskiden silinir.
    public static let keep = 8
    /// İki kopya arasında en az bu kadar gün
    public static let intervalDays = 7

    /// Aynı klasörü kullanan iki kişinin kopyaları karışmasın diye ada kullanıcı izi eklenir.
    static func suffix(_ userId: String) -> String { String(userId.lowercased().filter(\.isHexDigit).prefix(4)) }

    public static func fileName(day: String, userId: String) -> String {
        "FinTrack-yedek-\(day)-\(suffix(userId)).json"
    }

    /// Silinecek eski kopyalar: yalnız bu kullanıcının kendi ad desenindekiler (başka dosyaya
    /// dokunulmaz). Buluta taşınmış kopya ".ad.icloud" görünebilir.
    public static func expired(_ names: [String], userId: String) -> [String] {
        let pattern = "^\\.?FinTrack-yedek-([0-9]{4}-[0-9]{2}-[0-9]{2})-\(suffix(userId))\\.json(\\.icloud)?$"
        let own = names.filter { $0.range(of: pattern, options: .regularExpression) != nil }
        // Ad günle sıralanır; baştaki nokta sıralamayı bozmasın
        func bare(_ s: String) -> String { s.hasPrefix(".") ? String(s.dropFirst()) : s }
        let newestFirst = own.sorted { bare($0) > bare($1) }
        return Array(newestFirst.dropFirst(keep))
    }

    public static func isDue(last: Date?, now: Date = Date()) -> Bool {
        guard let last else { return true }
        // Saat geri alınmışsa (last gelecekte) bekleme
        return last > now || now.timeIntervalSince(last) >= Double(intervalDays) * 86_400
    }
}
