import Foundation

/* ── Hesaplar — web src/lib/utils/calculations.ts karşılığı ────────────────
   Bakiye, akış (gelir/gider) ve bütçe web ile BİREBİR aynı çıkmalı; kurallar
   ve yorumlar oradan taşındı. Değişiklik gerekirse önce web tarafı ve
   calculations.test.ts, sonra burası ve CalculationsTests.swift.
─────────────────────────────────────────────────────────────────────────── */

public enum Calc {
    // MARK: Onay kapısı / işlenmiş satır

    /// Satır onay kapısında mı? Taksit satırları beklemez (installGroupId ile tanınır).
    /// Tarihi oluşturulduğu günden ÖNCE olan 'pending' satır gerçek bir onay
    /// bekleyişi değildir: ileri tarihli kaydın sonradan geçmişe çekilmesinden
    /// kalmış damgadır (web stampFromEdit) — kapıdan çıkar.
    public static func awaitsApproval(_ t: Transaction) -> Bool {
        t.approvalStatus == .pending && !t.isInstallment && t.installGroupId == nil && !stampFromEdit(t)
    }

    static func stampFromEdit(_ t: Transaction) -> Bool {
        let created = String(t.createdAt.prefix(10))
        return created.count == 10 && !t.date.isEmpty && String(t.date.prefix(10)) < created
    }

    /// Tarihi gelmiş VE onay beklemeyen satır bakiyeye girer (tek doğruluk kaynağı).
    public static func isPosted(_ t: Transaction, asOf: String = DateUtil.today()) -> Bool {
        String(t.date.prefix(10)) <= asOf && !awaitsApproval(t)
    }

    public static func excludeFuture(_ txs: [Transaction], asOf: String = DateUtil.today()) -> [Transaction] {
        txs.filter { isPosted($0, asOf: asOf) }
    }

    // MARK: Bakiye

    /// İşlemlerin hesaba etkisi, HESABIN KENDİ para biriminde. Kur farklı
    /// transferde gelen bacak TRY değerinden hedef para birimine çevrilir.
    public static func transactionEffect(accountId: String, currency: CurrencyCode,
                                         _ txs: [Transaction], fx: FX) -> Double {
        var minor = 0
        for t in txs {
            if t.type == .transfer {
                if t.accountId == accountId { minor -= Money.toMinor(t.amount) }
                if t.toAccountId == accountId {
                    let incoming = t.currency == currency ? t.amount : fx.fromBaseTry(fx.baseAmount(t), currency)
                    minor += Money.toMinor(incoming)
                }
            } else if t.accountId == accountId {
                minor += t.type == .income ? Money.toMinor(t.amount) : -Money.toMinor(t.amount)
            }
        }
        return Money.toMajor(minor)
    }

    /// Güncel bakiye = initialBalance + işlenmiş işlemlerin etkisi.
    public static func balance(of a: Account, posted: [Transaction], fx: FX) -> Double {
        Money.add(a.initialBalance, transactionEffect(accountId: a.id, currency: a.currency, posted, fx: fx))
    }

    public static func touchesAccount(_ t: Transaction, _ accountId: String) -> Bool {
        t.accountId == accountId || t.toAccountId == accountId
    }

    /// Kredi kartı kullanılabilir limit: gelecek tarihli taksitler satın alma
    /// gününden itibaren limitten düşer.
    public static func availableCredit(_ a: Account, balance: Double, _ txs: [Transaction],
                                       asOf: String = DateUtil.today()) -> Double {
        guard a.type == .credit_card, let limit = a.creditLimit, limit != 0 else { return 0 }
        var blocked = 0
        for t in txs where (t.isInstallment || t.installGroupId != nil)
            && t.type == .expense && t.accountId == a.id && !isPosted(t, asOf: asOf) {
            blocked += Money.toMinor(t.amount)
        }
        return limit + balance - Money.toMajor(blocked)
    }

    // MARK: "Her şey dahil" net varlık — vadesi gelmemiş kart taksitleri

    /* Kullanıcı talebi (15 Ara 2026, web #269): net varlık NEREDE GÖRÜNÜRSE
       GÖRÜNSÜN kredi kartının vadesi gelmemiş taksitlerini de borç sayar.
       Hesap bakiyesi yalnız tarihi gelmiş taksit satırlarını içerdiği için ham
       net varlık kartın gerçek yükünü göstermiyordu (aynı veride web 38.000,
       iPhone 44.000 yazıyordu). Toplam Varlık DEĞİŞMEZ: taksit kartın borcunu
       büyütür, varlığını değil.
       Web karşılıkları: calcPendingInstallments / withPendingInstallments /
       calcPendingInstallmentsAsOf / buildPendingInstallmentSeries. */

    /// Kartın henüz bakiyeye işlenmemiş (vadesi gelmemiş) taksit toplamı,
    /// hesabın KENDİ para biriminde. Kullanılabilir limit de aynı kümeyi bloke
    /// eder (bkz. availableCredit).
    public static func pendingInstallments(_ account: Account, _ txs: [Transaction],
                                           asOf: String = DateUtil.today()) -> Double {
        var minor = 0
        for t in txs where (t.isInstallment || t.installGroupId != nil)
            && t.type == .expense && t.accountId == account.id && !isPosted(t, asOf: asOf) {
            minor += Money.toMinor(t.amount)
        }
        return Money.toMajor(minor)
    }

    /// Bakiye tablosunun "her şey dahil" hâli: kredi kartlarından vadesi
    /// gelmemiş taksitler düşülmüş. Sonra her zamanki `netWorth` çağrılır;
    /// böylece kur çevrimi, arşiv kuralı ve işaret konvansiyonu değişmez.
    public static func withPendingInstallments(_ accounts: [Account], balances: [String: Double],
                                               _ txs: [Transaction],
                                               asOf: String = DateUtil.today()) -> [String: Double] {
        let cards = accounts.filter { $0.type == .credit_card }
        guard !cards.isEmpty else { return balances }
        let ids = Set(cards.map(\.id))
        // Tek geçiş: 20 bin işlemde kart başına ayrı tarama pahalıydı
        var pending: [String: Int] = [:]
        for t in txs where (t.isInstallment || t.installGroupId != nil)
            && t.type == .expense && ids.contains(t.accountId) && !isPosted(t, asOf: asOf) {
            pending[t.accountId, default: 0] += Money.toMinor(t.amount)
        }
        guard !pending.isEmpty else { return balances }
        var out = balances
        for a in cards {
            guard let minor = pending[a.id], minor > 0 else { continue }
            out[a.id] = Money.sub(balances[a.id] ?? a.initialBalance, Money.toMajor(minor))
        }
        return out
    }

    /// Vadesi gelmemiş taksitlerin TRY toplamı — tek bir tarihe göre. Geçmiş bir
    /// tarihte, O GÜN henüz işlenmemiş olan taksitler sayılır: bugüne kadar
    /// bakiyeye kaymış olanlar da dahil (o gün gelecek taksitti). Önceki dönemle
    /// karşılaştırmalar bunu kullanır; yoksa taksit vadesi geldikçe trend sahte
    /// bir düşüş gösterirdi.
    public static func pendingInstallmentsAsOf(_ accounts: [Account], _ txs: [Transaction],
                                               asOf: String, fx: FX,
                                               today: String = DateUtil.today()) -> Double {
        var minor = 0
        for r in installmentRows(accounts, txs, fx: fx, today: today) where r.born <= asOf && r.date > asOf {
            minor += r.minor
        }
        return Money.toMajor(minor)
    }

    /// Gün gün vadesi gelmemiş taksit toplamı (TRY) — net varlık grafiklerinin
    /// geriye yürüyüşü için, `NetWorthHistory.debtBurdenSeries` ile aynı desen.
    /// Sabit bir tutar düşmek YANLIŞ olurdu: bugün bakiyede olan bir taksit
    /// geçmişte gelecek taksitti, yani o gün de borçtu. Taksitin vadesi geldiği
    /// gün bakiye ve bu seri aynı tutarda azalır, net varlık DEĞİŞMEZ.
    public static func pendingInstallmentSeries(_ accounts: [Account], _ txs: [Transaction],
                                                dates: [String], fx: FX,
                                                today: String = DateUtil.today()) -> [Double] {
        var out = [Int](repeating: 0, count: dates.count)
        guard !dates.isEmpty else { return [] }
        let rows = installmentRows(accounts, txs, fx: fx, today: today)
        guard !rows.isEmpty else { return out.map(Money.toMajor) }
        // İki sayaç, ikisi de tarihe göre AZALAN — geriye yürüyüşle aynı sıra.
        // `due`: o günden sonra vadesi gelen taksitler. `unborn`: o gün henüz
        // yapılmamış alışverişlerin taksitleri; bunlar `due`'dan geri çıkarılır.
        let byDue = rows.sorted { $0.date > $1.date }
        let byBorn = rows.sorted { $0.born > $1.born }
        var due = 0, unborn = 0, d = 0, b = 0
        for i in stride(from: dates.count - 1, through: 0, by: -1) {
            let day = dates[i]
            while d < byDue.count && byDue[d].date > day { due += byDue[d].minor; d += 1 }
            while b < byBorn.count && byBorn[b].born > day { unborn += byBorn[b].minor; b += 1 }
            out[i] = due - unborn
        }
        return out.map(Money.toMajor)
    }

    struct InstallmentRow {
        let date: String   // taksitin vade günü
        let born: String   // alışveriş günü
        let minor: Int     // TRY kuruş
    }

    /* Kredi kartlarının taksit satırları, her biri "alışveriş günü" (born)
       damgalı. Taksit yükü yalnız alışveriş yapıldıktan SONRA sayılır — borç
       serisindeki başlangıç tarihi kuralıyla aynı: eylülde yapılmamış bir
       alışverişin taksitleri eylül ayının net varlığını düşürmemeli. Grup günü,
       grubun en erken taksit tarihidir; ileri tarihli girilmiş bir alışveriş
       BUGÜN doğmuş sayılır, böylece serinin son noktası `pendingInstallments`
       toplamıyla (dolayısıyla başlıktaki rakamla) birebir aynı kalır. */
    static func installmentRows(_ accounts: [Account], _ txs: [Transaction], fx: FX,
                                today: String = DateUtil.today()) -> [InstallmentRow] {
        let cards = Set(accounts.filter { $0.type == .credit_card && !$0.isArchived }.map(\.id))
        guard !cards.isEmpty else { return [] }
        let rows = txs.filter { (($0.isInstallment || $0.installGroupId != nil))
            && $0.type == .expense && cards.contains($0.accountId) }
        var firstOfGroup: [String: String] = [:]
        for t in rows {
            let key = t.installGroupId ?? t.id
            let day = String(t.date.prefix(10))
            if let cur = firstOfGroup[key] { if day < cur { firstOfGroup[key] = day } }
            else { firstOfGroup[key] = day }
        }
        return rows.map { t in
            let first = firstOfGroup[t.installGroupId ?? t.id] ?? String(t.date.prefix(10))
            return InstallmentRow(date: String(t.date.prefix(10)),
                                  born: first < today ? first : today,
                                  minor: Money.toMinor(fx.baseAmount(t)))
        }
    }

    /// Net değer (TRY): arşivlenmemiş hesapların bakiyesi, kurla çevrilmiş.
    /// balances: hesap id → kendi para birimindeki bakiye.
    /// Kuru HİÇ bilinmeyen döviz hesabı ham sayıyla TOPLANMAZ (10.000 $ net
    /// varlığa 10.000 ₺ diye giriyordu); dışarıda kalır, ekran bunu
    /// `unvaluedCurrencies` ile belirtir (web calcNetWorth / accountTryRate).
    public static func netWorth(_ accounts: [Account], balances: [String: Double], fx: FX,
                                onlyPositive: Bool = false) -> Double {
        var minor = 0
        for a in accounts where !a.isArchived {
            guard let r = fx.rate(a.currency) else { continue }
            var b = balances[a.id] ?? a.initialBalance
            if a.currency != .TRY { b *= r }
            if onlyPositive && b <= 0 { continue }
            minor += Money.toMinor(b)
        }
        return Money.toMajor(minor)
    }

    /// Kuru bilinmediği için net varlığa katılamayan (arşivde olmayan, bakiyesi
    /// sıfır olmayan) hesapların para birimleri, alfabetik (web unvaluedCurrencies).
    public static func unvaluedCurrencies(_ accounts: [Account], balances: [String: Double], fx: FX) -> [CurrencyCode] {
        var out = Set<CurrencyCode>()
        for a in accounts where !a.isArchived && a.currency != .TRY {
            let b = balances[a.id] ?? a.initialBalance
            if abs(b) < 0.005 { continue }
            if fx.rate(a.currency) == nil { out.insert(a.currency) }
        }
        return out.sorted { $0.rawValue < $1.rawValue }
    }

    /// "AFA fiyatı ve USD kuru bekleniyor" — eksik yoksa nil (web valuationGapLabel).
    /// `assetLabels` çağıranda etiketlenmiş gelir (Asset.label).
    public static func valuationGapLabel(assetLabels: [String], currencies: [String]) -> String? {
        func joinTr(_ items: [String]) -> String {
            items.count <= 1 ? items.joined() : items.dropLast().joined(separator: ", ") + " ve " + items[items.count - 1]
        }
        var assets: [String] = []
        for l in assetLabels where !assets.contains(l) { assets.append(l) }
        var parts: [String] = []
        if !assets.isEmpty { parts.append(assets.count > 3 ? "\(assets.count) varlığın fiyatı" : "\(joinTr(assets)) fiyatı") }
        if !currencies.isEmpty { parts.append("\(joinTr(currencies)) kuru") }
        return parts.isEmpty ? nil : parts.joined(separator: " ve ") + " bekleniyor"
    }

    /// Net varlık yürüyüşünde tek hareketin kapsamdaki hesapların TOPLAM
    /// bakiyesine işaretli etkisi (TRY) — web scopeDelta / netWorthDelta. Kural
    /// hesap bakiyesinin kendisiyle aynı: gelir +, gider −; transferde kaynak −,
    /// hedef +; iki bacağı da kapsamda olan transfer 0.
    /// Hedefi OLMAYAN transfer — borç ödemesi (debtId'li, toAccountId'siz) —
    /// paranın kapsamdan ÇIKIŞIDIR: kaynak bakiyesi gerçekten düşer, karşılığı
    /// yükümlülüğün azalmasıdır. Eskiden transferler toptan atlanıyor, ödeme
    /// gününde sahte sıçrama oluşuyordu. Kapsamı oynatmıyorsa nil.
    public static func scopeDelta(_ type: TransactionType, amountTry: Double, accountId: String, toAccountId: String?,
                                  inScope: (String) -> Bool = { _ in true }) -> Double? {
        let fromIn = inScope(accountId)
        switch type {
        case .income: return fromIn ? amountTry : nil
        case .expense: return fromIn ? -amountTry : nil
        case .transfer:
            let toIn = toAccountId.map(inScope) ?? false
            if fromIn == toIn { return nil }
            return fromIn ? -amountTry : amountTry
        }
    }

    public static func scopeDelta(_ t: Transaction, amountTry: Double,
                                  inScope: (String) -> Bool = { _ in true }) -> Double? {
        scopeDelta(t.type, amountTry: amountTry, accountId: t.accountId, toAccountId: t.toAccountId, inScope: inScope)
    }

    // MARK: Akış

    static let reconcileKey = normalizeTagKey("#BakiyeEşitleme")

    static func normalizeTagKey(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .lowercased(with: Locale(identifier: "tr_TR"))
    }

    public static func isReconciliation(_ t: Transaction) -> Bool {
        if t.systemKind == "reconciliation" { return true }
        return t.tags?.contains { normalizeTagKey($0) == reconcileKey } ?? false
    }

    public static func isInvestmentPrincipal(_ t: Transaction) -> Bool {
        // Satış satırı sonunda açıklayıcı parantez taşıyabilir: "… Satışı (maliyet; satış bedeli ₺…)"
        t.icon != nil && (t.description.hasSuffix("Alımı")
                          || t.description.range(of: #"Satışı( \([^()]*\))?$"#, options: .regularExpression) != nil)
    }

    public static func isDebtPrincipal(_ t: Transaction) -> Bool {
        t.icon != nil && (t.description.hasSuffix("borç girişi") || t.description.hasSuffix("verilen borç"))
    }

    /// Çalışma alanları arası transferin bacağı (kaynakta gider, hedefte gelir;
    /// borç ödemeli transferde ayrıca ödeme satırı). İki alan da aynı kullanıcının:
    /// para yalnız yer değiştirir — bakiyeye girer, akışa girmez (web isWorkspaceTransferTx).
    public static func isWorkspaceTransfer(_ t: Transaction) -> Bool {
        t.workspaceTransferId != nil
    }

    /// Listedeki tür süzgeci için tür: çalışma alanları arası transferin bacağı
    /// defterde gelir/gider tiplidir ama kullanıcı için transferdir — "Transfer"
    /// süzgecinde görünür, "Gelir"/"Gider"de görünmez (web listTypeOf, 13 Ara 2026).
    public static func listType(_ t: Transaction) -> TransactionType {
        isWorkspaceTransfer(t) ? .transfer : t.type
    }

    /// Alacak tahsilatı satırının ikonu: `icon == nil` ile süzen dağılımlar da dışlasın.
    public static let debtCollectionIcon = "🤝"

    /// Alacak TAHSİLATI — verdiğim borcun geri ödemesi (gelir tipli, debtId'li
    /// satır). Para hesaba girer ama gelir değildir (web isDebtCollectionTx).
    public static func isDebtCollection(_ t: Transaction) -> Bool {
        t.type == .income && t.debtId != nil
    }

    /// Anapara hareketi: yatırım özsermayesi, borç anaparası, alacak tahsilatı ya
    /// da çalışma alanları arası transfer bacağı — akıştan dışlanır, bakiyeye girer.
    public static func isPrincipalMove(_ t: Transaction) -> Bool {
        isInvestmentPrincipal(t) || isDebtPrincipal(t) || isWorkspaceTransfer(t) || isDebtCollection(t)
    }

    /// Gelir/gider/net toplamlarına giren satır: işlenmiş, mutabakat değil, anapara değil.
    public static func isFlow(_ t: Transaction, asOf: String = DateUtil.today()) -> Bool {
        isPosted(t, asOf: asOf) && !isReconciliation(t) && !isPrincipalMove(t)
    }

    public struct Flow: Equatable, Sendable {
        public var income: Double
        public var expense: Double
        public var net: Double
    }

    public static func periodFlow(_ txs: [Transaction], from: String, to: String, fx: FX,
                                  asOf: String = DateUtil.today()) -> Flow {
        let inRange = txs.filter {
            let d = String($0.date.prefix(10))
            return d >= from && d <= to && isFlow($0, asOf: asOf)
        }
        let income = Money.sum(inRange.filter { $0.type == .income }) { fx.baseAmount($0) }
        let expense = Money.sum(inRange.filter { $0.type == .expense }) { fx.baseAmount($0) }
        return Flow(income: income, expense: expense, net: Money.sub(income, expense))
    }

    public static func monthlyFlow(_ txs: [Transaction], _ my: MonthYear, fx: FX,
                                   asOf: String = DateUtil.today()) -> Flow {
        let r = DateUtil.monthRange(my)
        return periodFlow(txs, from: r.from, to: r.to, fx: fx, asOf: asOf)
    }

    /// `my` dahil geriye doğru `count` ayın akışı (eskiden yeniye).
    public static func monthlySeries(_ txs: [Transaction], endingAt my: MonthYear, count: Int, fx: FX,
                                     asOf: String = DateUtil.today()) -> [(month: MonthYear, flow: Flow)] {
        var months: [MonthYear] = [my]
        while months.count < count { months.insert(months[0].previous, at: 0) }
        return months.map { ($0, monthlyFlow(txs, $0, fx: fx, asOf: asOf)) }
    }

    /// Ay başından bugüne gider ile geçen ayın AYNI dönemi (1…aynı gün; geçen ay
    /// daha kısaysa son günü). Karşılaştırma yalnız bugünün ayı için anlamlı.
    public static func monthToDateExpense(_ txs: [Transaction], fx: FX,
                                          today: String = DateUtil.today()) -> (current: Double, previous: Double) {
        guard let d = DateUtil.parseDay(today) else { return (0, 0) }
        let my = MonthYear.current(d)
        let dayOfMonth = DateUtil.calendar.component(.day, from: d)
        let cur = DateUtil.monthRange(my)
        let prevRange = DateUtil.monthRange(my.previous)
        let prevLastDay = Int(prevRange.to.suffix(2)) ?? 28
        let prevTo = String(prevRange.from.prefix(8)) + String(format: "%02d", min(dayOfMonth, prevLastDay))
        let current = periodFlow(txs, from: cur.from, to: today, fx: fx, asOf: today).expense
        let previous = periodFlow(txs, from: prevRange.from, to: prevTo, fx: fx, asOf: today).expense
        return (current, previous)
    }

    // MARK: Kategori payları

    /// Bölünmüş işlemi kategori başına sanal satırlara açar (yalnız TOPLAMA için).
    /// amountTry paylar oranında bölünür, kalan son paya.
    public static func categorySlices(_ t: Transaction) -> [(categoryId: String?, amount: Double, amountTry: Double?)] {
        guard let splits = t.categorySplits, splits.count >= 2 else {
            return [(t.categoryId, t.amount, t.amountTry)]
        }
        let totalMinor = Money.toMinor(t.amount)
        let tryMinor = t.amountTry.map(Money.toMinor)
        var acc = 0
        return splits.enumerated().map { i, s in
            var amountTry: Double?
            if let tm = tryMinor {
                if i == splits.count - 1 {
                    amountTry = Money.toMajor(tm - acc)
                } else {
                    let part = totalMinor == 0 ? 0
                        : Money.safeInt(Money.jsRound(Double(tm) * Double(Money.toMinor(s.amount)) / Double(totalMinor)))
                    acc += part
                    amountTry = Money.toMajor(part)
                }
            }
            return (s.categoryId, s.amount, amountTry)
        }
    }

    // MARK: Bütçe

    /// categoryId düz kimlik ya da JSON dizisi olabilir.
    public static func budgetCategoryIds(_ b: Budget) -> [String] {
        let raw = b.categoryId
        if raw.drop(while: \.isWhitespace).hasPrefix("["),
           let data = raw.data(using: .utf8),
           let arr = try? JSONSerialization.jsonObject(with: data) as? [String] {
            return arr
        }
        return raw.isEmpty ? [] : [raw]
    }

    /// Verilen kategorileri tüm alt kategorileriyle (transitif) genişletir.
    public static func expandCategoryIds(_ ids: [String], _ categories: [Category]) -> Set<String> {
        var byParent: [String: [String]] = [:]
        for c in categories { if let p = c.parentId { byParent[p, default: []].append(c.id) } }
        var result = Set<String>()
        var stack = ids
        while let id = stack.popLast() {
            if result.contains(id) { continue }
            result.insert(id)
            stack.append(contentsOf: byParent[id] ?? [])
        }
        return result
    }

    /// İç içe bütçelerden yalnız EN ÜSTTEKİLER (web topLevelBudgets). Üst kategori
    /// bütçesi alt kategorilerin harcamasını zaten kapsar (budgetSpent →
    /// expandCategoryIds); "Yemek" ve "Restoran" bütçelerini özet toplamında yan
    /// yana toplamak Restoran'daki 1.000 ₺'yi 2.000 ₺ harcanmış gösteriyordu. Bir
    /// bütçenin TÜM kategorileri başka bir bütçenin (alt kategorileriyle)
    /// kapsamındaysa o bütçe özete girmez; aynı kategoriye iki bütçe varsa listede
    /// önce gelen kalır. Kısmi örtüşme (çok kategorili bütçe) olduğu gibi bırakılır.
    public static func topLevelBudgets<T>(_ items: [T], categories: [Category], budget: (T) -> Budget) -> [T] {
        let scopes = items.map { item -> (own: [String], all: Set<String>) in
            let own = budgetCategoryIds(budget(item))
            return (own, expandCategoryIds(own, categories))
        }
        func within(_ i: Int, _ j: Int) -> Bool {
            !scopes[i].own.isEmpty && scopes[i].own.allSatisfy { scopes[j].all.contains($0) }
        }
        return items.indices.filter { i in
            !items.indices.contains { j in
                guard i != j, within(i, j) else { return false }
                // Karşılıklı kapsama (aynı kategori kümesi): listede önce gelen kalır
                return !within(j, i) || j < i
            }
        }.map { items[$0] }
    }

    public static func topLevelBudgets(_ budgets: [Budget], categories: [Category]) -> [Budget] {
        topLevelBudgets(budgets, categories: categories) { $0 }
    }

    /// Bütçe özeti (kalan/harcanan/limit toplamı) için durumlar: iç içe bütçe bir kez sayılır.
    public static func topLevelBudgetStates(_ states: [BudgetState], categories: [Category]) -> [BudgetState] {
        topLevelBudgets(states, categories: categories) { $0.budget }
    }

    public static func budgetSpent(_ b: Budget, _ txs: [Transaction], _ my: MonthYear?,
                                   categories: [Category], fx: FX,
                                   asOf: String = DateUtil.today()) -> Double {
        let range: (from: String, to: String)
        if let my { range = DateUtil.monthRange(my) }
        else if b.period == "monthly", let m = b.month, let y = b.year, m != 0, y != 0 {
            range = DateUtil.monthRange(MonthYear(month: m, year: y))
        } else {
            range = DateUtil.yearRange(b.year ?? MonthYear.current().year)
        }
        let ids = expandCategoryIds(budgetCategoryIds(b), categories)
        var minor = 0
        for t in txs where t.type == .expense && isFlow(t, asOf: asOf)
            && DateUtil.isInRange(t.date, range.from, range.to) {
            for s in categorySlices(t) {
                guard let c = s.categoryId, ids.contains(c) else { continue }
                minor += Money.toMinor(s.amountTry ?? fx.toBaseTry(s.amount, t.currency))
            }
        }
        return Money.toMajor(minor)
    }

    /// Devir: yalnız bir önceki ayda harcanmayan tutar (zincirleme yok, aşım devretmez).
    /// Defterde önceki ayın sonuna kadar hiç işlem yoksa devir 0.
    public static func budgetCarryover(_ b: Budget, _ txs: [Transaction], _ my: MonthYear?,
                                       categories: [Category], fx: FX,
                                       asOf: String = DateUtil.today()) -> Double {
        guard b.rollover, let my else { return 0 }
        let prev = my.previous
        let prevEnd = DateUtil.monthRange(prev).to
        guard txs.contains(where: { String($0.date.prefix(10)) <= prevEnd }) else { return 0 }
        let prevSpent = budgetSpent(b, txs, prev, categories: categories, fx: fx, asOf: asOf)
        return max(0, Money.sub(b.amount, prevSpent))
    }

    public struct BudgetState: Hashable, Sendable {
        public var budget: Budget
        public var spent: Double
        public var carryover: Double
        public var limit: Double
        public var remaining: Double
        public var percentUsed: Double
        public var status: BudgetStatus
    }

    public static func enrichBudget(_ b: Budget, _ txs: [Transaction], _ my: MonthYear?,
                                    categories: [Category], fx: FX,
                                    asOf: String = DateUtil.today()) -> BudgetState {
        let spent = budgetSpent(b, txs, my, categories: categories, fx: fx, asOf: asOf)
        let carry = budgetCarryover(b, txs, my, categories: categories, fx: fx, asOf: asOf)
        let limit = Money.toMajor(Money.toMinor(b.amount) + Money.toMinor(carry))
        let remaining = max(0, Money.sub(limit, spent))
        let pct = limit > 0 ? spent / limit * 100 : 0
        let status: BudgetStatus = pct >= 100 ? .exceeded : pct >= b.alertThreshold ? .warning : .ok
        return BudgetState(budget: b, spent: spent, carryover: carry, limit: limit,
                           remaining: remaining, percentUsed: pct, status: status)
    }

    /// Bütçenin görünen adı: canlı kategoriler, yoksa ad anlık görüntüsü "(arşiv)".
    public static func budgetLabel(_ b: Budget, _ categories: [Category]) -> (cats: [Category], label: String, archived: Bool) {
        let cats = budgetCategoryIds(b).compactMap { id in categories.first { $0.id == id } }
        if !cats.isEmpty { return (cats, cats.map(\.name).joined(separator: ", "), false) }
        if let n = b.categoryName { return ([], "\(n) (arşiv)", true) }
        return ([], "Bütçe (kategorisi silinmiş)", true)
    }

    // MARK: Kategori dağılımı

    /// Giderleri kategoriye göre TRY toplar (yatırım bağlı ve mutabakat hariç,
    /// kategori payları açılarak) — web sumExpenseByKey kuralı.
    public static func expenseByCategory(_ txs: [Transaction], fx: FX) -> [String: Double] {
        amountByCategory(txs, type: .expense, fx: fx)
    }

    /// Gelir ya da gideri kategoriye göre TRY toplar (yatırım bağlı ve mutabakat
    /// hariç, kategori payları açılarak). Kategorisiz = "".
    public static func amountByCategory(_ txs: [Transaction], type: TransactionType, fx: FX) -> [String: Double] {
        var minor: [String: Int] = [:]
        for t in txs where t.type == type && t.icon == nil && !isReconciliation(t) && !isDebtCollection(t) {
            for s in categorySlices(t) {
                minor[s.categoryId ?? "", default: 0] += Money.toMinor(s.amountTry ?? fx.toBaseTry(s.amount, t.currency))
            }
        }
        return minor.mapValues(Money.toMajor)
    }
}

extension Calc {
    /// Hesabın gün sonu bakiyeleri, `days` gün geriye (eskiden yeniye; son nokta
    /// bugün = güncel bakiye). Bugünkü bakiyeden geriye doğru her günün işlem
    /// etkisi düşülerek bulunur — yalnız işlenmiş (tarihi gelmiş, onaylı) satırlar.
    public static func balanceHistory(_ a: Account, current: Double, posted: [Transaction], fx: FX,
                                      days: Int, today: String = DateUtil.today()) -> [(date: String, balance: Double)] {
        guard days > 0, let t = DateUtil.parseDay(today) else { return [] }
        var byDay: [String: [Transaction]] = [:]
        for tx in posted where touchesAccount(tx, a.id) { byDay[String(tx.date.prefix(10)), default: []].append(tx) }
        var out: [(String, Double)] = []
        var balance = current
        for i in 0...days {
            let day = DateUtil.day(DateUtil.calendar.date(byAdding: .day, value: -i, to: t)!)
            out.append((day, balance))
            if let txs = byDay[day] {
                balance = Money.sub(balance, transactionEffect(accountId: a.id, currency: a.currency, txs, fx: fx))
            }
        }
        return out.reversed()
    }
}
