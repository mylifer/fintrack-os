import SwiftUI
import UniformTypeIdentifiers
import FinTrackCore
import FinTrackData

/// Yedeğin ikinci kopyası: kullanıcının Dosyalar'da seçtiği klasöre (iCloud Drive,
/// Google Drive, başka bir bulut) haftada bir, uygulama açılınca kendiliğinden yazılır.
/// Bulut hesabına ya da siteye bir şey olursa veriler kullanıcının kendi klasöründe
/// de durur. Dosya sitede "Yedekten geri yükle" ile açılır.
@MainActor
@Observable
final class BackupCopier {
    static let shared = BackupCopier()

    private struct Stored: Codable {
        /// Klasörü seçen kullanıcı: aynı telefonda başka hesapla girilirse onun verisi buraya yazılmaz
        var userId: String
        var bookmark: Data
        var folderName: String
        var lastCopy: Date?
        var lastError: String?
    }

    private static let key = "fintrack.backupFolder"
    private var stored: Stored? {
        didSet {
            if let d = stored.flatMap({ try? JSONEncoder().encode($0) }) { UserDefaults.standard.set(d, forKey: Self.key) }
            else { UserDefaults.standard.removeObject(forKey: Self.key) }
        }
    }
    private(set) var isCopying = false
    /// Aynı açılışta hata art arda denenmesin
    private var failedAt: Date?

    private init() {
        stored = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Stored.self, from: $0) }
        #if DEBUG
        // `-backupdemo`: klasör seçilmiş hâlin görüntüsü (hiçbir şey yazılmaz)
        if ProcessInfo.processInfo.arguments.contains("-backupdemo") {
            stored = Stored(userId: "demo", bookmark: Data(), folderName: "iCloud Drive", lastCopy: Date(timeIntervalSinceNow: -2 * 86_400))
        }
        #endif
    }

    private func mine(_ model: AppModel) -> Stored? { stored.flatMap { $0.userId == model.userId ? $0 : nil } }
    func folderName(_ model: AppModel) -> String? { mine(model)?.folderName }
    func lastCopy(_ model: AppModel) -> Date? { mine(model)?.lastCopy }
    func lastError(_ model: AppModel) -> String? { mine(model)?.lastError }

    /// Kopya uzun süredir alınamıyor mu (sessizce durmasın)
    func isStale(_ model: AppModel) -> Bool {
        guard let s = mine(model), s.lastError != nil else { return false }
        return s.lastCopy.map { Date().timeIntervalSince($0) > Double(2 * BackupFile.intervalDays) * 86_400 } ?? true
    }

    func choose(_ url: URL, _ model: AppModel) async {
        guard let uid = model.userId else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        do {
            let bookmark = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
            stored = Stored(userId: uid, bookmark: bookmark, folderName: url.lastPathComponent)
        } catch {
            stored = Stored(userId: uid, bookmark: Data(), folderName: url.lastPathComponent,
                            lastError: "Bu klasör kullanılamıyor. Başka bir klasör seç.")
            return
        }
        await copy(model)
    }

    func turnOff() { stored = nil }

    /// Uygulama açılıp veriler tazelenince: son kopya bir haftadan eskiyse yenisi alınır.
    func copyIfDue(_ model: AppModel) async {
        guard let s = mine(model), !isCopying, BackupFile.isDue(last: s.lastCopy) else { return }
        if let f = failedAt, Date().timeIntervalSince(f) < 3600 { return }
        await copy(model)
    }

    func copy(_ model: AppModel) async {
        guard let s = mine(model), !isCopying else { return }
        isCopying = true
        defer { isCopying = false }
        var error: String?
        var fresh: Data?
        do {
            let file = try await model.makeBackup()
            let bookmark = s.bookmark, uid = s.userId
            fresh = try await Task.detached(priority: .utility) { try Self.write(file, bookmark: bookmark, userId: uid) }.value
        } catch let e {
            error = e.localizedDescription
        }
        // Kopya sürerken klasör değişmiş ya da özellik kapatılmış olabilir
        guard var now = mine(model), now.bookmark == s.bookmark else { return }
        now.lastError = error
        if error == nil {
            now.lastCopy = Date()
            if let fresh { now.bookmark = fresh }
        }
        failedAt = error == nil ? nil : Date()
        stored = now
    }

    private enum CopyError: LocalizedError {
        case folder, write
        var errorDescription: String? {
            switch self {
            case .folder: "Klasöre ulaşılamadı. Klasörü yeniden seç."
            case .write: "Dosya klasöre yazılamadı. Yer kalmamış olabilir; başka bir klasör de seçebilirsin."
            }
        }
    }

    /// Yazar, geri okuyup denetler, eski kopyaları siler. Klasörün yeri değiştiyse yeni izi döner.
    private nonisolated static func write(_ file: BackupFile, bookmark: Data, userId: String) throws -> Data? {
        var stale = false
        guard let folder = try? URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
        else { throw CopyError.folder }
        let open = folder.startAccessingSecurityScopedResource()
        defer { if open { folder.stopAccessingSecurityScopedResource() } }
        guard (try? folder.checkResourceIsReachable()) == true else { throw CopyError.folder }

        let data = try file.encoded()
        let target = folder.appendingPathComponent(BackupFile.fileName(day: DateUtil.today(), userId: userId))
        var blocked: NSError?
        var written = false
        NSFileCoordinator().coordinate(writingItemAt: target, options: .forReplacing, error: &blocked) { url in
            // Bazı bulut klasörleri "önce geçici dosya" yöntemini desteklemiyor
            do { try data.write(to: url, options: .atomic) } catch { try? data.write(to: url) }
            written = (try? Data(contentsOf: url)).map(file.matches) ?? false
            if !written { try? FileManager.default.removeItem(at: url) }   // yarım dosya yedek gibi durmasın
        }
        guard written, blocked == nil else { throw CopyError.write }

        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for old in BackupFile.expired(names, userId: userId) {
            NSFileCoordinator().coordinate(writingItemAt: folder.appendingPathComponent(old), options: .forDeleting, error: nil) {
                try? FileManager.default.removeItem(at: $0)
            }
        }
        return stale ? try? folder.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) : nil
    }
}

/// Ayarlar → "Yedek kopyası"
struct BackupCopySection: View {
    @Environment(AppModel.self) private var model
    @State private var copier = BackupCopier.shared
    @State private var picking = false

    var body: some View {
        Section {
            if let folder = copier.folderName(model) {
                LabeledContent("Klasör", value: folder)
                LabeledContent("Son kopya") {
                    if copier.isCopying {
                        ProgressView()
                    } else if let d = copier.lastCopy(model) {
                        Text(d.formatted(.relative(presentation: .named).locale(Locale(identifier: "tr_TR"))))
                    } else {
                        Text("Henüz yok")
                    }
                }
                if let e = copier.lastError(model), !copier.isCopying {
                    Label(e, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.warning)
                }
                Button { Task { await copier.copy(model) } } label: { Label("Şimdi kopyala", systemImage: "arrow.clockwise") }
                    .disabled(copier.isCopying)
                pickButton("Klasörü değiştir", icon: "folder").disabled(copier.isCopying)
                Button(role: .destructive) { copier.turnOff() } label: { Label("Kopyalamayı kapat", systemImage: "xmark.circle") }
            } else {
                pickButton("Klasör seç", icon: "folder.badge.plus")
            }
        } header: {
            Text("Yedek kopyası")
        } footer: {
            Text(copier.folderName(model) == nil
                 ? "Verilerin her gün buluta yedekleniyor. İkinci bir kopya da senin klasöründe dursun: bir klasör seç (ör. iCloud Drive), FinTrack haftada bir kendiliğinden yazar."
                 : "Uygulamayı açtığında haftada bir yeni kopya yazılır, son \(BackupFile.keep) kopya durur. Dosya şifresizdir: klasörü başkasıyla paylaşma. Geri yüklemek için sitede Ayarlar → Yedekten geri yükle.")
        }
    }

    private func pickButton(_ title: String, icon: String) -> some View {
        Button { picking = true } label: { Label(title, systemImage: icon) }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { result in
                if case .success(let url) = result { Task { await copier.choose(url, model) } }
            }
    }
}
