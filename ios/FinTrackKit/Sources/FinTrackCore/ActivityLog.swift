import Foundation

/// İşlem kaydı satırı — web src/lib/sync/activity.ts `activityRowFor` karşılığı
/// (ortak test seti: Golden/girdi.json "activity"). iPhone'da yapılan her
/// ekleme / düzenleme / silme `activity_log` tablosuna yazılır; web'de
/// Ayarlar → Geçmiş onu gösterir ve oradan geri alınır. iPhone'da ekranı yok.
public enum ActivityLog {
    public static let table = "activity_log"
    public static let device = "iPhone"

    /// Kaydı tutulmayan tablolar (web UNLOGGED_TABLES)
    static let unlogged: Set<String> = [table, "transaction_history", "workspaces"]
    static let ignored: Set<String> = ["updatedAt", "user_id"]
    /// Web'in hesapladığı, buluta gitmeyen alanlar (web COMPUTED)
    static let computed: [String: Set<String>] = [
        "accounts": ["balance"],
        "budgets": ["spent", "carryover", "limit", "remaining", "percentUsed", "status", "category"],
        "debts": ["remainingAmount", "progressPercent"],
    ]
    static let maxValueCharacters = 20_000

    /// Satır "silindi" damgası taşıyor mu
    private static func tombstoned(_ row: JSONObject?) -> Bool { row?.str("deleted_at")?.isEmpty == false }

    static func action(_ prev: JSONObject?, _ next: JSONObject) -> String {
        guard prev != nil else { return "create" }
        if !tombstoned(prev) && tombstoned(next) { return "delete" }
        if tombstoned(prev) && !tombstoned(next) { return "restore" }
        return "update"
    }

    /// Değer; JSON'u çok uzunsa kırpılmış metin ve `cut` (o satır geri alınamaz)
    private static func fullValue(_ v: JSONValue) -> (value: JSONValue, cut: Bool) {
        switch v {
        case .null, .bool, .number: return (v, false)
        default: break
        }
        guard let data = try? JSONEncoder().encode(v) else { return (.null, true) }
        let text = String(decoding: data, as: UTF8.self)
        if text.count <= maxValueCharacters { return (v, false) }
        return (.string(String((v.string ?? text).prefix(200)) + "…"), true)
    }

    /// Kaydın okunur adı: ad → açıklama → başlık → varlık (web labelOf)
    static func label(_ row: JSONObject?) -> String? {
        guard let row else { return nil }
        for key in ["name", "description", "title", "pattern", "asset"] {
            if let s = row.str(key)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty { return String(s.prefix(120)) }
        }
        return nil
    }

    /// Bir yazmanın kayıt satırı; kaydı tutulmayan tabloda ya da hiçbir alan
    /// değişmediyse nil (yeni kayıt hariç). `prev` ile `next` aynı yoldan
    /// (rowForWrite) geçmiş olmalı, yoksa boş alan farkları gürültü yapar.
    public static func row(table: String, prev: JSONObject?, next: JSONObject, at: String, id: String, batchId: String,
                           source: String = "app", device: String? = device) -> JSONObject? {
        guard !unlogged.contains(table), let entityId = next.str("id") else { return nil }
        let act = action(prev, next)
        var changes: JSONObject = [:]
        var partial = false
        for key in Set((prev ?? [:]).keys).union(next.keys) where !ignored.contains(key) && computed[table]?.contains(key) != true {
            let a = prev?[key] ?? .null, b = next[key] ?? .null
            if a == b { continue }
            let before = fullValue(a), after = fullValue(b)
            if before.cut || after.cut { partial = true }
            changes[key] = .array([before.value, after.value])
        }
        if act != "create" && changes.isEmpty { return nil }
        return [
            "id": .string(id), "at": .string(at), "entity": .string(table), "entityId": .string(entityId),
            "label": JSONValue(label(next) ?? label(prev)), "action": .string(act), "source": .string(source),
            "changes": .object(changes), "batchId": .string(batchId), "rowUpdatedAt": JSONValue(next.str("updatedAt")),
            "partial": partial ? .bool(true) : .null, "undoOf": .null, "device": JSONValue(device),
            "createdAt": .string(at), "updatedAt": .string(at),
            "workspaceId": JSONValue(next.str("workspaceId") ?? prev?.str("workspaceId")), "deleted_at": .null,
        ]
    }
}
