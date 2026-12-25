import Foundation
import FinTrackCore

// Bütçeler ve hesaplar

extension AppModel {
    // MARK: Bütçeler

    public func saveBudget(_ draft: BudgetDraft, editing: Budget?, newId: String = UUID().uuidString.lowercased()) async throws {
        if let e = draft.validationError() { throw ServiceError.message(e) }
        let b = draft.build(editing: editing, categories: categories,
                            workspaceId: editing?.workspaceId ?? activeWorkspaceId, id: newId)
        try await write(b, in: \.budgets)
    }

    public func deleteBudget(_ b: Budget) async throws {
        var out = b
        out.raw["deleted_at"] = .string(Self.nowISO())
        try await write(out, in: \.budgets)
    }

    /// Başka bütçede kullanılan kategoriler (formda seçilemez — web ile aynı)
    public func categoriesUsedByOtherBudgets(except id: String?) -> Set<String> {
        Set(budgets.filter { $0.id != id }.flatMap(Calc.budgetCategoryIds))
    }

    // MARK: Hesaplar (web AccountFormModal + accounts.store)

    /// Kartın ödeme planı (son ödeme günü burada)
    public func cardPlan(_ a: Account) -> PaymentPlan? {
        let id = PaymentSchedule.planIdFor(.card, a.id)
        return all.paymentPlans.first { $0.id == id && $0.isLive }
    }

    /// Yeni hesap ya da düzenleme; kartta son ödeme günü plana yazılır.
    @discardableResult
    public func saveAccount(_ draft: AccountDraft, editing: Account?,
                            newId: String = UUID().uuidString.lowercased()) async throws -> Account {
        try await UserAction.run { () async throws -> Account in
            guard userId != nil else { throw ServiceError.notSignedIn }
            if let e = draft.validationError() { throw ServiceError.message(e) }
            let now = Self.nowISO()
            let current = editing.flatMap { e in all.accounts.first { $0.id == e.id } } ?? editing
            let a = draft.build(editing: current, workspaceId: activeWorkspaceId, id: newId, now: now)
            // Kesim/son ödeme günü değişiyorsa kapanmış ekstrelerin tarihleri önce
            // ayın kaydına yazılır: geçmiş ekstreler yeni günle yeniden kurulmaz.
            if let current, current.type == .credit_card, draft.isCreditCard {
                try await freezeCardHistory(current, statementDay: a.statementDay, dueGapDays: a.dueGapDays,
                                            holidayRule: a.holidayRule, planDay: draft.dueDay)
            }
            try await write(a, in: \.accounts)
            if let plan = draft.cardPlan(for: a, existing: cardPlan(a), workspaceId: activeWorkspaceId, now: now) {
                await writeFollowUp(plan, in: \.paymentPlans)
            }
            return a
        }
    }

    public func setAccountArchived(_ a: Account, _ on: Bool) async throws {
        let current = all.accounts.first { $0.id == a.id } ?? a
        try await write(current.archived(on), in: \.accounts)
    }

    /// Hesaba bağlı canlı işlem sayısı (silme onayında gösterilir)
    public func linkedTransactionCount(_ a: Account) -> Int {
        all.transactions.filter { $0.isLive && Calc.touchesAccount($0, a.id) }.count
    }

    /// Hesabı sil (web accounts.store remove): bağlı işlemler (ve alanlar arası
    /// karşı bacakları) silinir, borç ödemeleri geri alınır, bağlı tekrarlayanlar
    /// silinir; yatırım ve borçlardaki hesap bağlantısı temizlenir.
    public func deleteAccount(_ a: Account) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let now = Self.nowISO()
        let linked = all.transactions.filter { $0.isLive && Calc.touchesAccount($0, a.id) }
        let peers = WorkspaceTransfer.peers(of: linked, in: all.transactions)
        let current = all.accounts.first { $0.id == a.id } ?? a
        try await serializedDebtOp {
            try await self.batched {
                var working: [String: Debt] = [:]
                var order: [String] = []
                for t in linked + peers {
                    guard let id = t.debtId, let d = working[id] ?? self.all.debts.first(where: { $0.id == id && $0.isLive })
                    else { continue }
                    if working[id] == nil { order.append(id) }
                    working[id] = DebtPayments.revert(d, payment: t, fx: self.fx)
                }
                // Borçların bu hesaba işaret eden ödeme hesabı bağlantısı temizlenir
                for d in self.all.debts where d.isLive && d.accountId == a.id {
                    if working[d.id] == nil { order.append(d.id) }
                    var raw = (working[d.id] ?? d).raw
                    raw["accountId"] = .null
                    working[d.id] = Debt(raw: raw)
                }
                // Hesap, bağlı işlemleri ve borç geri almaları TEK birim (veri denetimi #7):
                // eskiden borçlar ayrı yazılıyordu; yarıda kalırsa borç geri alınmış,
                // hesap ve ödemeler canlı kalabiliyordu (ya da tersi)
                var unit = [self.unitRow(current.tombstoned(at: now), in: \.accounts)]
                for t in linked + peers { unit.append(self.unitRow(t.tombstoned(at: now), in: \.transactions)) }
                for id in order { if let d = working[id] { unit.append(self.unitRow(d, in: \.debts)) } }
                try await self.writeUnit(unit)
                for r in self.all.recurring where r.isLive && (r.accountId == a.id || r.toAccountId == a.id) {
                    var raw = r.raw
                    raw["deleted_at"] = .string(now)
                    await self.writeFollowUp(RecurringTransaction(raw: raw), in: \.recurring)
                }
                for t in self.all.investments where t.isLive
                    && (t.raw.str("sourceAccountId") == a.id || t.raw.str("targetAccountId") == a.id) {
                    var raw = t.raw
                    raw["linkedTransactionId"] = .null
                    if raw.str("sourceAccountId") == a.id { raw["sourceAccountId"] = .null }
                    if raw.str("targetAccountId") == a.id { raw["targetAccountId"] = .null }
                    await self.writeFollowUp(InvestmentTransaction(raw: raw), in: \.investments)
                }
            }
        }
    }
}
