import Foundation
import FinTrackCore

// Ödeme Takibi, kart takvimi ve kart ekstresi

extension AppModel {
    // MARK: Ödeme Takibi

    /// Seçilen ayın ödeme satırları (web PaymentBoard liste görünümü): o ayın
    /// satırları + önceki aylardan gecikmişler. Kartlar ve 'borçluyum' borçlar.
    public func paymentBoard(month: String) -> (targets: [PaymentTarget], monthRows: [PaymentRow], carryRows: [PaymentRow]) {
        Self.paymentRows(accounts: accounts, debts: debts, plans: paymentPlans, occurrences: paymentOccurrences,
                         transactions: transactions, balances: balances, fx: fx, month: month)
    }

    nonisolated static func paymentRows(accounts: [Account], debts: [Debt], plans: [PaymentPlan],
                                        occurrences: [PaymentOccurrence], transactions: [Transaction],
                                        balances: [String: Double], fx: FX, month: String)
        -> (targets: [PaymentTarget], monthRows: [PaymentRow], carryRows: [PaymentRow]) {
        let targets = PaymentSchedule.buildTargets(accounts: accounts, debts: debts, plans: plans, balances: balances)
        let shown = targets.filter(\.isActive)
        let earliest = shown.map(\.startMonth).min() ?? month
        let allRows = PaymentSchedule.buildSchedule(
            targets: shown, occurrences: occurrences, transactions: transactions,
            from: min(month, earliest), to: month, today: DateUtil.today(),
            cardPayments: CardPayments.assignCardPayments(accounts: accounts, transactions: transactions), fx: fx)
        // Kalanı 0 ve aylık tutarı olmayan borcun AÇIK ayları: ödenecek bir şey yok
        // (web bunları sürekli "gecikmiş" gösteriyor). Ödenmiş ayları kalır.
        let rows = allRows.filter { r in
            !(r.target.kind == .debt && r.target.outstanding == 0 && r.target.defaultAmount == nil
              && r.state == .open && r.remaining == 0)
        }
        return (targets, rows.filter { $0.month == month }, rows.filter { $0.month < month && $0.timing == .overdue })
    }

    /// Ödeme Takibi "Öde" (web payRow): isteğe bağlı ödeme işlemi (+ borçta borç
    /// satırı) ve ayın kaydı "ödendi". Borç işlemleriyle aynı sıraya girer.
    public func payRow(_ row: PaymentRow, input: PaymentActions.PayInput,
                       transactionId: String = UUID().uuidString.lowercased()) async throws {
        try await serializedDebtOp {
            let from = self.account(input.fromAccountId)
            let out = try PaymentActions.pay(row: row, input: input, from: from, occurrences: self.all.paymentOccurrences,
                                             existingTransactionIds: Set(self.all.transactions.filter(\.isLive).map(\.id)),
                                             fx: self.fx, workspaceId: self.activeWorkspaceId, now: Self.nowISO(),
                                             transactionId: transactionId)
            if let t = out.transaction { try await self.write(t, in: \.transactions) }
            if let delta = out.debtDeltaTry, let debt = self.all.debts.first(where: { $0.id == row.target.id }) {
                await self.writeFollowUp(debt.applyingPayment(delta, installments: 1), in: \.debts)
            }
            // Ay kaydı işlem yazıldıktan SONRA güncel satırın üstüne (arada gelen
            // web düzenlemesi — not, kesim tarihi — ezilmesin)
            let current = self.all.paymentOccurrences.first { $0.id == out.occurrence.id && $0.isLive }
            let occurrence = PaymentActions.remerge(out.occurrence, onto: current)
            if out.transaction != nil {
                await self.writeFollowUp(occurrence, in: \.paymentOccurrences)
            } else {
                // Tek yazma bu: hata kullanıcıya dönsün (sessizce "ödendi" sanılmasın)
                try await self.write(occurrence, in: \.paymentOccurrences)
            }
        }
    }

    // MARK: Ödeme Takibi düzenlemeleri (web payments/actions.ts)

    private func applyPaymentWrites(_ w: PaymentEdits.Writes) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        try await batched {
            var first = true
            if let plan = w.plan {
                try await write(plan, in: \.paymentPlans)
                first = false
            }
            for o in w.occurrences {
                if first { try await write(o, in: \.paymentOccurrences); first = false }
                else { await writeFollowUp(o, in: \.paymentOccurrences) }
            }
            if let a = w.account {
                if first { try await write(a, in: \.accounts) } else { await writeFollowUp(a, in: \.accounts) }
            }
        }
    }

    /// "Ödendi" işaretini kaldır; `deleteTransaction` ise bağlı ödeme işlemi de silinir
    /// (bakiye ve borç geri alınır). İşlem önce silinir; olmazsa işaret kalır.
    public func unpayRow(_ row: PaymentRow, deleteTransaction: Bool) async throws {
        try await UserAction.run {
            if deleteTransaction, let id = row.occurrence?.transactionId,
               let t = all.transactions.first(where: { $0.id == id && $0.isLive }) {
                try await delete(t)
            }
            try await applyPaymentWrites(.init(occurrences: [
                PaymentEdits.unpay(row, existing: all.paymentOccurrences, workspaceId: activeWorkspaceId, now: Self.nowISO()),
            ]))
        }
    }

    public func setRowSkipped(_ row: PaymentRow, _ on: Bool) async throws {
        try await applyPaymentWrites(.init(occurrences: [
            PaymentEdits.setStatus(row, skipped: on, existing: all.paymentOccurrences, workspaceId: activeWorkspaceId,
                                   now: Self.nowISO()),
        ]))
    }

    public func resetRowOverrides(_ row: PaymentRow) async throws {
        guard let o = PaymentEdits.resetOverrides(row, existing: all.paymentOccurrences, workspaceId: activeWorkspaceId,
                                                  now: Self.nowISO()) else { return }
        try await applyPaymentWrites(.init(occurrences: [o]))
    }

    public func saveRowEdit(_ row: PaymentRow, values: PaymentEdits.RowValues, scope: PaymentEdits.Scope) async throws {
        try await applyPaymentWrites(PaymentEdits.saveRowEdit(
            row, values: values, scope: scope, occurrences: all.paymentOccurrences, plans: all.paymentPlans,
            transactions: transactions, accounts: accounts, fx: fx, workspaceId: activeWorkspaceId, now: Self.nowISO()))
    }

    public func savePlanSettings(_ target: PaymentTarget, values: PaymentEdits.PlanValues) async throws {
        try await applyPaymentWrites(PaymentEdits.savePlanSettings(
            target, values: values, occurrences: all.paymentOccurrences, plans: all.paymentPlans,
            transactions: transactions, accounts: accounts, fx: fx, workspaceId: activeWorkspaceId, now: Self.nowISO()))
    }

    public func setTracking(_ target: PaymentTarget, _ on: Bool) async throws {
        try await applyPaymentWrites(.init(plan: PaymentEdits.setTracking(target, on, plans: all.paymentPlans,
                                                                          workspaceId: activeWorkspaceId, now: Self.nowISO())))
    }

    // MARK: Kart Takvimi (web CardCalendar)

    private func patchAccount(_ a: Account, _ patch: [String: JSONValue]) async throws -> Account {
        var raw = (all.accounts.first { $0.id == a.id } ?? a).raw
        for (k, v) in patch { raw[k] = v }
        let out = Account(raw: raw)
        try await write(out, in: \.accounts)
        return out
    }

    private func patchCardPlan(_ a: Account, dayOfMonth: Int?) async {
        let id = PaymentSchedule.planIdFor(.card, a.id)
        var raw: JSONObject = all.paymentPlans.first { $0.id == id }?.raw ?? [
            "id": .string(id), "targetKind": "card", "targetId": .string(a.id), "isActive": .bool(true),
            "createdAt": .string(Self.nowISO()), "workspaceId": JSONValue(a.workspaceId ?? activeWorkspaceId),
        ]
        raw["dayOfMonth"] = dayOfMonth.map { .number(Double($0)) } ?? .null
        raw["deleted_at"] = .null
        await writeFollowUp(PaymentPlan(raw: raw), in: \.paymentPlans)
    }

    /// Kesim günü: son ödeme kendiliğinden kesim + fark (bankada 10 gün)
    public func setCardStatementDay(_ a: Account, _ day: Int?) async throws {
        try await UserAction.run {
            let resolved = BankRules.resolveCardDays(account: a, plan: CardStatements.plan(for: a, in: paymentPlans))
            let g = resolved.days.gapDays ?? resolved.rule.gapDays
            let cur = all.accounts.first { $0.id == a.id } ?? a
            try await freezeCardHistory(cur, statementDay: day, dueGapDays: day != nil ? g : cur.dueGapDays,
                                        holidayRule: cur.holidayRule,
                                        planDay: day.map { BankRules.nominalDueDay($0, g) } ?? cardPlan(cur)?.dayOfMonth)
            let updated = try await patchAccount(a, ["statementDay": day.map { .number(Double($0)) } ?? .null])
            guard let day else { return }
            _ = try await patchAccount(updated, ["dueGapDays": .number(Double(g))])
            await patchCardPlan(updated, dayOfMonth: BankRules.nominalDueDay(day, g))
        }
    }

    /// Kesimden son ödemeye gün farkı (nil = sabit son ödeme günü)
    public func setCardGap(_ a: Account, _ gap: Int?) async throws {
        try await UserAction.run {
            let cur = all.accounts.first { $0.id == a.id } ?? a
            var nextPlanDay = cardPlan(cur)?.dayOfMonth
            if let gap, let sd = cur.statementDay { nextPlanDay = BankRules.nominalDueDay(sd, gap) }
            try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: gap,
                                        holidayRule: cur.holidayRule, planDay: nextPlanDay)
            let updated = try await patchAccount(a, ["dueGapDays": gap.map { .number(Double($0)) } ?? .null])
            if let gap, let sd = updated.statementDay { await patchCardPlan(updated, dayOfMonth: BankRules.nominalDueDay(sd, gap)) }
        }
    }

    /// Son ödeme günü elle: sabit gün modu (fark silinir)
    public func setCardDueDay(_ a: Account, _ day: Int?) async throws {
        try await UserAction.run {
            let cur = all.accounts.first { $0.id == a.id } ?? a
            try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: nil,
                                        holidayRule: cur.holidayRule, planDay: day)
            let updated = try await patchAccount(a, ["dueGapDays": .null])
            await patchCardPlan(updated, dayOfMonth: day)
        }
    }

    /// Kesim/son ödeme kuralı değişmeden ÖNCE kapanmış ekstrelerin tarihlerini
    /// ayın kaydına yaz (PaymentEdits.freezeCardHistory, ödeme denetimi #4).
    /// Değerler kartın YENİ kesim günü / farkı / tatil kuralı / son ödeme günüdür.
    func freezeCardHistory(_ a: Account, statementDay: Int?, dueGapDays: Int?,
                                   holidayRule: String?, planDay: Int?) async throws {
        let writes = PaymentEdits.freezeCardHistory(
            a, statementDay: statementDay, dueGapDays: dueGapDays, holidayRule: holidayRule, planDay: planDay,
            plans: all.paymentPlans, occurrences: all.paymentOccurrences,
            workspaceId: activeWorkspaceId, now: Self.nowISO())
        guard !writes.isEmpty else { return }
        try await batched {
            for o in writes { try await write(o, in: \.paymentOccurrences) }
        }
    }

    public func setCardMinPct(_ a: Account, _ pct: Double?) async throws {
        _ = try await patchAccount(a, ["minPayPct": pct.map { .number($0) } ?? .null])
    }

    public func setCardHolidayRule(_ a: Account, _ rule: HolidayRule) async throws {
        try await UserAction.run {
            let cur = all.accounts.first { $0.id == a.id } ?? a
            try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: cur.dueGapDays,
                                        holidayRule: rule.rawValue, planDay: cardPlan(cur)?.dayOfMonth)
            _ = try await patchAccount(a, ["holidayRule": .string(rule.rawValue)])
        }
    }

    /// Bir ayın kesim / son ödeme tarihini özelleştir; varsayılana eşitse özel değer kalkar.
    public func setCardCycleDate(_ a: Account, month: String, closing: String?, due: String?) async throws {
        let plan = CardStatements.plan(for: a, in: paymentPlans)
        let days = BankRules.resolveCardDays(account: a, plan: plan).days
        let ovs = CardStatements.overrides(for: a, in: paymentOccurrences)
        let def = CardCycles.cardCycle(days, month, override: nil, prevOverride: ovs[CardCycles.shiftMonthKey(month, -1)])
        var patch: [String: JSONValue] = [:]
        if let closing { patch["statementDate"] = closing == def.closing ? .null : .string(closing) }
        if let due { patch["dueDate"] = due == def.dueDate ? .null : .string(due) }
        guard !patch.isEmpty else { return }
        let o = PaymentEdits.patched(.card, a.id, month, patch, existing: all.paymentOccurrences,
                                     workspaceId: a.workspaceId ?? activeWorkspaceId, now: Self.nowISO())
        try await write(o, in: \.paymentOccurrences)
    }

    // MARK: Kart ekstresi

    /// Kredi kartının açık dönemi ve son `count` ekstresi (web CardStatementPanel).
    public func cardStatements(_ a: Account, count: Int = 6) -> CardStatementResult {
        if count <= 12, var r = derived?.cards[a.id] {
            r.statements = Array(r.statements.prefix(count))
            return r
        }
        return CardStatements.forCard(a, accounts: accounts, transactions: transactions,
                                      plans: paymentPlans, occurrences: paymentOccurrences, fx: fx, count: count)
    }

    public func cardDays(_ a: Account) -> CardDays {
        BankRules.resolveCardDays(account: a, plan: CardStatements.plan(for: a, in: paymentPlans)).days
    }
}
