import Foundation

/* ── Yatırım alım / satımı — web src/store/investment.store.ts ──────────────
   Yatırım satırı (investment_transactions) + hesaba bağlı defter satırları:
     • alım:  hesaptan gider "N Gr Altın Alımı" (ikonlu → akışa girmez)
     • satış: hesaba gelir "N Gr Altın Satışı" (maliyet kadar, ikonlu), kâr
       varsa "… Satış Kârı" gelir / zarar varsa "… Satış Zararı" gider (ikonlu,
       gerçekleşen K/Z), TEFAS fonunda stopaj açıksa "… Satış Stopajı" gider.
   Defter satırları HESABIN para biriminde yazılır (TL tutar kurla çevrilir;
   kur yoksa hiçbir şey yazılmaz). Maliyet bazı SATIŞ ANINDAKİ ortalama maliyet.
   Düzenleme: eski bağlı satırlar silinip yenileri yazılır (web updateTransaction).
─────────────────────────────────────────────────────────────────────────── */

/// TEFAS fon stopajı ayarı (web settings.store fundTax*; cihazda saklanır).
public struct FundTaxConfig: Codable, Equatable, Sendable {
    public var enabled = false
    public var defaultRate = 0.0
    /// Fon kodu → oran (%); varsayılanı ezer (0 dahil)
    public var rates: [String: Double] = [:]

    public init(enabled: Bool = false, defaultRate: Double = 0, rates: [String: Double] = [:]) {
        self.enabled = enabled; self.defaultRate = defaultRate; self.rates = rates
    }

    static func clamp(_ r: Double) -> Double { r.isFinite ? min(100, max(0, r)) : 0 }

    /// Bu varlığa uygulanacak stopaj oranı (%). TEFAS dışında 0.
    public func rate(_ asset: String) -> Double {
        guard enabled, Asset.kind(asset) == .fund else { return 0 }
        return Self.clamp(rates[Asset.code(asset)] ?? defaultRate)
    }

    /// Kâr üzerinden stopaj — zararda 0, kuruşa yuvarlı (web taxOnGain).
    public static func taxOnGain(_ gain: Double, rate: Double) -> Double {
        guard gain > 0, rate > 0 else { return 0 }
        return Money.jsRound(gain * rate) / 100
    }
}

extension InvestmentTransaction {
    public var sourceAccountId: String? { raw.str("sourceAccountId") }
    public var targetAccountId: String? { raw.str("targetAccountId") }
    public var linkedTransactionId: String? { raw.str("linkedTransactionId") }
    public var pnlLinkedTransactionId: String? { raw.str("pnlLinkedTransactionId") }
    public var taxLinkedTransactionId: String? { raw.str("taxLinkedTransactionId") }

    public func tombstoned(at now: String) -> InvestmentTransaction {
        var r = raw
        r["deleted_at"] = .string(now)
        return InvestmentTransaction(raw: r)
    }
}

public enum InvestmentTrade {
    public struct Input: Equatable, Sendable {
        public var type: String          // 'buy' | 'sell'
        public var asset: String
        public var quantity: Double
        public var pricePerUnit: Double  // TL
        public var date: String
        public var accountId: String?    // alımda kaynak, satışta hedef
        public var note: String?

        public init(type: String, asset: String, quantity: Double, pricePerUnit: Double, date: String,
                    accountId: String?, note: String?) {
            self.type = type; self.asset = asset; self.quantity = quantity; self.pricePerUnit = pricePerUnit
            self.date = date; self.accountId = accountId; self.note = note
        }

        public var total: Double { quantity * pricePerUnit }
    }

    public enum TradeError: LocalizedError, Equatable {
        case quantity, price, sellExceeds(Double), noRate(String), oversell(String)
        public var errorDescription: String? {
            switch self {
            case .quantity: "Miktar gir."
            case .price: "Birim fiyat gir."
            case .sellExceeds(let max): "Bu tarihte en çok \(Fmt.quantity(max)) satabilirsin."
            case .oversell(let m): m
            case .noRate(let c): "\(c) kuru henüz yüklenmedi — hesaba yazılacak tutar çevrilemiyor. Biraz sonra tekrar dene."
            }
        }
    }

    /// Defter satırı işareti (isInvestmentPrincipal ikona bakar — boş olmamalı)
    public static func icon(_ asset: String) -> String {
        switch Asset.kind(asset) {
        case .fund: "F"
        case .stock: "H"
        case .crypto: "₿"
        case .gold: "Au"
        case .currency: ["USD": "$", "EUR": "€", "GBP": "£"][asset] ?? "$"
        }
    }

    /// Web fmtQty: tam sayıda gruplu, küsuratta en çok 4 hane (tr-TR)
    public static func qtyText(_ q: Double) -> String { Fmt.quantity(q) }

    public static func buyDescription(_ asset: String, _ q: Double) -> String { "\(qtyText(q)) \(Asset.label(asset)) Alımı" }
    /// Satış anapara satırı. Maliyet bazı varsa satırın tutarı MALİYETTİR (fark ayrı
    /// Kâr/Zarar satırında); gerçek bedel açıklamada yazar (web sellDescription).
    public static func sellDescription(_ asset: String, _ q: Double, proceeds: Double? = nil) -> String {
        let base = "\(qtyText(q)) \(Asset.label(asset)) Satışı"
        guard let p = proceeds else { return base }
        return "\(base) (maliyet; satış bedeli \(Fmt.currencyStored(p)))"
    }

    /// Satış anındaki ortalama maliyet (web avgCostAt): o andan sonraki işlemler sayılmaz.
    public static func avgCostAt(_ txs: [InvestmentTransaction], asset: String, date: String, createdAt: String,
                                 excluding: String? = nil) -> Double {
        var qty = 0.0, cost = 0.0
        let sorted = txs.filter(\.isLive)
            .sorted { $0.date != $1.date ? $0.date < $1.date : $0.createdAt < $1.createdAt }
        for t in sorted {
            if t.asset != asset || t.id == excluding { continue }
            if t.date > date || (t.date == date && t.createdAt >= createdAt) { break }
            if t.type == "buy" {
                cost += t.quantity * t.pricePerUnit
                qty += t.quantity
            } else {
                let avg = qty > 0 ? cost / qty : 0
                qty = max(0, qty - t.quantity)
                cost = qty * avg
            }
        }
        return qty > 0 ? cost / qty : 0
    }

    /// Elde kalan miktar (satış sınırı); düzenlenen satış kendi miktarı kadar geri eklenir.
    public static func held(_ txs: [InvestmentTransaction], asset: String, excluding: String? = nil) -> Double {
        let h = Portfolio.holdings(txs.filter { $0.isLive && $0.id != excluding }, prices: PriceBook())
        return h.first { $0.asset == asset }?.quantity ?? 0
    }

    /* ── Satılabilir miktar — web sell-limit.ts ─────────────────────────────
       Adetler ondalık toplamayla birikir: 0,7 + 0,1 alım elde 0,7999999999999999
       bırakır; "Tümünü sat" 0,8 yazar ve düz `>` kaydı kapatırdı. Karşılaştırma
       adedin büyüklüğüne göre küçük bir payla yapılır.
       Sınır BUGÜNKÜ eldeki miktar değil, satış TARİHİNDEKİ miktardır; yeni satış
       sonraki satışları da eksiye düşürmemelidir (Ocak 10 gr + Mart 10 gr alımda
       1 Şubat'a 15 gr satış kabul edilmemeli). */

    /// Adet karşılaştırma payı: 1'e kadar mutlak, üstünde göreli.
    public static func qtyTolerance(_ limit: Double) -> Double {
        1e-9 * Swift.max(1, abs(limit))
    }

    /// `qty` satılabilir `limit`'i GERÇEKTEN aşıyor mu (ondalık gürültü sayılmaz).
    public static func exceedsQty(_ qty: Double, _ limit: Double) -> Bool {
        qty > limit + qtyTolerance(limit)
    }

    public struct SellLimit: Equatable, Sendable {
        /// Satış anında elde olan miktar
        public var held: Double
        /// Sonraki hiçbir satışı aşıma düşürmeden satılabilecek en çok miktar
        public var max: Double
    }

    /// (`date`, `createdAt`) anına eklenecek satışın sınırı (web sellLimitAt).
    /// Sıralama (tarih, createdAt); satış eldekinden fazlaysa 0'a kırpılır.
    /// Düzenlenen satış (`excluding`) hesaba katılmaz — yerine yenisi yazılır.
    public static func sellLimitAt(_ txs: [InvestmentTransaction], asset: String, date: String, createdAt: String,
                                   excluding: String? = nil) -> SellLimit {
        let sorted = txs.filter { $0.isLive && $0.asset == asset && $0.id != excluding }
            .sorted { $0.date != $1.date ? $0.date < $1.date : $0.createdAt < $1.createdAt }
        var q = 0.0
        var held: Double?
        var lowest = Double.infinity
        for t in sorted {
            if held == nil && (t.date > date || (t.date == date && t.createdAt >= createdAt)) {
                held = q
                lowest = q
            }
            if t.type == "buy" { q += t.quantity } else { q = Swift.max(0, q - t.quantity) }
            if held != nil && t.type != "buy" { lowest = Swift.min(lowest, q) }
        }
        let h = held ?? q
        if held == nil { lowest = q }
        return SellLimit(held: h, max: Swift.max(0, Swift.min(h, lowest)))
    }

    /* ── Satışın defter tutarları — web sell-ledger.ts planSellLedger ────────
       Bedel ve maliyet ÖNCE hesabın para biriminde kuruşa çevrilir; kâr/zarar
       ikisinin FARKIDIR. Eskiden iki satır ayrı ayrı yuvarlanıyor, anapara + kâr
       satırlarının toplamı satış bedelini 1 kuruş tutmayabiliyordu. */

    public struct SellLedgerPlan: Equatable, Sendable {
        public var hasCost: Bool
        /// Hesabın para biriminde, kuruşa yuvarlı
        public var sale: Double
        /// İşaretli (kâr +, zarar −); |pnl| < 0,01 → satır yok
        public var pnl: Double
        /// ≥ 0; 0 → satır yok
        public var tax: Double
        /// Aynı tutarların TL karşılıkları (amountTry damgası)
        public var saleTry: Double
        public var pnlTry: Double
        public var taxTry: Double
    }

    /// - Parameters:
    ///   - rate: hesabın 1 biriminin TL karşılığı (TL hesapta 1)
    ///   - taxRate: stopaj oranı (%), yoksa 0
    public static func planSellLedger(proceedsTry: Double, costTry: Double, taxRate: Double,
                                      rate: Double) -> SellLedgerPlan {
        func toAcc(_ minorTry: Int) -> Int {
            rate == 1 ? minorTry : Money.safeInt(Money.jsRound(Double(minorTry) / rate))
        }
        let proceedsMinorTry = Money.toMinor(proceedsTry)
        guard costTry > 0.001 else {
            return SellLedgerPlan(hasCost: false, sale: Money.toMajor(toAcc(proceedsMinorTry)), pnl: 0, tax: 0,
                                  saleTry: Money.toMajor(proceedsMinorTry), pnlTry: 0, taxTry: 0)
        }
        let costMinorTry = Money.toMinor(costTry)
        let gainMinorTry = proceedsMinorTry - costMinorTry
        let saleAcc = toAcc(costMinorTry)
        let pnlAcc = toAcc(proceedsMinorTry) - saleAcc
        let taxTry = FundTaxConfig.taxOnGain(Money.toMajor(gainMinorTry), rate: taxRate)
        return SellLedgerPlan(hasCost: true, sale: Money.toMajor(saleAcc), pnl: Money.toMajor(pnlAcc),
                              tax: Money.toMajor(toAcc(Money.toMinor(taxTry))),
                              saleTry: Money.toMajor(costMinorTry), pnlTry: Money.toMajor(gainMinorTry),
                              taxTry: taxTry)
    }

    /// Düzenleme/silmede kaldırılacak eski bağlı defter satırları (web cleanLinkedTxs +
    /// sellCleanupTxIds): önce kimlik bağları, yoksa açıklama + tarih eşleşmesi.
    public static func linkedLedgerIds(_ t: InvestmentTransaction, in txs: [Transaction]) -> [String] {
        let live = txs.filter(\.isLive)
        let label = Asset.label(t.asset)
        if t.type == "buy" {
            guard let acc = t.sourceAccountId else { return [] }
            if let id = t.linkedTransactionId { return [id] }
            return live.filter {
                $0.type == .expense && $0.accountId == acc && $0.date == t.date
                    && $0.description.contains(label) && $0.description.contains("Alım")
            }.map(\.id)
        }
        guard let acc = t.targetAccountId else { return [] }
        if let sale = t.linkedTransactionId {
            var ids = [sale]
            if let p = t.pnlLinkedTransactionId { ids.append(p) }
            else if let p = live.first(where: {
                $0.accountId == acc && $0.date == t.date
                    && ($0.description == "\(label) Satış Kârı" || $0.description == "\(label) Satış Zararı")
            }) { ids.append(p.id) }
            if let x = t.taxLinkedTransactionId { ids.append(x) }
            return ids
        }
        return live.filter {
            ($0.type == .income || $0.type == .expense) && $0.accountId == acc && $0.date == t.date
                && $0.description.contains(label) && $0.description.contains("Satış")
        }.map(\.id)
    }

    public struct Output: Sendable {
        public var investment: InvestmentTransaction
        public var ledger: [Transaction]
    }

    /// Yazılacak yatırım satırı ve bağlı defter satırları.
    /// `ids`: [yatırım, satış/alım, K/Z, stopaj] — tekrar denemede aynı satırlar.
    public static func make(_ input: Input, editing: InvestmentTransaction?, account: Account?,
                            investments: [InvestmentTransaction], fundTax: FundTaxConfig,
                            categories: [Category], fx: FX, workspaceId: String?, now: String,
                            ids: [String], today: String = DateUtil.today()) throws -> Output {
        guard input.quantity > 0 else { throw TradeError.quantity }
        guard input.pricePerUnit > 0 else { throw TradeError.price }
        let createdAt = editing?.createdAt.isEmpty == false ? editing!.createdAt : now
        let date = String(input.date.prefix(10))
        if input.type == "sell" {
            // Sınır satış TARİHİNDEKİ miktar (yeni kayıt "şimdi" oluşturulmuş sayılır)
            let limit = sellLimitAt(investments, asset: input.asset, date: date, createdAt: createdAt,
                                    excluding: editing?.id)
            if exceedsQty(input.quantity, limit.max) { throw TradeError.sellExceeds(limit.max) }
        }
        if let a = account, a.currency != .TRY, fx.rate(a.currency) == nil { throw TradeError.noRate(a.currency.rawValue) }

        let ws = editing?.workspaceId ?? workspaceId

        func money(_ amountTry: Double) -> (amount: Double, currency: CurrencyCode) {
            guard let a = account, a.currency != .TRY else { return (amountTry, .TRY) }
            return (fx.fromBaseTry(amountTry, a.currency), a.currency)
        }
        /// Hesap biriminde hazır tutarla satır; `amountTry` damgası verilir (TL hesapta tutarın kendisi).
        func ledgerRow(_ id: String, _ type: TransactionType, amount: Double, currency: CurrencyCode,
                       amountTry: Double?, _ desc: String, icon: String?, category: String? = nil) -> Transaction {
            var raw: JSONObject = [
                "id": .string(id), "type": .string(type.rawValue), "amount": .number(amount),
                "currency": .string(currency.rawValue), "date": .string(date),
                "accountId": .string(account!.id), "icon": JSONValue(icon), "categoryId": JSONValue(category),
                "description": .string(desc), "isInstallment": .bool(false),
                "createdAt": .string(createdAt), "updatedAt": .string(now), "deleted_at": .null,
                "workspaceId": JSONValue(account?.workspaceId ?? ws),
            ]
            if let snap = amountTry { raw["amountTry"] = .number(snap) }
            if date > today { raw["approvalStatus"] = .string(ApprovalStatus.pending.rawValue) }
            return Transaction(raw: raw)
        }
        func row(_ id: String, _ type: TransactionType, _ amountTry: Double, _ desc: String,
                 icon: String?, category: String? = nil) -> Transaction {
            let m = money(amountTry)
            return ledgerRow(id, type, amount: m.amount, currency: m.currency,
                             amountTry: fx.baseSnapshot(m.amount, m.currency), desc, icon: icon, category: category)
        }

        var ledger: [Transaction] = []
        var linked: String?, pnlId: String?, taxId: String?
        let total = input.total
        let ic = icon(input.asset)
        if account != nil {
            if input.type == "buy" {
                ledger.append(row(ids[1], .expense, total, buyDescription(input.asset, input.quantity), icon: ic))
                linked = ids[1]
            } else {
                let cost = input.quantity * avgCostAt(investments, asset: input.asset, date: date,
                                                      createdAt: createdAt, excluding: editing?.id)
                // Kuruş kuralı: bedel ve maliyet hesabın biriminde kuruşa, K/Z = fark
                let currency = account?.currency ?? .TRY
                let rate = currency == .TRY ? 1 : (fx.rate(currency) ?? 1)   // kur yukarıda denetlendi
                let plan = planSellLedger(proceedsTry: total, costTry: cost,
                                          taxRate: fundTax.rate(input.asset), rate: rate)
                func stamp(_ amount: Double, _ amountTry: Double) -> Double { currency == .TRY ? amount : amountTry }
                ledger.append(ledgerRow(ids[1], .income, amount: plan.sale, currency: currency,
                                        amountTry: stamp(plan.sale, plan.saleTry),
                                        sellDescription(input.asset, input.quantity,
                                                        proceeds: plan.hasCost ? Money.toMajor(Money.toMinor(total)) : nil),
                                        icon: ic))
                linked = ids[1]
                let label = Asset.label(input.asset)
                if plan.hasCost && Money.toMinor(abs(plan.pnl)) >= 1 {
                    let profit = plan.pnl > 0
                    ledger.append(ledgerRow(ids[2], profit ? .income : .expense, amount: abs(plan.pnl), currency: currency,
                                            amountTry: stamp(abs(plan.pnl), abs(plan.pnlTry)),
                                            profit ? "\(label) Satış Kârı" : "\(label) Satış Zararı", icon: ic))
                    pnlId = ids[2]
                }
                if Money.toMinor(plan.tax) >= 1 {
                    let vergi = categories.first {
                        $0.raw.flag("isSystem") == true && $0.scope == .expense && $0.name == "Vergi" && !$0.isArchived
                    }?.id
                    ledger.append(ledgerRow(ids[3], .expense, amount: plan.tax, currency: currency,
                                            amountTry: stamp(plan.tax, plan.taxTry),
                                            "\(label) Satış Stopajı", icon: ic, category: vergi))
                    taxId = ids[3]
                }
            }
        }

        var raw = editing?.raw ?? [
            "id": .string(ids[0]), "createdAt": .string(createdAt), "deleted_at": .null,
            "workspaceId": JSONValue(workspaceId),
        ]
        raw["type"] = .string(input.type)
        raw["asset"] = .string(input.asset)
        raw["quantity"] = .number(input.quantity)
        raw["pricePerUnit"] = .number(input.pricePerUnit)
        raw["date"] = .string(date)
        raw["sourceAccountId"] = input.type == "buy" ? JSONValue(account?.id) : .null
        raw["targetAccountId"] = input.type == "sell" ? JSONValue(account?.id) : .null
        let note = input.note?.trimmingCharacters(in: .whitespacesAndNewlines)
        raw["note"] = note?.isEmpty == false ? .string(note!) : .null
        raw["linkedTransactionId"] = JSONValue(linked)
        raw["pnlLinkedTransactionId"] = JSONValue(pnlId)
        raw["taxLinkedTransactionId"] = JSONValue(taxId)
        return Output(investment: InvestmentTransaction(raw: raw), ledger: ledger)
    }
}
