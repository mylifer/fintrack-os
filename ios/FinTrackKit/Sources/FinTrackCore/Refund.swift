import Foundation

/* ── İade — web src/components/transactions/RefundModal.tsx ─────────────────
   Orijinal gider DEĞİŞMEZ; YENİ bir gider satırı NEGATİF tutarla yazılır
   (refundOfId → orijinal). Tüm toplamlar (bakiye, kategori, rapor) iadeyi
   harcamadan düşer; gelir şişmez. Aynı işleme yapılan iadelerin toplamı
   orijinal tutarı aşamaz. Bölünmüş kategoride paylar orantılı geri alınır.
─────────────────────────────────────────────────────────────────────────── */

public enum Refund {
    public static let tag = "#İade"

    /// İade edilebilir mi (web: gider ve pozitif tutar)
    public static func canRefund(_ t: Transaction) -> Bool {
        t.type == .expense && t.amount > 0 && t.isLive && t.plannedRecurringId == nil
    }

    /// İadenin bağlanacağı kayıt ve sınırı (web src/lib/utils/refund-target.ts).
    /// Taksitli alımda banka tutarın TAMAMINI tek seferde iade eder (taksitli
    /// iade bölünmez). Bu yüzden bir taksitten açılan "İade işle" grubun
    /// toplamı üzerinden çalışır: iade 1. taksite bağlanır, "Tam iade" grubun
    /// toplamından önceki iadeleri düşer, sınır grup düzeyindedir (grubun
    /// HERHANGİ bir taksitine bağlı iadeler sayılır). Toplamlar kuruş üzerinden.
    /// Tekil alımda aynı kurallar o satır için geçerlidir.
    public struct Target {
        /// İadenin refundOfId'si (taksitli alımda 1. taksit)
        public let anchor: Transaction
        /// Alımın toplamı (büyüklük)
        public let total: Double
        /// Daha önce iade edilen (büyüklük)
        public let refunded: Double
        /// Kalan iade edilebilir (büyüklük, en az 0)
        public let remaining: Double
        /// Taksit sayısı; tekil alımda 0
        public let installments: Int
        /// Toplam üzerinden kategori payları (bölünmüş alımda), yoksa nil
        public let splits: [CategorySplit]?
    }

    public static func target(_ original: Transaction, in txs: [Transaction]) -> Target {
        var group: [Transaction] = []
        if original.isInstallment, let g = original.installGroupId {
            group = Installments.groupRows(g, in: txs)
        }
        let rows = group.isEmpty ? [original] : group
        let anchor = rows[0]
        let ids = Set(rows.map(\.id))
        let totalMinor = rows.reduce(0) { $0 + abs(Money.toMinor($1.amount)) }
        let refundedMinor = txs
            .filter { t in t.isLive && t.refundOfId.map { ids.contains($0) } == true }
            .reduce(0) { $0 + abs(Money.toMinor($1.amount)) }
        let splits = rows.count > 1 ? Installments.groupCategorySplits(anchor, rows) : anchor.categorySplits
        return Target(anchor: anchor,
                      total: Money.toMajor(totalMinor),
                      refunded: Money.toMajor(refundedMinor),
                      remaining: Money.toMajor(max(0, totalMinor - refundedMinor)),
                      installments: group.count,
                      splits: (splits?.count ?? 0) > 1 ? splits : nil)
    }

    /// Kalan iade edilebilir tutar (alım − önceki iadeler; taksitli alımda grup düzeyinde)
    public static func remaining(_ original: Transaction, in txs: [Transaction]) -> Double {
        target(original, in: txs).remaining
    }

    /// Payları yeni tutara orantılı ölçekle (web rescaleSplits); son paya kalan
    public static func rescaleSplits(_ splits: [CategorySplit], to next: Double) -> [CategorySplit] {
        guard !splits.isEmpty else { return [] }
        let oldMinor = splits.reduce(0) { $0 + Money.toMinor($1.amount) }
        let nextMinor = Money.toMinor(next)
        if oldMinor == 0 {
            let parts = Money.split(next, splits.count)
            return zip(splits, parts).map { CategorySplit(categoryId: $0.categoryId, amount: $1) }
        }
        var acc = 0
        return splits.enumerated().map { i, s in
            if i == splits.count - 1 { return CategorySplit(categoryId: s.categoryId, amount: Money.toMajor(nextMinor - acc)) }
            let part = Money.safeInt(Money.jsRound(Double(nextMinor) * Double(Money.toMinor(s.amount)) / Double(oldMinor)))
            acc += part
            return CategorySplit(categoryId: s.categoryId, amount: Money.toMajor(part))
        }
    }

    public enum RefundError: LocalizedError, Equatable {
        case alreadyRefunded, amount, exceeds(Double)
        public var errorDescription: String? {
            switch self {
            case .alreadyRefunded: "Bu işlem zaten tamamen iade edilmiş."
            case .amount: "Geçerli bir tutar girin."
            case .exceeds(let r): "İade tutarı kalan iade edilebilir tutarı (\(Fmt.amountInput(r))) aşamaz."
            }
        }
    }

    /// İade satırı. `amount` nil = tam iade (kalan tutar).
    public static func make(_ original: Transaction, amount: Double?, date: String, all: [Transaction], fx: FX,
                            now: String, id: String = UUID().uuidString.lowercased(),
                            today: String = DateUtil.today()) throws -> Transaction {
        // Taksitli alımda toplam, sınır ve bağ (1. taksit) grup düzeyindedir
        let goal = target(original, in: all)
        let anchor = goal.anchor
        let rem = goal.remaining
        guard rem > 0 else { throw RefundError.alreadyRefunded }
        let value = amount ?? rem
        guard value > 0 else { throw RefundError.amount }
        if Money.toMinor(value) > Money.toMinor(rem) { throw RefundError.exceeds(rem) }
        let neg = -abs(value)
        var raw: JSONObject = [
            "id": .string(id), "type": "expense", "amount": .number(neg),
            "currency": .string(anchor.currency.rawValue), "date": .string(date),
            "accountId": .string(anchor.accountId), "categoryId": JSONValue(anchor.categoryId),
            "merchant": JSONValue(anchor.merchant), "description": .string("[İade] \(anchor.description)"),
            "refundOfId": .string(anchor.id),
            "tags": .array(Tags.dedupe((anchor.tags ?? []) + [tag]).map { .string($0) }),
            "familyMemberId": JSONValue(anchor.familyMemberId), "recipientId": JSONValue(anchor.recipientId),
            "isInstallment": .bool(false), "createdAt": .string(now), "updatedAt": .string(now),
            "deleted_at": .null, "workspaceId": JSONValue(anchor.workspaceId),
        ]
        // Bölünmüş alımda paylar orantılı geri alınır; taksitli alımda paylar grubun toplamından
        if let s = goal.splits {
            raw["categorySplits"] = .array(rescaleSplits(s, to: neg).map {
                .object(["categoryId": .string($0.categoryId), "amount": .number($0.amount)])
            })
        }
        if let snap = fx.baseSnapshot(neg, anchor.currency) { raw["amountTry"] = .number(snap) }
        if date > today { raw["approvalStatus"] = .string(ApprovalStatus.pending.rawValue) }
        return Transaction(raw: raw)
    }
}

extension Transaction {
    /// Yalnız iade bağı olan satır: silinebilir (yan etkisi yok — web)
    public var isPlainRefund: Bool {
        refundOfId != nil && debtId == nil && debtPrincipalId == nil && installGroupId == nil && !isInstallment
            && workspaceTransferId == nil && icon == nil && systemKind == nil
    }
}
