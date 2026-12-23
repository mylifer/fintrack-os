import Foundation
import FinTrackCore

// Borçlar ve hedefler

extension AppModel {
    // MARK: Borçlar (web debts/page.tsx)

    public func debtPrincipal(_ d: Debt) -> Transaction? { DebtDraft.findPrincipal(d, in: all.transactions) }

    /// Yeni borç (+ isteğe bağlı anapara satırı) ya da düzenleme (+ anapara tarihini taşı).
    public func saveDebt(_ draft: DebtDraft, editing: Debt?, newId: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        if let e = draft.validationError() { throw ServiceError.message(e) }
        let now = Self.nowISO()
        let before = editing.flatMap { e in all.debts.first { $0.id == e.id } } ?? editing
        let d = draft.build(editing: before, workspaceId: activeWorkspaceId, id: newId, now: now)
        if let deposit = account(draft.depositAccountId), editing == nil, d.totalAmount > 0,
           deposit.currency != .TRY, fx.rate(deposit.currency) == nil {
            throw DebtPayments.PaymentError.noRate
        }
        try await serializedDebtOp {
            try await self.write(d, in: \.debts)
            if let before {
                if let moved = DebtDraft.movedPrincipal(before: before, borrowDate: draft.borrowDate,
                                                        txs: self.all.transactions, now: now) {
                    await self.writeFollowUp(moved, in: \.transactions)
                }
            } else if let deposit = self.account(draft.depositAccountId), d.totalAmount > 0 {
                let tx = DebtDraft.principalTx(for: d, account: deposit, borrowDate: draft.borrowDate, fx: self.fx, now: now,
                                               id: DeterministicID.uuid("debt-principal:\(d.id)"))
                await self.writeFollowUp(tx, in: \.transactions)
            }
        }
    }

    public func debtLinkedTransactions(_ d: Debt) -> [Transaction] {
        DebtDraft.linkedTransactions(d, in: all.transactions)
    }

    /// Borcu sil; `withTransactions` ise ödemeleri ve anaparayı da (web deleteDebtWithTransactions).
    public func deleteDebt(_ d: Debt, withTransactions: Bool) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let now = Self.nowISO()
        let current = all.debts.first { $0.id == d.id } ?? d
        let linked = withTransactions ? debtLinkedTransactions(current) : []
        try await serializedDebtOp {
            try await self.batched {
                try await self.write(current.tombstoned(at: now), in: \.debts)
                for t in linked { await self.writeFollowUp(t.tombstoned(at: now), in: \.transactions) }
            }
        }
    }

    // MARK: Hedefler

    public func goalProgress(_ g: SavingsGoal) -> Goals.Progress {
        Goals.progress(g, accounts: accounts, balances: balances, fx: fx)
    }

    /// Yeni hedef ya da düzenleme (tüm alanlar). Yeni hedef aktif alana yazılır.
    public func saveGoal(_ g: SavingsGoal) async throws {
        var out = g
        if out.raw["workspaceId"] == nil { out.raw["workspaceId"] = JSONValue(activeWorkspaceId) }
        if out.createdAt.isEmpty { out.createdAt = Self.nowISO() }
        try await write(out, in: \.goals)
    }

    public func adjustGoal(_ g: SavingsGoal, by delta: Double) async throws {
        try await write(Goals.adjusted(g, by: delta), in: \.goals)
    }

    public func deleteGoal(_ g: SavingsGoal) async throws {
        var raw = g.raw
        raw["deleted_at"] = .string(Self.nowISO())
        try await write(SavingsGoal(raw: raw), in: \.goals)
    }
}
