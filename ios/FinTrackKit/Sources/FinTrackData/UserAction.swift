import Foundation

/// Kullanıcının tek bir eylemi: içinde yazılan bütün satırlar işlem kaydında aynı
/// kimliği (web batchId) taşır; web'de tek satır görünür ve birlikte geri alınır.
///
/// Kimlik göreve bağlıdır (TaskLocal), ortak bir değişken DEĞİL: ağ beklenirken
/// ikinci bir işlem onaylanınca ortak değişken değişiyor, iki ayrı eylem tek
/// eylem olarak kaydediliyor ve birini geri almak ötekini de geri alıyordu.
enum UserAction {
    @TaskLocal static var id: String?

    /// Süren eylemin kimliği; eylem dışında tek başına yazmada yeni kimlik.
    static func currentOrNew() -> String { id ?? UUID().uuidString.lowercased() }

    /// `body`'yi tek eylem olarak çalıştırır. İç içe çağrı dıştaki eyleme katılır.
    @MainActor
    static func run<R>(_ body: () async throws -> R) async rethrows -> R {
        if id != nil { return try await body() }
        return try await $id.withValue(UUID().uuidString.lowercased()) { try await body() }
    }
}
