import Foundation

/// Paylaşım ekranından gelen bir dosya (banka ekstresi, ekran görüntüsü, döküm).
public struct SharedFile: Hashable, Sendable {
    public var name: String
    public var type: String
    public var data: Data
    public init(name: String, type: String, data: Data) {
        self.name = name; self.type = type; self.data = data
    }

    /// Ekstre okuyucunun açabildiği uzantılar (web StatementImport `accept`) → MIME türü.
    /// "xls" da alınır: okuyucu eski biçimi tanıyıp ne yapılacağını söyler.
    public static let types: [String: String] = [
        "pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp",
        "csv": "text/csv", "txt": "text/plain", "xls": "application/vnd.ms-excel",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ]

    /// Desteklenmeyen uzantıda nil.
    public static func mime(forFileName name: String) -> String? {
        types[(name as NSString).pathExtension.lowercased()]
    }
}

/// Paylaşım eklentisi ile uygulama arasındaki kutu. TestFlight imzasında App Group
/// yok (widget'taki gibi), bu yüzden dosya ortak keychain grubunda, parçalar hâlinde
/// bekler; uygulama ekstre sayfasına verince silinir. Dosya telefondan çıkmaz.
public struct ShareInbox: Sendable {
    public struct Pack: Sendable {
        public var id: String
        public var files: [SharedFile]
    }

    public enum Failure: Error, Equatable { case tooLarge, unavailable }

    struct Entry: Codable { var name: String; var type: String; var size: Int; var parts: [String] }
    struct Manifest: Codable { var id: String; var createdAt: Date; var files: [Entry] }

    /// Eklentinin "Ekstren hazır" bildirimi; dosya okununca kaldırılır
    public static let notificationId = "fintrack.share"

    static let manifestKey = "fintrack.share.manifest"
    /// Tek parça: keychain kaydı küçük kalsın
    static let chunk = 512 * 1024
    public static let maxBytes = 20 * 1024 * 1024
    /// Alınmayan paylaşım bu süreden sonra silinir
    static let maxAge: TimeInterval = 7 * 86_400

    var read: @Sendable (String) -> Data?
    var write: @Sendable (Data, String) -> Bool
    var delete: @Sendable (String) -> Void

    public static let shared = ShareInbox(
        read: { SharedKeychain.read($0, group: WidgetSnapshot.keychainGroup) },
        write: { SharedKeychain.write($0, $1, group: WidgetSnapshot.keychainGroup) },
        delete: { SharedKeychain.delete($0, group: WidgetSnapshot.keychainGroup) })

    private func manifest(now: Date) -> Manifest? {
        guard let d = read(Self.manifestKey), let m = try? JSONDecoder().decode(Manifest.self, from: d) else { return nil }
        if now.timeIntervalSince(m.createdAt) > Self.maxAge { drop(m); return nil }
        return m
    }

    private func drop(_ m: Manifest) {
        delete(Self.manifestKey)
        for p in m.files.flatMap(\.parts) { delete(p) }
    }

    /// Bekleyen paylaşımın kimliği (yoksa nil). Dosyaların kendisi okunmaz.
    public func pendingId(now: Date = Date()) -> String? { manifest(now: now)?.id }

    /// Dosyaları ekler. Uygulama açılmadan ikinci kez paylaşılırsa öncekiler de kalır.
    public func add(_ files: [SharedFile], now: Date = Date()) throws {
        guard !files.isEmpty else { return }
        let old = manifest(now: now)
        let total = files.reduce(0) { $0 + $1.data.count } + (old?.files.reduce(0) { $0 + $1.size } ?? 0)
        guard total <= Self.maxBytes else { throw Failure.tooLarge }

        var entries: [Entry] = []
        var written: [String] = []
        func fail() -> Failure {
            for p in written { delete(p) }
            return .unavailable
        }
        for f in files {
            var parts: [String] = []
            var at = 0
            while at < f.data.count {
                let end = min(at + Self.chunk, f.data.count)
                let key = "fintrack.share.\(UUID().uuidString)"
                // Data dilimi kendi indisini korur: taşımadan önce kopyala
                guard write(Data(f.data.dropFirst(at).prefix(end - at)), key) else { throw fail() }
                written.append(key)
                parts.append(key)
                at = end
            }
            entries.append(Entry(name: f.name, type: f.type, size: f.data.count, parts: parts))
        }
        // Liste en son yazılır: yarım kalan paylaşım hiç görünmez
        let next = Manifest(id: UUID().uuidString, createdAt: now, files: (old?.files ?? []) + entries)
        guard let d = try? JSONEncoder().encode(next), write(d, Self.manifestKey) else { throw fail() }
    }

    /// Bekleyen dosyalar. Bir parçası eksik olan dosya atlanır.
    public func load(now: Date = Date()) -> Pack? {
        guard let m = manifest(now: now) else { return nil }
        let files = m.files.compactMap { e -> SharedFile? in
            var data = Data(capacity: e.size)
            for p in e.parts {
                guard let d = read(p) else { return nil }
                data.append(d)
            }
            return data.count == e.size ? SharedFile(name: e.name, type: e.type, data: data) : nil
        }
        return Pack(id: m.id, files: files)
    }

    /// Ekstre sayfası dosyaları okudu. Bu arada yeni paylaşım geldiyse (kimlik değişti) dokunulmaz.
    public func finish(_ id: String) {
        if let m = manifest(now: Date()), m.id == id { drop(m) }
    }

    /// Çıkışta: başka hesaba dosya kalmasın.
    public func clear() {
        if let d = read(Self.manifestKey), let m = try? JSONDecoder().decode(Manifest.self, from: d) { drop(m) }
    }
}
