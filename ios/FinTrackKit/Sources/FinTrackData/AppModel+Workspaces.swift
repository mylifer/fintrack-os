import Foundation
import FinTrackCore

// Kategoriler, kişiler, çalışma alanları, paylaşım

extension AppModel {
    // MARK: Kategoriler, kişiler, çalışma alanları

    public func saveCategory(_ draft: CategoryDraft, editing: Category?,
                             newId: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        if let e = draft.validationError(editing: editing, categories) { throw ServiceError.message(e) }
        let current = editing.flatMap { e in all.categories.first { $0.id == e.id } } ?? editing
        try await write(draft.build(editing: current, categories: categories, workspaceId: activeWorkspaceId, id: newId),
                        in: \.categories)
    }

    /// Arşivle / geri getir. Sistem kategorisi arşivlenemez (web remove).
    public func setCategoryArchived(_ c: Category, _ on: Bool) async throws {
        if on && c.isSystem { throw ServiceError.message("Sistem kategorisi arşivlenemez.") }
        let current = all.categories.first { $0.id == c.id } ?? c
        try await write(current.archived(on), in: \.categories)
    }

    @discardableResult
    public func addPerson(_ name: String, role: Person.Role) async throws -> Person {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw ServiceError.message("Ad gir.") }
        let p = Person.make(name: trimmed, role: role, workspaceId: activeWorkspaceId, now: Self.nowISO())
        try await write(p, in: \.people)
        return p
    }

    public func renamePerson(_ p: Person, to name: String) async throws {
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw ServiceError.message("Ad gir.") }
        let current = all.people.first { $0.id == p.id } ?? p
        try await write(current.renamed(name), in: \.people)
    }

    public func setPersonArchived(_ p: Person, _ on: Bool) async throws {
        let current = all.people.first { $0.id == p.id } ?? p
        try await write(current.archived(on), in: \.people)
    }

    /// Yeni çalışma alanı (web workspace.store add). Kategoriler alan ilk kez
    /// web'de açıldığında varsayılanlarla kurulur; iPhone'dan da eklenebilir.
    @discardableResult
    public func addWorkspace(_ name: String) async throws -> Workspace {
        guard userId != nil else { throw ServiceError.notSignedIn }
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw ServiceError.message("Ad gir.") }
        let w = Workspace.make(name: name, now: Self.nowISO())
        try await write(w, in: \.workspaces)
        workspaces = all.workspaces.filter(\.isLive).sorted {
            $0.isDefault != $1.isDefault ? $0.isDefault : $0.createdAt < $1.createdAt
        }
        return w
    }

    public func renameWorkspace(_ w: Workspace, to name: String) async throws {
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw ServiceError.message("Ad gir.") }
        let current = all.workspaces.first { $0.id == w.id } ?? w
        try await write(current.renamed(name), in: \.workspaces)
        workspaces = all.workspaces.filter(\.isLive).sorted {
            $0.isDefault != $1.isDefault ? $0.isDefault : $0.createdAt < $1.createdAt
        }
    }

    // MARK: Paylaşım (web SharingSettings)

    public typealias Member = SupabaseService.Member

    /// Bu alanın sahibi miyim (paylaşılan alanlarda başkasınındır)
    public func isOwner(_ w: Workspace) -> Bool { !memberIds.contains(w.id) }
    public func isSharedWithMe(_ w: Workspace) -> Bool { memberIds.contains(w.id) }

    public func members(of w: Workspace) async throws -> [Member] {
        guard let service, !isDemo else { return [] }
        return try await service.listMembers(w.id)
    }

    /// Davet bağlantısı (web: <site>/davet/<kod>); karşı taraf web'de ya da iPhone'da kodla katılır
    public func createInviteLink(_ w: Workspace, base: URL) async throws -> (url: URL, token: String) {
        guard let service, !isDemo else { throw ServiceError.message("Örnek veri modunda paylaşım yok.") }
        if w.isDefault { throw ServiceError.message("Varsayılan \"Genel\" alan paylaşılamaz. Aile için ayrı bir alan oluşturun.") }
        let token = try await service.createInvite(w.id)
        return (base.appendingPathComponent("davet").appendingPathComponent(token), token)
    }

    /// Davet bağlantısını ya da kodunu kabul et; alan listesi yenilenir ve o alana geçilir
    public func acceptInvite(_ input: String) async throws {
        guard let service, !isDemo else { throw ServiceError.message("Örnek veri modunda paylaşım yok.") }
        let token = input.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: "/").last.map(String.init) ?? ""
        guard token.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else {
            throw ServiceError.message("Davet kodu tanınmadı. Bağlantının tamamını yapıştır.")
        }
        let ws = try await service.acceptInvite(token)
        await refresh()
        if workspaces.contains(where: { $0.id == ws }) { setActiveWorkspace(ws) }
    }

    /// Üyeyi çıkar (sahip) ya da alandan ayrıl (üye)
    public func removeMember(_ m: Member) async throws {
        guard let service, !isDemo else { return }
        try await service.removeMember(m.workspace_id, userId: m.user_id)
        await refresh()
    }

    public func leaveWorkspace(_ w: Workspace) async throws {
        guard let service, let uid = userId, !isDemo else { return }
        try await service.removeMember(w.id, userId: uid)
        if activeWorkspaceId == w.id, let d = defaultWorkspaceId { setActiveWorkspace(d) }
        await refresh()
    }
}
