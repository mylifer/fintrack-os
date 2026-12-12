import Foundation

/* ── Satış denetimleri — web sell-limit.ts (findNewOversell) ve
   sell-ledger.ts (planSellResync)

   1) Aşım: bir ekleme/düzenleme/silme, bir satışı o gün elde olandan fazla
      hâle getiriyorsa hiçbir şey yazılmaz. Geriye tarihli satış, alımı azaltma
      ya da silme sonraki satışları eksiye düşüremez. Eski veride zaten olan
      aşım tek başına engel değildir — kullanıcı onu düzeltebilsin.
   2) Yeniden hesap: satıştan ÖNCEKİ bir alım eklenince, düzenlenince ya da
      silinince satışın ortalama maliyeti değişir; "Satış Kârı/Zararı" ve
      anapara satırları eski maliyetle kalıyordu. Sonraki satışların defter
      satırları bugünkü işlemlere göre yeniden planlanır.
─────────────────────────────────────────────────────────────────────────── */

extension InvestmentTrade {

    // MARK: Aşım

    static func earlierInTime(_ a: InvestmentTransaction, _ b: InvestmentTransaction) -> Bool {
        a.date != b.date ? a.date < b.date : a.createdAt < b.createdAt
    }

    /// `a`, `b`'den önce mi (tarih, sonra createdAt).
    public static func isEarlier(_ a: InvestmentTransaction, than b: InvestmentTransaction) -> Bool {
        earlierInTime(a, b)
    }

    /// Satış başına aşım (satılan − o anda elde olan); aşımsız satış yok.
    public static func oversoldSales(_ txs: [InvestmentTransaction], asset: String) -> [String: Double] {
        var out: [String: Double] = [:]
        var q = 0.0
        for t in txs.filter({ $0.isLive && $0.asset == asset }).sorted(by: earlierInTime) {
            if t.type == "buy" { q += t.quantity; continue }
            if exceedsQty(t.quantity, q) { out[t.id] = t.quantity - q }
            q = Swift.max(0, q - t.quantity)
        }
        return out
    }

    public struct OversellProblem {
        /// Aşıma düşen (ya da aşımı büyüyen) ilk satış
        public var sale: InvestmentTransaction
        /// O satış anında elde olan miktar
        public var held: Double
    }

    /// Değişiklik (before → after) bir satışı aşıma düşürüyor ya da aşımını
    /// büyütüyorsa ilk böyle satışı döndürür.
    public static func findNewOversell(before: [InvestmentTransaction], after: [InvestmentTransaction],
                                       assets: Set<String>) -> OversellProblem? {
        var first: OversellProblem?
        for asset in assets {
            let was = oversoldSales(before, asset: asset)
            let now = oversoldSales(after, asset: asset)
            for (id, deficit) in now {
                if deficit <= (was[id] ?? 0) + qtyTolerance(deficit) { continue }
                guard let sale = after.first(where: { $0.id == id }) else { continue }
                if first == nil || earlierInTime(sale, first!.sale) {
                    first = OversellProblem(sale: sale, held: Swift.max(0, sale.quantity - deficit))
                }
            }
        }
        return first
    }

    /// Kullanıcıya gösterilen ret metni (web assertNoNewOversell).
    public static func oversellMessage(_ p: OversellProblem, changedId: String) -> String {
        let label = Asset.label(p.sale.asset)
        let day = DateUtil.display(String(p.sale.date.prefix(10)), "d MMMM yyyy")
        if p.sale.id == changedId {
            return "\(day) tarihinde elde \(qtyText(p.held)) \(label) vardı; daha fazlasını satamazsın."
        }
        return "Bu değişiklikle \(day) tarihli \(qtyText(p.sale.quantity)) \(label) satışı, o gün elde olandan (\(qtyText(p.held))) fazla olur. Önce o satışı düzelt ya da sil."
    }

    // MARK: Satış defterini yeniden hesapla

    public enum LedgerChange {
        /// Var olan satırın yeni hali (yalnız tutar/açıklama/tür alanları değişir)
        case patch(before: Transaction, after: Transaction)
        case create(Transaction)
        case delete(Transaction)
    }

    public struct SellResync {
        public var sale: InvestmentTransaction
        public var changes: [LedgerChange]
        /// Satırın bağ alanları: değer ya da .null (bağ kalkar)
        public var linkPatch: JSONObject
        public var pnlFrom: Double
        public var pnlTo: Double
        public var currency: CurrencyCode
    }

    public enum SellResyncResult {
        case fix(SellResync)
        /// Otomatik dokunulmaz (borca bağlı, bölünmüş, kur yok …)
        case manual(sale: InvestmentTransaction, reason: String)
    }

    public struct SellResyncContext {
        public var investments: [InvestmentTransaction]
        public var ledger: [Transaction]
        public var fx: FX
        public var fundTax: FundTaxConfig
        public var categories: [Category]
        public var newId: () -> String
        public var now: String

        public init(investments: [InvestmentTransaction], ledger: [Transaction], fx: FX, fundTax: FundTaxConfig,
                    categories: [Category], newId: @escaping () -> String, now: String) {
            self.investments = investments; self.ledger = ledger; self.fx = fx; self.fundTax = fundTax
            self.categories = categories; self.newId = newId; self.now = now
        }
    }

    static func signedMinor(_ t: Transaction?) -> Int {
        guard let t else { return 0 }
        return (t.type == .income ? 1 : -1) * Money.toMinor(t.amount)
    }

    static func manualReason(_ rows: [Transaction?]) -> String? {
        for case let r? in rows {
            if r.debtId != nil { return "bağlı satır bir borca bağlı" }
            if (r.categorySplits?.count ?? 0) > 1 { return "bağlı satır kategorilere bölünmüş" }
        }
        return nil
    }

    /// Satışın defter satırları bugünkü yatırım işlemlerine göre olması gerekenden
    /// farklıysa yazılacak değişiklikler; aynıysa nil. 1 kuruşluk fark sayılmaz.
    public static func planSellResync(_ sale: InvestmentTransaction, _ ctx: SellResyncContext) -> SellResyncResult? {
        guard sale.type == "sell", sale.targetAccountId != nil, let saleId = sale.linkedTransactionId else { return nil }
        func live(_ id: String?) -> Transaction? {
            guard let id else { return nil }
            return ctx.ledger.first { $0.id == id && $0.isLive }
        }
        guard let saleRow = live(saleId) else { return .manual(sale: sale, reason: "bağlı satış satırı silinmiş") }
        let pnlRow = live(sale.pnlLinkedTransactionId)
        let taxRow = live(sale.taxLinkedTransactionId)
        if let m = manualReason([saleRow, pnlRow, taxRow]) { return .manual(sale: sale, reason: m) }

        // Hesabın kuru: satırın kendi damgasından (yazıldığı günün kuru), yoksa canlı
        let currency = saleRow.currency
        var rate: Double?
        if currency == .TRY { rate = 1 } else {
            if let tl = saleRow.amountTry, tl != 0, saleRow.amount != 0 { rate = tl / saleRow.amount }
            else { rate = ctx.fx.rate(currency) }
        }
        guard let rate, rate > 0 else { return .manual(sale: sale, reason: "\(currency.rawValue) kuru bilinmiyor") }

        let proceedsTry = sale.quantity * sale.pricePerUnit
        let costTry = sale.quantity * avgCostAt(ctx.investments, asset: sale.asset, date: sale.date,
                                                createdAt: sale.createdAt, excluding: sale.id)

        // Stopaj oranı: satır varsa onun oranı korunur (ayar sonradan değişmiş olabilir)
        var taxRate = ctx.fundTax.rate(sale.asset)
        if let taxRow {
            let oldGainTry = pnlRow.map { ($0.amountTry ?? $0.amount * rate) * ($0.type == .income ? 1 : -1) } ?? 0
            let oldTaxTry = taxRow.amountTry ?? taxRow.amount * rate
            if oldGainTry > 0 { taxRate = Money.jsRound(oldTaxTry / oldGainTry * 100 * 100) / 100 }
        }
        let plan = planSellLedger(proceedsTry: proceedsTry, costTry: costTry, taxRate: taxRate, rate: rate)

        let saleDiff = abs(Money.toMinor(saleRow.amount) - Money.toMinor(plan.sale))
        let pnlDiff = abs(signedMinor(pnlRow) - Money.toMinor(plan.pnl))
        if saleDiff <= 1 && pnlDiff <= 1 { return nil }

        var changes: [LedgerChange] = []
        var linkPatch: JSONObject = [:]
        func stamp(_ amount: Double, _ tl: Double) -> Double { currency == .TRY ? amount : tl }
        func patched(_ row: Transaction, _ fields: JSONObject) -> Transaction {
            var r = row.raw
            for (k, v) in fields { r[k] = v }
            r["updatedAt"] = .string(ctx.now)
            return Transaction(raw: r)
        }
        let label = Asset.label(sale.asset)
        let ic = icon(sale.asset)

        changes.append(.patch(before: saleRow, after: patched(saleRow, [
            "amount": .number(plan.sale), "amountTry": .number(stamp(plan.sale, plan.saleTry)),
            "description": .string(sellDescription(sale.asset, sale.quantity,
                                                   proceeds: plan.hasCost ? Money.toMajor(Money.toMinor(proceedsTry)) : nil)),
        ])))

        func template(_ type: TransactionType, _ amount: Double, _ tl: Double, _ desc: String,
                      category: String? = nil) -> Transaction {
            var raw: JSONObject = [
                "id": .string(ctx.newId()), "type": .string(type.rawValue), "amount": .number(amount),
                "currency": .string(currency.rawValue), "amountTry": .number(stamp(amount, tl)),
                "date": .string(saleRow.date), "accountId": .string(saleRow.accountId), "icon": .string(ic),
                "description": .string(desc), "isInstallment": .bool(false),
                "createdAt": .string(ctx.now), "updatedAt": .string(ctx.now), "deleted_at": .null,
            ]
            if let category { raw["categoryId"] = .string(category) }
            if let ws = saleRow.raw.str("workspaceId") { raw["workspaceId"] = .string(ws) }
            return Transaction(raw: raw)
        }

        let needPnl = plan.hasCost && abs(Money.toMinor(plan.pnl)) >= 1
        let pnlType: TransactionType = plan.pnl > 0 ? .income : .expense
        let pnlText = plan.pnl > 0 ? "\(label) Satış Kârı" : "\(label) Satış Zararı"
        if needPnl, let pnlRow {
            changes.append(.patch(before: pnlRow, after: patched(pnlRow, [
                "type": .string(pnlType.rawValue), "amount": .number(abs(plan.pnl)),
                "amountTry": .number(stamp(abs(plan.pnl), abs(plan.pnlTry))), "description": .string(pnlText),
            ])))
        } else if needPnl {
            let row = template(pnlType, abs(plan.pnl), abs(plan.pnlTry), pnlText)
            changes.append(.create(row))
            linkPatch["pnlLinkedTransactionId"] = .string(row.id)
        } else if let pnlRow {
            changes.append(.delete(pnlRow))
            linkPatch["pnlLinkedTransactionId"] = .null
        }

        let needTax = Money.toMinor(plan.tax) >= 1
        if needTax, let taxRow {
            if Money.toMinor(taxRow.amount) != Money.toMinor(plan.tax) {
                changes.append(.patch(before: taxRow, after: patched(taxRow, [
                    "amount": .number(plan.tax), "amountTry": .number(stamp(plan.tax, plan.taxTry)),
                ])))
            }
        } else if needTax {
            let vergi = ctx.categories.first {
                $0.raw.flag("isSystem") == true && $0.scope == .expense && $0.name == "Vergi" && !$0.isArchived
            }?.id
            let row = template(.expense, plan.tax, plan.taxTry, "\(label) Satış Stopajı", category: vergi)
            changes.append(.create(row))
            linkPatch["taxLinkedTransactionId"] = .string(row.id)
        } else if let taxRow {
            changes.append(.delete(taxRow))
            linkPatch["taxLinkedTransactionId"] = .null
        }

        return .fix(SellResync(sale: sale, changes: changes, linkPatch: linkPatch,
                               pnlFrom: Money.toMajor(signedMinor(pnlRow)), pnlTo: plan.pnl, currency: currency))
    }

    /// Değişen noktadan (`from`) SONRAKİ, `assets` içindeki satışların düzeltmeleri.
    /// Elle bakılması gerekenler atlanır (otomatik dokunulmaz).
    public static func laterSaleFixes(assets: Set<String>, fromDate: String, fromCreatedAt: String,
                                      skipId: String?, _ ctx: SellResyncContext) -> [SellResync] {
        ctx.investments.compactMap { s -> SellResync? in
            guard s.isLive, s.type == "sell", assets.contains(s.asset), s.id != skipId,
                  s.date > fromDate || (s.date == fromDate && s.createdAt > fromCreatedAt),
                  case .fix(let f)? = planSellResync(s, ctx) else { return nil }
            return f
        }
    }
}
