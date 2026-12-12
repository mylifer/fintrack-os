import Foundation

/* ── Ödeme Takibi düzenlemeleri — web src/lib/payments/actions.ts ──────────
   unpayRow, setRowStatus, resetRowOverrides, saveRowEdit (bu ay / bu ve
   sonraki aylar), savePlanSettings, setTracking. Saf: yazılacak ay kayıtlarını
   ve planı döndürür; AppModel yazar.
   • Varsayılanlar ileriye dönük değişince geçmiş aylar eski değerleriyle
     sabitlenir (freezeBefore) — geçmiş yeniden yazılmaz.
─────────────────────────────────────────────────────────────────────────── */

public enum PaymentEdits {
    public enum Scope: String, Sendable { case month, forward }

    public struct RowValues: Equatable, Sendable {
        /// nil = varsayılan (plan tutarı; yoksa girilmemiş)
        public var amount: Double?
        public var fromAccountId: String?
        public var dueDate: String
        public var note: String?
        public init(amount: Double?, fromAccountId: String?, dueDate: String, note: String?) {
            self.amount = amount; self.fromAccountId = fromAccountId; self.dueDate = dueDate; self.note = note
        }
    }

    public struct PlanValues: Equatable, Sendable {
        public var amount: Double?
        public var fromAccountId: String?
        public var dayOfMonth: Int
        public var startMonth: String
        public var isActive: Bool
        public var notes: String?
        public init(amount: Double?, fromAccountId: String?, dayOfMonth: Int, startMonth: String, isActive: Bool, notes: String?) {
            self.amount = amount; self.fromAccountId = fromAccountId; self.dayOfMonth = dayOfMonth
            self.startMonth = startMonth; self.isActive = isActive; self.notes = notes
        }
    }

    /// Yazılacaklar: ay kayıtları (tombstone dahil) ve plan
    public struct Writes: Sendable {
        public var occurrences: [PaymentOccurrence] = []
        public var plan: PaymentPlan?
        /// Kartın son ödeme günü elle değişti → hesaptaki kesim farkı silinir (web syncCardDueDay)
        public var account: Account?
        public init(occurrences: [PaymentOccurrence] = [], plan: PaymentPlan? = nil) {
            self.occurrences = occurrences
            self.plan = plan
        }
    }

    /// Patch: nil değer = sütunu temizle (web nullify). Kayıt yoksa oluşturulur.
    public static func patched(_ kind: PaymentTargetKind, _ targetId: String, _ month: String,
                               _ patch: [String: JSONValue], existing: [PaymentOccurrence],
                               workspaceId: String?, now: String) -> PaymentOccurrence {
        let id = PaymentSchedule.occurrenceIdFor(kind, targetId, month)
        var raw: JSONObject = existing.first { $0.id == id && $0.isLive }?.raw ?? [
            "id": .string(id), "targetKind": .string(kind.rawValue), "targetId": .string(targetId),
            "month": .string(month), "createdAt": .string(now), "workspaceId": JSONValue(workspaceId),
        ]
        for (k, v) in patch { raw[k] = v }
        raw["deleted_at"] = .null
        return PaymentOccurrence(raw: raw)
    }

    static func tombstone(_ kind: PaymentTargetKind, _ targetId: String, _ month: String,
                          existing: [PaymentOccurrence], now: String) -> PaymentOccurrence? {
        let id = PaymentSchedule.occurrenceIdFor(kind, targetId, month)
        guard var raw = existing.first(where: { $0.id == id && $0.isLive })?.raw else { return nil }
        raw["deleted_at"] = .string(now)
        return PaymentOccurrence(raw: raw)
    }

    /// "Ödendi" işaretini kaldır (bağlı işlem silinmesi ayrı)
    public static func unpay(_ row: PaymentRow, existing: [PaymentOccurrence], workspaceId: String?, now: String) -> PaymentOccurrence {
        patched(row.target.kind, row.target.id, row.month,
                ["status": .null, "paidAmount": .null, "paidDate": .null, "transactionId": .null],
                existing: existing, workspaceId: workspaceId, now: now)
    }

    /// Bu ayı atla (`skipped`) ya da geri al (nil)
    public static func setStatus(_ row: PaymentRow, skipped: Bool, existing: [PaymentOccurrence],
                                 workspaceId: String?, now: String) -> PaymentOccurrence {
        patched(row.target.kind, row.target.id, row.month, ["status": skipped ? "skipped" : .null],
                existing: existing, workspaceId: workspaceId, now: now)
    }

    /// Ayın tutar/tarih/hesap özelleştirmelerini kaldır; durum ya da not yoksa kayıt silinir.
    public static func resetOverrides(_ row: PaymentRow, existing: [PaymentOccurrence], workspaceId: String?,
                                      now: String) -> PaymentOccurrence? {
        guard let occ = row.occurrence else { return nil }
        // Aya özel kesim tarihi de ayın kaydında durur: kayıt silinirse o da gider (web)
        if occ.status == nil && (occ.note ?? "").isEmpty && (occ.statementDate ?? "").isEmpty {
            return tombstone(row.target.kind, row.target.id, row.month, existing: existing, now: now)
        }
        return patched(row.target.kind, row.target.id, row.month,
                       ["amount": .null, "dueDate": .null, "fromAccountId": .null],
                       existing: existing, workspaceId: workspaceId, now: now)
    }

    struct Changes { var amount: Bool; var day: Bool; var from: Bool }

    /// `beforeMonth`tan önceki takip aylarını şimdiki çözülmüş değerleriyle sabitle.
    static func freezeBefore(_ target: PaymentTarget, _ beforeMonth: String, _ changes: Changes,
                             occurrences: [PaymentOccurrence], transactions: [Transaction], accounts: [Account],
                             fx: FX, workspaceId: String?, now: String, today: String) -> [PaymentOccurrence] {
        guard changes.amount || changes.day || changes.from, beforeMonth > target.startMonth else { return [] }
        let rows = PaymentSchedule.buildSchedule(
            targets: [target], occurrences: occurrences, transactions: transactions,
            from: target.startMonth, to: PaymentSchedule.shiftMonth(beforeMonth, -1), today: today,
            cardPayments: CardPayments.assignCardPayments(accounts: accounts, transactions: transactions), fx: fx)
        var out: [PaymentOccurrence] = []
        for r in rows {
            if r.outOfRange || r.occurrence?.status == "paid" { continue }
            var patch: [String: JSONValue] = [:]
            if changes.amount && !r.custom.amount, let a = r.amount { patch["amount"] = .number(a) }
            if changes.day && !r.custom.dueDate { patch["dueDate"] = .string(r.dueDate) }
            if changes.from && !r.custom.fromAccount, let f = r.fromAccountId { patch["fromAccountId"] = .string(f) }
            if !patch.isEmpty {
                out.append(patched(target.kind, target.id, r.month, patch, existing: occurrences, workspaceId: workspaceId, now: now))
            }
        }
        return out
    }

    /// Planı yamala (yoksa oluştur; web savePlan)
    public static func plan(_ target: PaymentTarget, _ patch: [String: JSONValue], plans: [PaymentPlan],
                            workspaceId: String?, now: String) -> PaymentPlan {
        let id = PaymentSchedule.planIdFor(target.kind, target.id)
        var raw: JSONObject = plans.first { $0.id == id }?.raw ?? [
            "id": .string(id), "targetKind": .string(target.kind.rawValue), "targetId": .string(target.id),
            "isActive": .bool(true), "createdAt": .string(now), "workspaceId": JSONValue(workspaceId),
        ]
        for (k, v) in patch { raw[k] = v }
        raw["deleted_at"] = .null
        return PaymentPlan(raw: raw)
    }

    /// Satır düzenleme (web saveRowEdit).
    public static func saveRowEdit(_ row: PaymentRow, values: RowValues, scope: Scope,
                                   occurrences: [PaymentOccurrence], plans: [PaymentPlan], transactions: [Transaction],
                                   accounts: [Account], fx: FX, workspaceId: String?, now: String,
                                   today: String = DateUtil.today()) -> Writes {
        let target = row.target
        let defaultDue = defaultDueDate(target, row.month, fallbackDay: Int(row.dueDate.suffix(2)) ?? 1)
        let note: JSONValue = values.note.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : .string($0) } ?? .null
        var w = Writes()
        if scope == .month {
            let patch: [String: JSONValue] = [
                "amount": JSONValue(values.amount),
                "dueDate": values.dueDate == defaultDue ? .null : .string(values.dueDate),
                "fromAccountId": values.fromAccountId == target.defaultFromAccountId ? .null : JSONValue(values.fromAccountId),
                "note": note,
            ]
            // Web ile aynı: yazılacak yamada hiçbir özel değer kalmadıysa (hesabı boşa
            // çekmek de varsayılana dönmektir) kayıt tutulmaz
            let empty = patch.values.allSatisfy { $0 == .null } && (row.occurrence?.statementDate ?? "").isEmpty
            if empty && row.occurrence?.status == nil {
                if let t = tombstone(target.kind, target.id, row.month, existing: occurrences, now: now) { w.occurrences = [t] }
                return w
            }
            w.occurrences = [patched(target.kind, target.id, row.month, patch, existing: occurrences, workspaceId: workspaceId, now: now)]
            return w
        }
        let day = values.dueDate == defaultDue ? target.dayOfMonth : Int(values.dueDate.suffix(2))
        let changes = Changes(amount: values.amount != target.defaultAmount, day: day != target.dayOfMonth,
                              from: values.fromAccountId != target.defaultFromAccountId)
        w.occurrences = freezeBefore(target, row.month, changes, occurrences: occurrences, transactions: transactions,
                                     accounts: accounts, fx: fx, workspaceId: workspaceId, now: now, today: today)
        w.plan = plan(target, ["amount": JSONValue(values.amount), "fromAccountId": JSONValue(values.fromAccountId),
                               "dayOfMonth": day.map { .number(Double($0)) } ?? .null, "updatedAt": .string(now)],
                      plans: plans, workspaceId: workspaceId, now: now)
        w.account = syncCardDueDay(target, day, accounts: accounts, now: now)
        if let occ = row.occurrence {
            let patch: [String: JSONValue] = occ.status == "paid"
                ? ["note": note]
                : ["amount": .null, "dueDate": .null, "fromAccountId": .null, "note": note]
            w.occurrences.append(patched(target.kind, target.id, row.month, patch, existing: occurrences, workspaceId: workspaceId, now: now))
        } else if note != .null {
            w.occurrences.append(patched(target.kind, target.id, row.month, ["note": note], existing: occurrences,
                                         workspaceId: workspaceId, now: now))
        }
        return w
    }

    /// Hedefin varsayılanları (web savePlanSettings): bu aydan önceki aylar korunur.
    public static func savePlanSettings(_ target: PaymentTarget, values: PlanValues, occurrences: [PaymentOccurrence],
                                        plans: [PaymentPlan], transactions: [Transaction], accounts: [Account], fx: FX,
                                        workspaceId: String?, now: String, today: String = DateUtil.today()) -> Writes {
        var w = Writes()
        // Kartın son ödeme günü değişiyorsa kapanmış ekstrelerin kesim / son ödeme
        // tarihleri önce ayın kaydına yazılır (web freezeCardHistory, ödeme denetimi #4).
        var frozen: [PaymentOccurrence] = []
        var current = occurrences
        if target.kind == .card, values.dayOfMonth != target.dayOfMonth,
           let acc = accounts.first(where: { $0.id == target.id }) ?? target.account {
            let gapCleared = syncCardDueDay(target, values.dayOfMonth, accounts: accounts, now: now) != nil
            frozen = freezeCardHistory(acc, statementDay: acc.statementDay,
                                       dueGapDays: gapCleared ? nil : acc.dueGapDays,
                                       holidayRule: acc.holidayRule, planDay: values.dayOfMonth,
                                       plans: plans, occurrences: occurrences, workspaceId: workspaceId,
                                       now: now, today: today)
            for o in frozen {
                if let i = current.firstIndex(where: { $0.id == o.id }) { current[i] = o } else { current.append(o) }
            }
        }
        w.occurrences = frozen + freezeBefore(target, PaymentSchedule.monthOf(today),
                                     Changes(amount: values.amount != target.defaultAmount,
                                             day: values.dayOfMonth != target.dayOfMonth,
                                             from: values.fromAccountId != target.defaultFromAccountId),
                                     occurrences: current, transactions: transactions, accounts: accounts, fx: fx,
                                     workspaceId: workspaceId, now: now, today: today)
        let notes = values.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        w.plan = plan(target, [
            "amount": JSONValue(values.amount), "fromAccountId": JSONValue(values.fromAccountId),
            "dayOfMonth": .number(Double(values.dayOfMonth)), "startMonth": .string(values.startMonth),
            "isActive": .bool(values.isActive), "notes": notes?.isEmpty == false ? .string(notes!) : .null,
            "updatedAt": .string(now),
        ], plans: plans, workspaceId: workspaceId, now: now)
        w.account = syncCardDueDay(target, values.dayOfMonth, accounts: accounts, now: now)
        return w
    }

    /// Satırın varsayılan son ödeme tarihi (web defaultDueDate): kartta kart döngüsünden
    /// (kesim + fark, tatil kuralı), değilse planın günü.
    static func defaultDueDate(_ target: PaymentTarget, _ month: String, fallbackDay: Int) -> String {
        let day = target.dayOfMonth ?? fallbackDay
        if target.kind == .card, let acc = target.account {
            return CardCycles.cardCycle(BankRules.resolveCardDays(account: acc, plan: target.plan).days, month).dueDate
                ?? PaymentSchedule.dueDateFor(month, day)
        }
        return PaymentSchedule.dueDateFor(month, day)
    }

    /// Kartın son ödeme günü elle değişince: hesapta kesim + fark kayıtlıysa döngü
    /// planın gününü yok sayar — fark silinir (sabit gün modu). Girilen gün zaten
    /// kesim + farkın nominal günüyse fark korunur (web syncCardDueDay).
    static func syncCardDueDay(_ target: PaymentTarget, _ day: Int?, accounts: [Account], now: String) -> Account? {
        guard target.kind == .card, let day, day != target.dayOfMonth,
              let acc = accounts.first(where: { $0.id == target.id }) ?? target.account,
              let gap = acc.dueGapDays else { return nil }
        if let sd = acc.statementDay, day == BankRules.nominalDueDay(sd, gap) { return nil }
        var raw = acc.raw
        raw["dueGapDays"] = .null
        raw["updatedAt"] = .string(now)
        return Account(raw: raw)
    }

    /// Zaman damgasının YEREL günü (createdAt UTC tutulur: yerel 1 Aralık 01:30,
    /// UTC'de 30 Kasım'dır). Yalnız gün olan değer olduğu gibi alınır (web localDay).
    static func localDay(_ stamp: String) -> String {
        if stamp.count == 10 { return stamp }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: stamp) { return DateUtil.day(d) }
        f.formatOptions = [.withInternetDateTime]
        if let d = f.date(from: stamp) { return DateUtil.day(d) }
        return String(stamp.prefix(10))
    }

    /// Kartın kesim günü / farkı / tatil kuralı / son ödeme günü değişmeden ÖNCE
    /// çağrılır (web freezeCardHistory, ödeme denetimi #4): kapanmış ekstrelerin
    /// (kesimi bugünden önce) tarihleri ayın kaydına yazılır ki geçmiş ekstreler
    /// yeni günle yeniden kurulmasın. Yalnız yeni kuralla değişecek tarihler
    /// yazılır; son 12 aya bakılır; kart uygulamaya eklenmeden önceki dönemler
    /// dondurulmaz. Yeni değerler: `statementDay`, `dueGapDays`, `holidayRule`
    /// (hesap) ve `planDay` (planın son ödeme günü — değişmiyorsa bugünkü değer).
    public static func freezeCardHistory(_ account: Account, statementDay: Int?, dueGapDays: Int?,
                                         holidayRule: String?, planDay: Int?,
                                         plans: [PaymentPlan], occurrences: [PaymentOccurrence],
                                         workspaceId: String?, now: String,
                                         today: String = DateUtil.today()) -> [PaymentOccurrence] {
        guard account.type == .credit_card else { return [] }
        let plan = CardStatements.plan(for: account, in: plans)
        let oldDays = BankRules.resolveCardDays(account: account, plan: plan).days
        let newDays = BankRules.resolveCardDays(name: account.name, statementDay: statementDay, dueGapDays: dueGapDays,
                                                holidayRule: holidayRule, planDayOfMonth: planDay).days
        let overrides = CardStatements.overrides(for: account, in: occurrences)
        let since: String? = account.createdAt.isEmpty ? nil : localDay(account.createdAt)
        let frozen = CardCycles.freezeClosedCycles(
            oldDays, newDays, overrides: overrides,
            fromMonth: PaymentSchedule.shiftMonth(PaymentSchedule.monthOf(today), -12),
            beforeClosing: today, sinceDate: since)
        return frozen.map { f in
            var patch: [String: JSONValue] = [:]
            if let s = f.patch.statementDate { patch["statementDate"] = .string(s) }
            if let d = f.patch.dueDate { patch["dueDate"] = .string(d) }
            return patched(.card, account.id, f.month, patch, existing: occurrences,
                           workspaceId: account.workspaceId ?? workspaceId, now: now)
        }
    }

    /// Takibi aç / kapat (web setTracking)
    public static func setTracking(_ target: PaymentTarget, _ on: Bool, plans: [PaymentPlan], workspaceId: String?,
                                   now: String) -> PaymentPlan {
        plan(target, ["isActive": .bool(on), "updatedAt": .string(now)], plans: plans, workspaceId: workspaceId, now: now)
    }
}
