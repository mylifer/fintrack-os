import Foundation
import FinTrackCore

/// Çevrimdışı yazma kuyruğu — web src/lib/sync/engine.ts outbox'ının sade hali.
/// Ağ yokken yazılan satırlar (TAM satır, updatedAt damgalı) burada bekler;
/// bağlantı gelince sırayla upsert edilir. Sunucudaki keep_newer_row eski
/// damgalı yazmayı yok saydığı için geç giden bir sürüm yenisini ezemez.
///
/// Kullanıcıya özel dosya: başka hesapla girilince o hesaba gönderilmez (web
/// ownerId kuralı). Cihaz kilitliyken okunamaz, yedeğe girmez.
struct Outbox {
    struct Entry: Codable, Equatable {
        var table: String
        var row: JSONObject
        var seq: Int
    }

    private(set) var entries: [Entry] = []
    private let userId: String

    init(userId: String) {
        self.userId = userId
        entries = load()
    }

    var isEmpty: Bool { entries.isEmpty }
    /// Kullanıcının bekleyen değişikliği; işlem kaydı satırları sayılmaz (tek
    /// düzenleme "2 değişiklik bekliyor" görünmesin).
    var count: Int { entries.filter { $0.table != ActivityLog.table }.count }

    // MARK: İşlem kaydı

    /// Kayıt satırları tek dosya yazımıyla kuyruğa girer (toplu işlemde yüzlerce olabilir).
    mutating func enqueueLogs(_ rows: [JSONObject]) {
        guard !rows.isEmpty else { return }
        var seq = entries.map(\.seq).max() ?? 0
        for row in rows { seq += 1; entries.append(Entry(table: ActivityLog.table, row: row, seq: seq)) }
        save()
    }

    /// Gönderilebilecek kayıt satırları: anlattığı değişiklik henüz buluta
    /// gitmediyse kayıt da bekler (reddedilirse hiç yazılmaz).
    func sendableLogs(limit: Int) -> [Entry] {
        let pending = Set(entries.filter { $0.table != ActivityLog.table }.map { "\($0.table):\($0.row.str("id") ?? "")" })
        return Array(entries.filter {
            $0.table == ActivityLog.table
                && !pending.contains("\($0.row.str("entity") ?? ""):\($0.row.str("entityId") ?? "")")
        }.prefix(limit))
    }

    /// Sunucu değişikliği kabul etmedi: onu anlatan bekleyen kayıtlar da düşer.
    mutating func dropLogs(table: String, id: String?) {
        let before = entries.count
        entries.removeAll { $0.table == ActivityLog.table && $0.row.str("entity") == table && $0.row.str("entityId") == id }
        if entries.count != before { save() }
    }

    mutating func remove(_ list: [Entry]) {
        let seqs = Set(list.map(\.seq))
        entries.removeAll { seqs.contains($0.seq) }
        save()
    }

    /// Aynı satırın bekleyen eski sürümü yenisiyle değişir (tek gönderim yeter).
    mutating func enqueue(table: String, row: JSONObject) {
        let id = row.str("id")
        let seq = (entries.map(\.seq).max() ?? 0) + 1
        entries.removeAll { $0.table == table && $0.row.str("id") == id }
        entries.append(Entry(table: table, row: row, seq: seq))
        save()
    }

    /// Satırın bu ya da daha yeni sürümü buluta doğrudan yazıldı: kuyruktaki eskisi
    /// düşer. Yazma sürerken kuyruğa girmiş DAHA YENİ sürüm kalır. Döner: düştü mü.
    mutating func dropSuperseded(table: String, by row: JSONObject) -> Bool {
        guard let id = row.str("id"), let stamp = row.str("updatedAt") else { return false }
        let before = entries.count
        entries.removeAll { $0.table == table && $0.row.str("id") == id && ($0.row.str("updatedAt") ?? "") <= stamp }
        guard entries.count != before else { return false }
        save()
        return true
    }

    /// Birlikte yazılması gereken satırlar (ör. borç ödemesi + borç) TEK dosya
    /// yazımıyla kuyruğa girer: uygulama arada kapansa da ya hepsi ya hiçbiri
    /// bekler (web localBatch). Döner: eklenen girdiler, verilen sırayla.
    @discardableResult
    mutating func enqueueAll(_ rows: [(table: String, row: JSONObject)]) -> [Entry] {
        var seq = entries.map(\.seq).max() ?? 0
        var added: [Entry] = []
        for (table, row) in rows {
            let id = row.str("id")
            seq += 1
            entries.removeAll { $0.table == table && $0.row.str("id") == id }
            let e = Entry(table: table, row: row, seq: seq)
            entries.append(e)
            added.append(e)
        }
        save()
        return added
    }

    /// Gönderilen sürüm hâlâ kuyruktaysa (arada daha yenisi girmediyse) sil.
    mutating func remove(_ e: Entry) {
        entries.removeAll { $0.table == e.table && $0.seq == e.seq }
        save()
    }

    mutating func clear() {
        entries = []
        if let url = url() { try? FileManager.default.removeItem(at: url) }
    }

    // MARK: Dosya

    private func url() -> URL? {
        guard let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("outbox-\(userId).json")
    }

    private func load() -> [Entry] {
        guard let url = url(), let data = try? Data(contentsOf: url),
              let list = try? JSONDecoder().decode([Entry].self, from: data) else { return [] }
        return list
    }

    private func save() {
        guard let url = url() else { return }
        if entries.isEmpty { try? FileManager.default.removeItem(at: url); return }
        guard let data = try? JSONEncoder().encode(entries) else { return }
        #if os(iOS)
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUnlessOpen])
        #else
        try? data.write(to: url, options: .atomic)
        #endif
        var u = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? u.setResourceValues(values)
    }
}

extension Snapshot {
    /// Bekleyen yerel yazmayı buluttan gelen anlık görüntünün üstüne koy
    /// (gönderilene kadar ekranda eski hal görünmesin).
    mutating func overlay(table: String, row: JSONObject) {
        func put<T: SyncRecord>(_ kp: WritableKeyPath<Snapshot, [T]>) {
            let r = T(raw: row)
            if let i = self[keyPath: kp].firstIndex(where: { $0.id == r.id }) {
                self[keyPath: kp][i] = r
            } else {
                self[keyPath: kp].append(r)
            }
        }
        switch table {
        case Transaction.table: put(\.transactions)
        case RecurringTransaction.table: put(\.recurring)
        case SavingsGoal.table: put(\.goals)
        case Trip.table: put(\.trips)
        case Account.table: put(\.accounts)
        case Budget.table: put(\.budgets)
        case Debt.table: put(\.debts)
        case PaymentOccurrence.table: put(\.paymentOccurrences)
        case PaymentPlan.table: put(\.paymentPlans)
        case Person.table: put(\.people)
        case Category.table: put(\.categories)
        case InvestmentTransaction.table: put(\.investments)
        case Workspace.table: put(\.workspaces)
        default: break
        }
    }
}
