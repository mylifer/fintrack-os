import Foundation
import FinTrackCore

// Çalışma alanları arası transfer

extension AppModel {
    // MARK: Çalışma alanları arası transfer

    /// Satırın çalışma alanı (alanı olmayan eski satır varsayılan alana aittir)
    private func workspaceOf<T: SyncRecord>(_ r: T) -> String? { r.workspaceId ?? defaultWorkspaceId }

    /// Etkin alan dışındaki alanlar
    public var otherWorkspaces: [Workspace] { workspaces.filter { $0.id != activeWorkspaceId } }

    /// Bir alanın arşivlenmemiş hesapları (alanlar arası transfer hedefi)
    public func accounts(inWorkspace id: String) -> [Account] {
        all.accounts.filter { $0.isLive && !$0.isArchived && workspaceOf($0) == id }
            .sorted { $0.createdAt < $1.createdAt }
    }

    /// Bir alanın ödenecek (borçluyum, kapanmamış) borçları
    public func payableDebts(inWorkspace id: String) -> [Debt] {
        all.debts.filter { $0.isLive && $0.owe && !$0.isSettled && workspaceOf($0) == id }
    }

    /// Etkin alanın ödenecek borçları (transfer → Borç)
    public var payableDebts: [Debt] { debts.filter { $0.owe && !$0.isSettled } }
    /// Etkin alanın tahsil edilecek alacakları (gelir → Alacak)
    public var receivables: [Debt] { debts.filter { !$0.owe && !$0.isSettled } }

    /// Başka alana transfer (web addCrossWorkspaceTransfer): giden + gelen (+ borç ödemesi).
    func saveWorkspaceTransfer(_ d: TransactionDraft, source: Account, seed: String) async throws {
        guard let ws = activeWorkspaceId, let tws = d.targetWorkspaceId else { throw ServiceError.message("Çalışma alanı seç.") }
        guard let target = all.accounts.first(where: { $0.id == d.toAccountId && $0.isLive && workspaceOf($0) == tws })
        else { throw ServiceError.message("Hedef hesap bulunamadı.") }
        let debt: Debt?
        if d.crossPayDebt {
            guard let found = all.debts.first(where: { $0.id == d.targetDebtId && $0.isLive && workspaceOf($0) == tws })
            else { throw ServiceError.message("Ödenecek borç bulunamadı.") }
            debt = found
        } else {
            debt = nil
        }
        let input = WorkspaceTransfer.Input(source: source, sourceWorkspaceId: ws, target: target, targetWorkspaceId: tws,
                                            amount: d.amount, date: DateUtil.day(d.date), description: d.description,
                                            notes: d.notes, targetDebt: debt)
        let ids = (0..<4).map { DeterministicID.uuid("xws:\(seed):\($0)") }
        try await serializedDebtOp {
            // Borcun EN GÜNCEL hali (sırada bekleyen başka ödeme olabilir)
            var fresh = input
            if let d = debt { fresh.targetDebt = self.all.debts.first { $0.id == d.id } ?? d }
            let out = try WorkspaceTransfer.make(fresh, fx: self.fx, now: Self.nowISO(), ids: ids)
            guard !out.rows.isEmpty else { return }
            // Bacaklar ve (varsa) borcun ödenen tutarı TEK birim (veri denetimi #5)
            var unit = out.rows.map { self.unitRow($0, in: \.transactions) }
            if let debt = out.debt { unit.append(self.unitRow(debt, in: \.debts)) }
            try await self.writeUnit(unit)
        }
    }

    /// İade (web RefundModal): negatif gider satırı; `amount` nil = tam iade.
    public func refund(_ original: Transaction, amount: Double?, date: Date,
                       id: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let t = try Refund.make(original, amount: amount, date: DateUtil.day(date), all: all.transactions,
                                fx: fx, now: Self.nowISO(), id: id)
        try await write(t, in: \.transactions)
    }

    public func refundRemaining(_ original: Transaction) -> Double { Refund.remaining(original, in: all.transactions) }

    /// Toplu düzenleme (web updateMany): uygun satırlara aynı yama. Döner: düzenlenen sayı.
    @discardableResult
    public func bulkUpdate(_ txs: [Transaction], _ patch: BulkEdit.Patch) async throws -> Int {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let targets = txs.compactMap { t in all.transactions.first { $0.id == t.id } }.filter(BulkEdit.canEdit)
        guard let first = targets.first, !patch.isEmpty else { return 0 }
        try await batched {
            try await write(BulkEdit.apply(first, patch), in: \.transactions)
            for t in targets.dropFirst() { await writeFollowUp(BulkEdit.apply(t, patch), in: \.transactions) }
        }
        return targets.count
    }

    /// Toplu silme (web removeMany): her satır kendi kuralıyla (taksit grubu, borç,
    /// stopaj, karşı bacaklar). Silinemeyenler atlanır. Döner: silinen sayı.
    @discardableResult
    public func bulkDelete(_ txs: [Transaction]) async throws -> Int {
        var done = 0
        var seenGroups = Set<String>()
        for t in txs {
            guard let cur = all.transactions.first(where: { $0.id == t.id && $0.isLive }), cur.canDeleteOnIOS else { continue }
            let key = cur.installGroupId ?? cur.workspaceTransferId ?? cur.id
            guard seenGroups.insert(key).inserted else { continue }
            try await delete(cur)
            done += 1
        }
        return done
    }

    /// Etiketi tüm işlemlerde yeniden adlandır (web renameTag). Döner: değişen işlem sayısı.
    @discardableResult
    public func renameTag(_ old: String, to new: String) async throws -> Int {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let rows = BulkEdit.renameTag(old, to: new, in: transactions)
        guard let first = rows.first else { return 0 }
        try await batched {
            try await write(first, in: \.transactions)
            for r in rows.dropFirst() { await writeFollowUp(r, in: \.transactions) }
        }
        return rows.count
    }
}
