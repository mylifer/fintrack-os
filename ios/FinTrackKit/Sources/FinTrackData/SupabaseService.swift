import Foundation
import FinTrackCore
import Supabase

/// Uygulama anahtarları. Değerler git dışı `Secrets.xcconfig` → Info.plist'ten gelir.
public struct AppConfig: Sendable {
    public let supabaseURL: URL
    public let anonKey: String

    public init(supabaseURL: URL, anonKey: String) {
        self.supabaseURL = supabaseURL
        self.anonKey = anonKey
    }

    /// Info.plist'teki SUPABASE_URL / SUPABASE_ANON_KEY. Eksikse nil.
    public static func fromBundle(_ bundle: Bundle = .main) -> AppConfig? {
        guard let urlString = bundle.object(forInfoDictionaryKey: "SUPABASE_URL") as? String,
              let url = URL(string: urlString), url.host != nil,
              let key = bundle.object(forInfoDictionaryKey: "SUPABASE_ANON_KEY") as? String,
              !key.isEmpty, !key.hasPrefix("$(")
        else { return nil }
        return AppConfig(supabaseURL: url, anonKey: key)
    }
}

public enum AuthState: Equatable, Sendable {
    case signedOut
    /// Şifre doğru, ama hesapta doğrulama uygulaması var: oturum aal1, kod gerekli.
    /// aal1 oturumla RLS (0013) hiçbir satırı göstermez.
    case needsMFA(factorId: String)
    case signedIn(userId: String, email: String?)
}

public enum ServiceError: LocalizedError {
    case notSignedIn
    case message(String)

    public var errorDescription: String? {
        switch self {
        case .notSignedIn: "Oturum yok. Yeniden giriş yap."
        case .message(let m): m
        }
    }
}

/// Supabase'e giden her şey burada. Web'deki src/lib/sync/engine.ts'in
/// okuma (fetchAllRows) ve yazma (flushOutbox → upsert) kuralları uygulanır;
/// çevrimdışı kuyruk ilk aşamada yok — yazma ağ ister.
public final class SupabaseService: Sendable {
    public let client: SupabaseClient

    public init(config: AppConfig) {
        client = SupabaseClient(
            supabaseURL: config.supabaseURL,
            supabaseKey: config.anonKey,
            options: SupabaseClientOptions(auth: .init(storage: DeviceKeychainStorage(),
                                                       emitLocalSessionAsInitialSession: true))
        )
    }

    // MARK: Oturum

    public func currentAuthState() async -> AuthState {
        let session: Session
        do {
            session = try await client.auth.session
        } catch {
            // Çevrimdışı açılış: süresi dolan belirteç yenilenemedi ama oturum
            // cihazda duruyor — çıkış sayma, önbellekle aç. Yalnız aal2 (MFA'sı
            // tamamlanmış) oturum; aksi halde kod ekranı çevrimiçi gerektirir.
            guard Self.isNetworkError(error), let local = client.auth.currentSession,
                  Self.assuranceLevel(local.accessToken) == "aal2" || !Self.hasTOTP(local.user)
            else { return .signedOut }
            return .signedIn(userId: local.user.id.uuidString.lowercased(), email: local.user.email)
        }
        if let factor = await pendingMFAFactor() { return .needsMFA(factorId: factor) }
        return .signedIn(userId: session.user.id.uuidString.lowercased(), email: session.user.email)
    }

    public enum SessionStatus { case valid, offline, invalid }

    /// Çekişten/gönderimden ÖNCE: supabase-swift belirteç yenilenemezse isteği
    /// oturumsuz (anon) gönderir — RLS boş liste döner, yazmalar reddedilir.
    /// Bunu ayırt etmek için oturumu önce kendimiz doğrularız.
    public func sessionStatus() async -> SessionStatus {
        do {
            _ = try await client.auth.session
            return .valid
        } catch {
            return Self.isNetworkError(error) ? .offline : .invalid
        }
    }

    /// Kuyruktaki satır KALICI olarak mı reddedildi (veri hatası: 22xxx/23xxx,
    /// PGRST1xx)? Yetki (42501, 401/403), sunucu (5xx) ve hız sınırı (429)
    /// geçicidir — satır kuyrukta kalır.
    static func isPermanentWriteError(_ error: Error) -> Bool {
        if let pg = error as? PostgrestError, let code = pg.code {
            return code.hasPrefix("22") || code.hasPrefix("23") || code.hasPrefix("PGRST1")
        }
        if let http = error as? HTTPError {
            return http.response.statusCode == 400 || http.response.statusCode == 422
        }
        return false
    }

    /// Oturum/yetki kaynaklı mı (belirteç yenilenemedi → anon istek RLS'e takıldı)?
    static func isAuthError(_ error: Error) -> Bool {
        if let pg = error as? PostgrestError, let code = pg.code {
            return code == "42501" || code.hasPrefix("PGRST3")
        }
        if let http = error as? HTTPError { return http.response.statusCode == 401 || http.response.statusCode == 403 }
        return false
    }

    static func isNetworkError(_ error: Error) -> Bool {
        if error is URLError { return true }
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain { return true }
        if let underlying = ns.userInfo[NSUnderlyingErrorKey] as? NSError, underlying.domain == NSURLErrorDomain {
            return true
        }
        return false
    }

    /// JWT'nin "aal" iddiası (imza doğrulanmaz — yalnız yerel durum kararı).
    static func assuranceLevel(_ jwt: String) -> String? {
        let parts = jwt.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var b64 = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        return obj["aal"] as? String
    }

    private static func hasTOTP(_ user: User) -> Bool {
        (user.factors ?? []).contains { $0.factorType == "totp" && $0.status == .verified }
    }

    public func signIn(email: String, password: String) async throws -> AuthState {
        do {
            try await client.auth.signIn(email: email, password: password)
        } catch {
            throw ServiceError.message(Self.friendlyAuthError(error))
        }
        return await currentAuthState()
    }

    /// Doğrulama uygulamasındaki 6 haneli kod → oturum aal2 olur.
    public func verifyMFA(factorId: String, code: String) async throws -> AuthState {
        do {
            _ = try await client.auth.mfa.challengeAndVerify(
                params: MFAChallengeAndVerifyParams(factorId: factorId, code: code))
        } catch {
            throw ServiceError.message("Kod doğrulanamadı. Uygulamadaki güncel kodu gir.")
        }
        return await currentAuthState()
    }

    public func signOut() async {
        try? await client.auth.signOut(scope: .local)
    }

    /// Hesapta doğrulanmış TOTP varsa ve oturum henüz aal2 değilse faktör kimliği.
    private func pendingMFAFactor() async -> String? {
        guard let aal = try? await client.auth.mfa.getAuthenticatorAssuranceLevel(),
              aal.nextLevel == "aal2", aal.currentLevel != "aal2",
              let factors = try? await client.auth.mfa.listFactors(),
              let totp = factors.totp.first
        else { return nil }
        return totp.id
    }

    static func friendlyAuthError(_ error: Error) -> String {
        let text = String(describing: error).lowercased()
        if text.contains("invalid login") || text.contains("invalid_credentials") {
            return "E-posta ya da şifre hatalı."
        }
        if text.contains("email not confirmed") { return "E-posta adresi henüz doğrulanmamış." }
        if text.contains("network") || text.contains("offline") || text.contains("nsurlerrordomain") {
            return "Bağlantı yok. İnternet bağlantını kontrol et."
        }
        return "Giriş yapılamadı. (\(error.localizedDescription))"
    }

    // MARK: Okuma

    /// Üyesi olduğum ama SAHİBİ OLMADIĞIM paylaşılan alanlar (0021). complete=false
    /// ise okuma başarısız — çağıran bilinen listeyle devam eder.
    public func memberWorkspaceIds(userId: String) async -> (ids: [String], complete: Bool) {
        struct Membership: Decodable { let workspace_id: String; let role: String }
        do {
            let rows: [Membership] = try await client.from("workspace_members")
                .select("workspace_id, role")
                .eq("user_id", value: userId)
                .execute().value
            return (rows.filter { $0.role != "owner" }.map(\.workspace_id), true)
        } catch {
            return ([], false)   // tablo yoksa (0021 öncesi) ya da ağ hatası
        }
    }

    /// Tablonun tamamı — silinmişler (tombstone) DAHİL, anahtar tabanlı sayfalama
    /// (id > son okunan; PostgREST'in 1000 satır sınırını aşar, sayfa kayması olmaz).
    /// Kapsam: user_id = ben VEYA satırın alanı üyesi olduğum alanlardan (web ile aynı).
    public func fetchAll<T: SyncRecord>(_: T.Type, userId: String, memberIds: [String]) async throws -> [T] {
        let page = 1000
        var acc: [T] = []
        var lastId: String?
        let decoder = JSONDecoder()
        while true {
            var query = client.from(T.table).select("*")
            // PostgREST `or` filtresi metinle kurulur: yalnız UUID biçimli kimlikler
            // girer (sunucudan gelse de sözdizimi enjeksiyonuna kapı bırakma).
            let ids = memberIds.filter(Self.isUUID)
            if ids.isEmpty || !Self.isUUID(userId) {
                query = query.eq("user_id", value: userId)
            } else {
                let col = T.table == "workspaces" ? "id" : "workspaceId"
                let list = ids.map { "\"\($0)\"" }.joined(separator: ",")
                query = query.or("user_id.eq.\(userId),\(col).in.(\(list))")
            }
            if let lastId { query = query.gt("id", value: lastId) }
            let response: PostgrestResponse<Void> = try await query
                .order("id", ascending: true).limit(page).execute()
            let rows: [JSONObject] = try decoder.decode([JSONObject].self, from: response.data)
            for row in rows { acc.append(T(raw: row)) }
            if rows.count < page { break }
            lastId = rows.last?.str("id")
            if lastId == nil { break }
        }
        return acc
    }

    /// Yedek dosyası için: tablonun bana ait satırları (ham; silinmişler dahil,
    /// BackupFile eler).
    func backupRows(_ table: String, userId: String) async throws -> [JSONObject] {
        let page = 1000
        var acc: [JSONObject] = []
        var lastId: String?
        while true {
            var query = client.from(table).select("*").eq("user_id", value: userId)
            if let lastId { query = query.gt("id", value: lastId) }
            let response: PostgrestResponse<Void> = try await query
                .order("id", ascending: true).limit(page).execute()
            let rows = try JSONDecoder().decode([JSONObject].self, from: response.data)
            acc += rows
            guard rows.count == page, let id = rows.last?["id"]?.string else { return acc }
            lastId = id
        }
    }

    static func isUUID(_ s: String) -> Bool {
        s.count == 36 && UUID(uuidString: s) != nil
    }

    // MARK: Yazma

    /// Satırın TAMAMI upsert edilir; user_id oturumdan eklenir. Sunucudaki
    /// keep_newer_row (0016) eski damgalı yazmayı sessizce yok sayar.
    public func upsert<T: SyncRecord>(_ record: T, userId: String, now: String) async throws {
        try await upsertRow(T.table, record.rowForWrite(updatedAt: now), userId: userId)
    }

    /// Yalnız verilen sütunları güncelle (tam satır değil): web'in sahip olduğu
    /// alanlar iOS'taki eski kopyayla ezilmesin. Satır yoksa hata.
    /// Sunucudaki keep_newer_row eski damgalı güncellemeyi satırı döndürerek
    /// SESSİZCE yok sayar: dönen updatedAt gönderilenle aynı değilse uygulanmamıştır.
    func updateColumns(_ table: String, id: String, _ values: JSONObject) async throws {
        struct Row: Decodable { let id: String; let updatedAt: String? }
        let rows: [Row] = try await client.from(table).update(values, returning: .representation)
            .eq("id", value: id).select("id,updatedAt").execute().value
        guard let row = rows.first else { throw ServiceError.message("Kayıt bulunamadı ya da değiştirme yetkin yok.") }
        if let sent = values["updatedAt"]?.string, row.updatedAt != sent {
            throw ServiceError.message("Kayıt başka bir cihazda daha yeni; güncelleme uygulanmadı.")
        }
    }

    // MARK: Fiş / fatura eki (web lib/receipts.ts, migration 0019)

    static let receiptBucket = "receipts"

    func uploadReceipt(path: String, data: Data, contentType: String) async throws {
        do {
            _ = try await client.storage.from(Self.receiptBucket)
                .upload(path, data: data, options: FileOptions(contentType: contentType, upsert: false))
        } catch { throw Self.receiptFriendly(error) }
    }

    /// Kısa ömürlü (2 dk) imzalı bağlantı
    func receiptURL(path: String) async throws -> URL {
        do { return try await client.storage.from(Self.receiptBucket).createSignedURL(path: path, expiresIn: 120) }
        catch { throw Self.receiptFriendly(error) }
    }

    func removeReceipt(path: String) async throws {
        do { _ = try await client.storage.from(Self.receiptBucket).remove(paths: [path]) }
        catch { throw Self.receiptFriendly(error) }
    }

    static func receiptFriendly(_ error: Error) -> Error {
        let msg = "\(error)".lowercased()
        if msg.contains("bucket not found") { return ServiceError.message("Sunucu tarafı hazır değil (0019 migration uygulanmamış).") }
        if msg.contains("row-level security") || msg.contains("unauthori") || msg.contains("jwt") {
            return ServiceError.message("Oturum doğrulanamadı — tekrar giriş yapıp dene.")
        }
        if msg.contains("exceeded") || msg.contains("too large") || msg.contains("payload") {
            return ServiceError.message("Dosya çok büyük (en çok 5 MB).")
        }
        if isNetworkError(error) { return ServiceError.message("Bağlantı yok — fiş eklemek için internet gerekli.") }
        return ServiceError.message("Fiş yüklenemedi, tekrar dene.")
    }

    // MARK: Çalışma alanı paylaşımı (web lib/sharing.ts, migration 0021)

    public struct Member: Decodable, Hashable, Sendable, Identifiable {
        public let workspace_id: String
        public let user_id: String
        public let role: String
        public let email: String?
        public let created_at: String
        public var id: String { workspace_id + user_id }
    }

    func listMembers(_ workspaceId: String) async throws -> [Member] {
        do {
            return try await client.from("workspace_members")
                .select("workspace_id, user_id, role, email, created_at")
                .eq("workspace_id", value: workspaceId)
                .order("created_at", ascending: true)
                .execute().value
        } catch { throw Self.friendly(error) }
    }

    // MARK: Ortak fiyat kaydı (0036)

    /// Bu dakikanın ortak fiyat kaydı (sunucu saati); yoksa ya da erişilemezse nil.
    func readPriceSnapshot() async -> PriceSnapshot? {
        do {
            let s: PriceSnapshot? = try await client.rpc("get_price_snapshot").execute().value
            return s
        } catch { return nil }
    }

    /// Taze fiyatı yazar; aynı dakikada önce yazan cihaz varsa onun kaydı döner.
    func writePriceSnapshot(_ snap: PriceSnapshot) async -> PriceSnapshot? {
        do {
            let s: PriceSnapshot? = try await client.rpc("put_price_snapshot", params: ["p_data": snap]).execute().value
            return s
        } catch { return nil }
    }

    // MARK: Veri sağlığında "Sorun değil" kararları (0042, web ignore-cloud.ts)

    private struct IgnoredRow: Decodable { let id: String }

    /// Web'de "Sorun değil" denmiş bulguların kimlikleri (`check:key`); okunamazsa nil.
    func readHealthIgnored() async -> Set<String>? {
        let page = 1000
        var out: Set<String> = []
        var from = 0
        do {
            while true {
                let rows: [IgnoredRow] = try await client.from("health_ignored")
                    .select("id").eq("ignored", value: true)
                    .order("id", ascending: true).range(from: from, to: from + page - 1).execute().value
                out.formUnion(rows.map(\.id))
                if rows.count < page { return out }
                from += page
            }
        } catch { return nil }
    }

    // MARK: Son fon / hisse fiyatları (0040, web fund-price-cloud.ts)

    private struct FundPriceRow: Decodable {
        let code: String
        let data: JSONValue
    }

    /// Verilen kodların buluttaki son fiyatı; hata ya da tablo yoksa boş.
    func readFundPrices(_ codes: [String]) async -> [String: PriceBook.Quote] {
        let valid = Array(Set(codes)).filter { $0.range(of: "^[A-Z0-9:._-]{1,40}$", options: .regularExpression) != nil }
        guard !valid.isEmpty else { return [:] }
        do {
            let rows: [FundPriceRow] = try await client.from("fund_prices")
                .select("code, data").in("code", values: valid).execute().value
            var out: [String: PriceBook.Quote] = [:]
            for r in rows { if let q = FundPriceFallback.parseCloud(code: r.code, data: r.data) { out[r.code] = q } }
            return out
        } catch { return [:] }
    }

    /// Taze fiyatları yazar (sunucu eski tarihli kaydın yenisini ezmesine izin vermez).
    func writeFundPrices(_ rows: JSONObject) async {
        guard !rows.isEmpty else { return }
        do { try await client.rpc("put_fund_prices", params: ["p_rows": JSONValue.object(rows)]).execute() } catch {}
    }

    public var fundPriceCloud: FundPriceCloud {
        FundPriceCloud(read: { [self] in await readFundPrices($0) },
                       write: { [self] in await writeFundPrices($0) })
    }

    public var sharedPrices: SharedPriceStore {
        SharedPriceStore(read: { [self] in await readPriceSnapshot() },
                         write: { [self] in await writePriceSnapshot($0) })
    }

    /// Davet kodu (tek kullanımlık, 7 gün) — yalnız bir kez döner
    func createInvite(_ workspaceId: String) async throws -> String {
        do {
            let token: String = try await client.rpc("create_workspace_invite", params: ["p_workspace": workspaceId])
                .execute().value
            return token
        } catch { throw Self.friendly(error) }
    }

    /// Daveti kabul et; katılınan alanın kimliği döner
    func acceptInvite(_ token: String) async throws -> String {
        do {
            let ws: String = try await client.rpc("accept_workspace_invite", params: ["p_token": token]).execute().value
            return ws
        } catch { throw Self.friendly(error) }
    }

    /// Sahip üyeyi çıkarır ya da üye kendisi ayrılır
    func removeMember(_ workspaceId: String, userId: String) async throws {
        do {
            let res = try await client.from("workspace_members").delete(count: .exact)
                .eq("workspace_id", value: workspaceId).eq("user_id", value: userId).execute()
            if res.count == 0 { throw ServiceError.message("Üyelik bulunamadı ya da bu işlem için yetkin yok.") }
        } catch let e as ServiceError { throw e } catch { throw Self.friendly(error) }
    }

    /// Web friendly(): sunucu iletilerini anlaşılır Türkçeye çevirir
    static func friendly(_ error: Error) -> Error {
        let msg = "\(error)"
        if msg.contains("42P01") || msg.contains("PGRST205") || msg.contains("PGRST202") || msg.contains("does not exist") {
            return ServiceError.message("Sunucu tarafı hazır değil (0021 migration uygulanmamış).")
        }
        if msg.contains("geçersiz ya da süresi dolmuş") {
            return ServiceError.message("Davet geçersiz, kullanılmış ya da süresi dolmuş. Yeni bağlantı iste.")
        }
        if msg.contains("kendi alanınıza") { return ServiceError.message("Bu davet senin kendi alanın için — eşinle paylaş.") }
        if msg.contains("varsayılan alan") {
            return ServiceError.message("Varsayılan \"Genel\" alan paylaşılamaz. Aile için ayrı bir alan oluştur.")
        }
        if msg.contains("42501") || msg.contains("row-level security") || msg.contains("yetki yok") || msg.contains("alan bulunamadı") {
            return ServiceError.message("Bu işlem için yetkin yok. İki adımlı doğrulama açıksa kodla giriş yaptığından emin ol.")
        }
        if isNetworkError(error) { return ServiceError.message("Bağlantı yok — paylaşım için internet gerekli.") }
        return ServiceError.message("İşlem tamamlanamadı, tekrar dene.")
    }

    /// Hazır (damgalı) satırı yaz — çevrimdışı kuyruğun gönderimi de bunu kullanır.
    /// Sunucu SAKLADIĞI satırı döndürür (return=representation): keep_newer_row
    /// eski damgalı yazmayı hata vermeden reddettiyse bu, buluttaki daha yeni
    /// sürümdür. Döner: sunucunun sürümü gönderilenden farklıysa o (çağıran yerele
    /// yazar — veri denetimi #1, web keptCloudVersion); aynıysa ya da bilinmiyorsa nil.
    @discardableResult
    func upsertRow(_ table: String, _ row: JSONObject, userId: String) async throws -> KeptRow? {
        var row = row
        row["user_id"] = .string(userId)
        // Boş kimlik referansı ('' geçerli değil) → null (web sanitizeIdRefs)
        for (k, v) in row where k.hasSuffix("Id") && v == .string("") { row[k] = .null }
        let response: PostgrestResponse<Void> = try await client.from(table)
            .upsert(row, onConflict: "id", returning: .representation).execute()
        // Cevap okunamazsa eski davranış: yazma kabul edilmiş sayılır
        let rows = (try? JSONDecoder().decode([JSONObject].self, from: response.data)) ?? []
        return Self.keptCloudVersion(sent: row, returned: rows)
    }

    /// İşlem kaydı satırları topluca (migration 0030). Kimlik çakışırsa aynı satır
    /// yeniden yazılır: yarım kalan gönderim tekrarlanabilir.
    func insertLogs(_ rows: [JSONObject], userId: String) async throws {
        let list = rows.map { row -> JSONObject in
            var r = row
            r["user_id"] = .string(userId)
            return r
        }
        _ = try await client.from(ActivityLog.table).upsert(list, onConflict: "id", returning: .minimal).execute()
    }

    /// Sunucunun sakladığı satır (bizim gönderdiğimizden farklı sürüm).
    /// `newer`: buluttaki damga bizimkinden yeni — yazmamız reddedildi. Değilse
    /// sunucu yalnız damgayı düzeltmiştir (0039: bozuk/ileri tarihli damga);
    /// satır yine bulut sürümüyle eşitlenir ama kullanıcıya bildirilmez.
    struct KeptRow: Sendable {
        let row: JSONObject
        let newer: Bool
    }

    /// Web keptCloudVersion: damgalar ANA göre kıyaslanır (timestamptz sütunu
    /// "+00:00" biçiminde döner, metin sütunu gönderileni aynen). Bilgi yoksa
    /// (satır dönmedi, kimlik ya da damga yok) nil.
    static func keptCloudVersion(sent: JSONObject, returned rows: [JSONObject]) -> KeptRow? {
        guard let row = rows.first, let id = sent.str("id"), row.str("id") == id,
              let s = sent.str("updatedAt"), let k = row.str("updatedAt") else { return nil }
        guard let sd = stampMillis(s), let kd = stampMillis(k) else {
            return s == k ? nil : KeptRow(row: row, newer: false)
        }
        return sd == kd ? nil : KeptRow(row: row, newer: kd > sd)
    }

    /// ISO 8601 damgası → milisaniye (kesirli ya da kesirsiz; "Z" ya da "+00:00").
    static func stampMillis(_ s: String) -> Double? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        guard let d = withFraction.date(from: s) ?? plain.date(from: s) else { return nil }
        return (d.timeIntervalSince1970 * 1000).rounded()
    }
}

extension Dictionary where Key == String, Value == JSONValue {
    func str(_ k: String) -> String? { self[k]?.string }
}
