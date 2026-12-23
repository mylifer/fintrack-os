import Foundation
import Network
import Observation
import FinTrackCore
#if canImport(WidgetKit)
import WidgetKit
#endif

/// Uygulamanın tek durum kaynağı. Web'deki store'ların (accounts/transactions/
/// categories/budgets/workspace) iOS'taki karşılığı — ilk aşamanın ihtiyacı kadar.
@MainActor
@Observable
public final class AppModel {
    public enum Phase: Equatable { case starting, missingConfig, ready }

    public private(set) var phase: Phase = .starting
    public private(set) var auth: AuthState = .signedOut
    public private(set) var isRefreshing = false
    public private(set) var lastSync: Date?
    public var lastError: String?
    /// Çevrimdışıyken yazılıp henüz buluta gitmemiş değişiklik sayısı
    public private(set) var pendingWrites = 0

    public private(set) var workspaces: [Workspace] = []
    public private(set) var activeWorkspaceId: String?
    /// "Tüm alanlar"a geçmeden önce açık olan alan: birleşik görünümün
    /// "… alanına dön" düğmesi buraya döner (yoksa varsayılan alana).
    public private(set) var lastSingleWorkspaceId: String?
    private var defaultWorkspaceId: String?
    private var memberIds: [String] = []

    // Aktif çalışma alanına ait CANLI satırlar
    public private(set) var accounts: [Account] = []
    public private(set) var categories: [Category] = []
    public private(set) var budgets: [Budget] = []
    public private(set) var transactions: [Transaction] = []   // tarih ↓, createdAt ↓
    /// Alan verisi her yeniden süzüldüğünde artar: ekranlar süzdükleri listeyi bununla
    /// önbellekler (aynı dizi tamponu → SwiftUI karşılaştırması anında biter)
    public private(set) var dataVersion = 0
    /// Analitik toplamlar için: taksitli satın almalar satın alma ayına tek satır
    /// (web collapseInstallments). Aylık gelir/gider, kategori dağılımı ve bütçeler
    /// BUNU okur; bakiye/limit ham `transactions`'ı.
    public private(set) var reportTransactions: [Transaction] = []
    /// Etkin alanın kişileri (arşivliler dahil, ada göre)
    public private(set) var people: [Person] = []
    public private(set) var balances: [String: Double] = [:]  // hesap id → kendi para biriminde
    /// "Her şey dahil" bakiyeler: kredi kartlarından vadesi gelmemiş taksitler
    /// düşülmüş (kullanıcı talebi, 15 Ara 2026; web #269). Net varlığı okuyan
    /// her yer bunu kullanır; Toplam Varlık ham `balances`'ta kalır.
    /// `balances` ile birlikte bir kez hesaplanır (her okumada işlem taraması
    /// 20 bin satırda pahalıydı).
    public private(set) var wealthBalances: [String: Double] = [:]
    public private(set) var fx = FX()
    public private(set) var investments: [InvestmentTransaction] = []
    public private(set) var debts: [Debt] = []
    public private(set) var holdings: [Holding] = []
    public private(set) var prices = PriceBook()
    /// Net varlık grafiği için geçmiş fiyat serileri (web /api/prices/history)
    public private(set) var priceHistories: [String: [PricePoint]] = [:]
    public private(set) var recurring: [RecurringTransaction] = []
    /// Şablonların, defterdeki ödemeler düşülmüş hâli (web useSettledRecurring):
    /// nextDueDate ilk ÖDENMEMİŞ dönemdir. Bekleyen/yaklaşan sayan her yer bunu okur;
    /// şablonu düzenleyen yerler ham `recurring`i kullanır (türetilmiş tarih yazılmasın).
    public private(set) var settledRecurring: [RecurringTransaction] = []
    /// Elle ya da ekstreyle ödenmiş sayılan dönem sayısı (şablon kimliği → dönem)
    public private(set) var settledPeriods: [String: Int] = [:]
    public private(set) var goals: [SavingsGoal] = []
    public private(set) var paymentPlans: [PaymentPlan] = []
    public private(set) var paymentOccurrences: [PaymentOccurrence] = []
    /// Arka planda hesaplanan türetimler (nil: ilk hesap sürüyor → ekranlar anında hesaplar).
    /// Ay dönünce eskisi kullanılmaz.
    public var derived: Derived? {
        guard let d = derivedStore, d.day == DateUtil.today(), d.workspaceId == activeWorkspaceId else { return nil }
        return d
    }
    /// Türetim her tamamlandığında artar (hatırlatmalar güncel ekstreden kurulsun)
    public private(set) var derivedStamp = 0
    private var derivedStore: Derived?
    private var derivedGeneration = 0

    // Tüm alanlar (çalışma alanı değişince yeniden süzmek için)
    private var all = Snapshot()

    private var service: SupabaseService?
    private let cache = LocalCache()
    private var outbox: Outbox?
    private var isFlushing = false
    /// Son kuyruk gönderiminde sunucunun daha yeni sürümü tuttuğu (bizimkini
    /// reddettiği) satır sayısı — çekiş sonunda kullanıcıya bildirilir
    private var flushKeptNewer = 0
    private var refreshAgain = false
    /// Çekiş sürerken yazılan satırlar — eski görüntü bunları geri almasın
    private var writesDuringRefresh: [(table: String, row: JSONObject)] = []
    private var retryTask: Task<Void, Never>?
    private var debtOpChain: Task<Void, Error>?
    private var batchDepth = 0
    private var batchDirty = false
    /// İşlem kaydı: aynı eylemde yazılan satırların ortak kimliği (web batchId) —
    /// web'de tek satır görünür ve birlikte geri alınır
    private var actionId = AppModel.newId()
    /// Eylem bitince kuyruğa girecek kayıt satırları
    private var actionLogs: [JSONObject] = []
    private var isFlushingLogs = false
    private var saveTask: Task<Void, Never>?
    private var derivedTask: Task<Void, Never>?
    private var retryDelay: UInt64 = 15
    private let pathMonitor = NWPathMonitor()
    /// DEBUG örnek veri modu (simülatörde ekran doğrulama): buluta hiçbir şey yazılmaz.
    private var isDemo = false
    private static let activeKey = "fintrack.activeWorkspaceId"
    private static let pricesKey = "fintrack.prices"
    private static let fundTaxKey = "fintrack.fundTax"

    /// TEFAS fon stopajı ayarı (web Ayarlar → Yatırım; cihazda saklanır)
    public var fundTax: FundTaxConfig = {
        guard let d = UserDefaults.standard.data(forKey: AppModel.fundTaxKey),
              let c = try? JSONDecoder().decode(FundTaxConfig.self, from: d) else { return FundTaxConfig() }
        return c
    }() {
        didSet {
            if let d = try? JSONEncoder().encode(fundTax) { UserDefaults.standard.set(d, forKey: Self.fundTaxKey) }
        }
    }

    public init() {
        // Son fiyatlar: çevrimdışı açılışta portföy ve döviz hesapları sıfır görünmesin
        if let d = UserDefaults.standard.data(forKey: Self.pricesKey),
           let p = try? JSONDecoder().decode(PriceBook.self, from: d) {
            prices = p
            fx = FX(rates: p.fxRates)
        }
    }

    public var userId: String? {
        if case .signedIn(let id, _) = auth { return id }
        return nil
    }

    public var email: String? {
        if case .signedIn(_, let e) = auth { return e }
        return nil
    }

    // MARK: Başlangıç / oturum

    public func start(config: AppConfig?) async {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-demo") {
            isDemo = true
            auth = .signedIn(userId: "demo", email: "demo@fintrack.local")
            prices = DemoData.prices()
            fx = FX(rates: prices.fxRates)
            let allWs = ProcessInfo.processInfo.arguments.contains("-allws")
            apply(allWs ? DemoData.withSecondWorkspace(DemoData.snapshot()) : DemoData.snapshot())
            if allWs { setActiveWorkspace(AllWorkspaces.id) }
            phase = .ready
            return
        }
        #endif
        guard let config else { phase = .missingConfig; return }
        let service = SupabaseService(config: config)
        self.service = service
        auth = await service.currentAuthState()
        phase = .ready
        startPathMonitor()
        if let uid = userId {
            openOutbox(uid)
            if let snap = cache.load(userId: uid) { apply(snap) }   // çevrimdışı açılış
            await refresh()
        }
    }

    public func signIn(email: String, password: String) async {
        guard let service else { return }
        lastError = nil
        do {
            auth = try await service.signIn(email: email, password: password)
            if let uid = userId { openOutbox(uid); await refresh() }
        } catch {
            lastError = error.localizedDescription
        }
    }

    public func verifyMFA(code: String) async {
        guard let service, case .needsMFA(let factorId) = auth else { return }
        lastError = nil
        do {
            auth = try await service.verifyMFA(factorId: factorId, code: code)
            if let uid = userId { openOutbox(uid); await refresh() }
        } catch {
            lastError = error.localizedDescription
        }
    }

    /// `discardPending`: kullanıcı kendisi çıkıyorsa gönderilmemiş değişiklikler
    /// de silinir; oturum kendiliğinden düştüyse kuyruk yeniden girişi bekler.
    public func signOut(discardPending: Bool = true) async {
        saveTask?.cancel()   // gecikmeli önbellek yazımı çıkıştan sonra dosyayı geri yazmasın
        if !isDemo, let uid = userId { cache.clear(userId: uid) }
        derivedStore = nil
        if discardPending { outbox?.clear() }
        outbox = nil
        actionLogs = []
        pendingWrites = 0
        retryTask?.cancel()
        retryTask = nil
        await service?.signOut()
        auth = .signedOut
        all = Snapshot()
        workspaces = []
        activeWorkspaceId = nil
        rescope()
        WidgetSnapshot.clear()
        reloadWidgets()
    }

    // MARK: Çekiş

    /// Buluttan tam okuma. Bir tablo bile okunamazsa mevcut veri korunur.
    /// Çekiş sürerken gelen yenileme isteği kaybolmasın: bitince bir tur daha.
    public func refresh() async {
        guard !isDemo, service != nil, userId != nil else { return }
        if isRefreshing { refreshAgain = true; return }
        isRefreshing = true
        defer { isRefreshing = false }
        repeat {
            refreshAgain = false
            await refreshOnce()
        } while refreshAgain && userId != nil
    }

    private func refreshOnce() async {
        guard let service, let uid = userId else { return }
        writesDuringRefresh = []

        // Oturum önce doğrulanır: yenilenemeyen belirteçle istekler anon gider,
        // RLS boş liste döner — boş görüntüyü önbelleğe yazma, kuyruğu silme.
        switch await service.sessionStatus() {
        case .invalid:
            await signOut(discardPending: false)
            lastError = "Oturumun sona erdi. Yeniden giriş yap."
            return
        case .offline:
            lastError = "Bağlantı yok. Son eşitlenen veriler gösteriliyor."
            scheduleRetry()
            return
        case .valid:
            break
        }

        if outbox == nil { openOutbox(uid) }
        let rejected = await flushOutbox()

        // Üyelikler ÖNCE: çekiş filtresi paylaşılan alanları bunlardan bilir
        let m = await service.memberWorkspaceIds(userId: uid)
        if m.complete { memberIds = m.ids }
        let members = memberIds

        do {
            async let ws = service.fetchAll(Workspace.self, userId: uid, memberIds: members)
            async let ac = service.fetchAll(Account.self, userId: uid, memberIds: members)
            async let ca = service.fetchAll(Category.self, userId: uid, memberIds: members)
            async let bu = service.fetchAll(Budget.self, userId: uid, memberIds: members)
            async let tx = service.fetchAll(Transaction.self, userId: uid, memberIds: members)
            async let iv = service.fetchAll(InvestmentTransaction.self, userId: uid, memberIds: members)
            async let de = service.fetchAll(Debt.self, userId: uid, memberIds: members)
            // Planlama tabloları: okunamazsa (ağ / eksik migration) eldeki kalır,
            // çekirdek veriyi bekletmez
            async let re = try? service.fetchAll(RecurringTransaction.self, userId: uid, memberIds: members)
            async let go = try? service.fetchAll(SavingsGoal.self, userId: uid, memberIds: members)
            async let pp = try? service.fetchAll(PaymentPlan.self, userId: uid, memberIds: members)
            async let po = try? service.fetchAll(PaymentOccurrence.self, userId: uid, memberIds: members)
            async let pe = try? service.fetchAll(Person.self, userId: uid, memberIds: members)
            var snap = Snapshot(workspaces: try await ws, accounts: try await ac, categories: try await ca,
                                budgets: try await bu, transactions: try await tx,
                                investments: try await iv, debts: try await de)
            snap.recurring = await re ?? all.recurring
            snap.goals = await go ?? all.goals
            snap.paymentPlans = await pp ?? all.paymentPlans
            snap.paymentOccurrences = await po ?? all.paymentOccurrences
            snap.people = await pe ?? all.people
            guard userId == uid else { return }   // çekiş sürerken çıkış yapıldı
            // Görüntü alındıktan SONRA yapılan yazmalar ve hâlâ gönderilemeyenler üste
            for e in outbox?.entries ?? [] { snap.overlay(table: e.table, row: e.row) }
            for w in writesDuringRefresh { snap.overlay(table: w.table, row: w.row) }
            apply(snap)
            scheduleCacheSave()
            lastSync = Date()
            lastError = rejected > 0 ? "\(rejected) çevrimdışı değişiklik sunucu tarafından kabul edilmedi."
                : flushKeptNewer > 0 ? Self.keptNewerMessage(flushKeptNewer) : nil
            flushKeptNewer = 0
        } catch {
            if (error as NSError).code == NSURLErrorCancelled { return }
            if await service.sessionStatus() == .invalid {
                await signOut(discardPending: false)
                lastError = "Oturumun sona erdi. Yeniden giriş yap."
                return
            }
            lastError = "Veriler güncellenemedi. Bağlantını kontrol et."
            scheduleRetry()
        }

        await refreshPrices()
    }

    /// Kurlar + portföydeki varlıkların fiyatları. Başarısızsa eski fiyatlar kalır.
    public func refreshPrices() async {
        guard !isDemo else { return }
        let assets = Set(all.investments.filter(\.isLive).map(\.asset))
        guard let got = await PricesService.fetchDetailed(assets: assets, previous: prices.hasRates ? prices : nil,
                                                          shared: sharedPrices) else { return }
        var book = got.book
        // Fon/hisse fiyatı kaynakta yoksa: önce buluttaki son fiyat, o da yoksa son
        // işlem fiyatı (tahmini; saklanmaz). Taze fiyatlar buluta yazılır (web #245).
        let cloud = fundPriceCloud
        if let cloud, !got.fresh.isEmpty {
            let rows = FundPriceFallback.cloudRows(got.fresh)
            Task { await cloud.write(rows) }
        }
        let held = holdings.map(\.asset)
        let gaps = FundPriceFallback.gaps(Array(Set(held + Array(assets))), book: book)
        if !gaps.isEmpty {
            let fromCloud = await cloud?.read(gaps.map(\.key)) ?? [:]
            book = FundPriceFallback.fill(book, gaps: gaps, cloud: fromCloud, txs: all.investments)
        }
        prices = book
        fx = FX(rates: book.fxRates)
        if let d = try? JSONEncoder().encode(book.withoutEstimates) { UserDefaults.standard.set(d, forKey: Self.pricesKey) }
        recomputeBalances()

        let dates = NetWorthHistory.allTimeDates(first: NetWorthHistory.firstDay(transactions, investments))
        let histories = await PriceHistoryService.fetch(assets: assets, dates: dates)
        if !histories.isEmpty || assets.isEmpty { priceHistories = histories }
    }

    /// Buluttaki son fon/hisse fiyatları (0040); demo/oturumsuzda nil.
    private var fundPriceCloud: FundPriceCloud? {
        guard !isDemo, userId != nil else { return nil }
        return service?.fundPriceCloud
    }

    /// Yatırımlar ekranındaki not: kaynak ve buluttan fiyatı gelmeyen, son işlem
    /// fiyatıyla değerlenen varlıklar (web tradeFallbackNote).
    public var tradePriceNote: String? {
        FundPriceFallback.note(prices, heldAssets: holdings.map(\.asset))
    }

    /// Ortak fiyat kaydı (0036): oturum açıkken web ile aynı dakikada aynı fiyat.
    private var sharedPrices: SharedPriceStore? {
        guard !isDemo, userId != nil else { return nil }
        return service?.sharedPrices
    }

    @ObservationIgnored private var priceTicker: Task<Void, Never>?

    /// Uygulama öndeyken her dakikanın başında (+3 sn) kurlar ve altın yenilenir —
    /// web'in dakikalık yenilemesiyle aynı anda, aynı ortak kayıttan.
    public func startPriceTicker() {
        priceTicker?.cancel()
        priceTicker = Task { [weak self] in
            while !Task.isCancelled {
                let wait = 63 - Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 60)
                try? await Task.sleep(for: .seconds(wait))
                guard !Task.isCancelled, let self else { return }
                await self.tickPrices()
            }
        }
    }

    public func stopPriceTicker() {
        priceTicker?.cancel()
        priceTicker = nil
    }

    private func tickPrices() async {
        guard !isDemo, prices.hasRates,
              let book = await PricesService.fetchBase(previous: prices, shared: sharedPrices),
              book != prices else { return }
        prices = book
        fx = FX(rates: book.fxRates)
        if let d = try? JSONEncoder().encode(book.withoutEstimates) { UserDefaults.standard.set(d, forKey: Self.pricesKey) }
        recomputeBalances()
    }

    /// "Tüm alanlar" birleşik, salt okunur görünümü seçili mi (web ALL_WORKSPACES)
    public var isAllWorkspaces: Bool { activeWorkspaceId == AllWorkspaces.id }

    /// Birleşik görünümden dönülecek alan: önceki alan, yoksa varsayılan
    public var returnWorkspace: Workspace? {
        workspaces.first { $0.id == lastSingleWorkspaceId }
            ?? workspaces.first { $0.id == defaultWorkspaceId } ?? workspaces.first
    }

    public func setActiveWorkspace(_ id: String) {
        if id == AllWorkspaces.id, let cur = activeWorkspaceId, cur != AllWorkspaces.id { lastSingleWorkspaceId = cur }
        activeWorkspaceId = id
        derivedStore = nil   // eski alanın özeti bir an bile görünmesin
        UserDefaults.standard.set(id, forKey: Self.activeKey)
        rescope()
    }

    private func apply(_ snap: Snapshot) {
        all = snap
        let live = snap.workspaces.filter(\.isLive).sorted {
            $0.isDefault != $1.isDefault ? $0.isDefault : $0.createdAt < $1.createdAt
        }
        workspaces = live
        defaultWorkspaceId = (live.first { $0.isDefault } ?? live.first)?.id
        let persisted = UserDefaults.standard.string(forKey: Self.activeKey)
        // "Tüm alanlar" yalnız birden çok alan varken geçerli (tek alan kalınca ona dönülür)
        let validAll = persisted == AllWorkspaces.id && live.count > 1
        activeWorkspaceId = validAll || live.contains { $0.id == persisted } ? persisted : defaultWorkspaceId
        rescope()
    }

    /// workspaceId taşımayan (eski) satırlar varsayılan alana aittir (web rowInWorkspace).
    private func inActive<T: SyncRecord>(_ r: T) -> Bool {
        r.isLive && (isAllWorkspaces || (r.workspaceId ?? defaultWorkspaceId) == activeWorkspaceId)
    }

    private func rescope() {
        accounts = all.accounts.filter(inActive).sorted { $0.createdAt < $1.createdAt }
        let liveCategories = all.categories.filter(inActive)
        var txs = all.transactions.filter(inActive)
        var recs = all.recurring.filter(inActive)
        if isAllWorkspaces {
            // Birleşik görünüm (bkz. FinTrackCore/AllWorkspaces): alanlar arası transfer
            // tek satır, aynı adlı kategoriler tek kategori. Bütçeler alan başınadır:
            // birleşen kategoride iki alanın bütçesi aynı harcamayı iki kez sayardı.
            let merged = AllWorkspaces.mergeCategories(liveCategories, order: workspaces.map(\.id),
                                                       defaultWorkspaceId: defaultWorkspaceId)
            categories = merged.categories.sorted { $0.sortOrder < $1.sortOrder }
            txs = AllWorkspaces.remapCategories(AllWorkspaces.mergeTransfers(txs), alias: merged.alias)
            recs = AllWorkspaces.remapCategories(recs, alias: merged.alias)
            budgets = []
        } else {
            categories = liveCategories.sorted { $0.sortOrder < $1.sortOrder }
            budgets = all.budgets.filter(inActive)
        }
        transactions = txs.sorted(by: Self.txOrder)
        investments = all.investments.filter(inActive)
        debts = all.debts.filter(inActive)
        recurring = recs
            .sorted { $0.name.compare($1.name, locale: Locale(identifier: "tr_TR")) == .orderedAscending }
        goals = all.goals.filter(inActive)
        paymentPlans = all.paymentPlans.filter(inActive)
        paymentOccurrences = all.paymentOccurrences.filter(inActive)
        people = all.people.filter(inActive)
            .sorted { $0.name.compare($1.name, locale: Locale(identifier: "tr_TR")) == .orderedAscending }
        recomputeBalances()
        dataVersion &+= 1
    }

    private static func txOrder(_ a: Transaction, _ b: Transaction) -> Bool {
        let da = a.date.prefix(10), db = b.date.prefix(10)
        return da != db ? da > db : a.createdAt > b.createdAt
    }

    private func recomputeBalances() {
        let settled = RecurringSettle.settle(recurring, transactions: transactions, asOf: DateUtil.today())
        settledRecurring = settled.recurring
        settledPeriods = settled.periods
        reportTransactions = Installments.collapse(transactions, fx: fx)
        let posted = Calc.excludeFuture(transactions)
        var out: [String: Double] = [:]
        for a in accounts { out[a.id] = Calc.balance(of: a, posted: posted, fx: fx) }
        balances = out
        wealthBalances = Calc.withPendingInstallments(accounts, balances: out, transactions)
        holdings = Portfolio.holdings(investments, prices: prices)
            .sorted { $0.currentValue > $1.currentValue }
        scheduleDerived()
    }

    /// Gün döndüyse (uygulama çevrimdışı açıldığında çekiş türetimi tetiklemez)
    public func refreshDerivedIfStale() {
        // Bakiyeler de dünün "tarihi gelmiş" kesimine göre: hepsi yeniden
        if let d = derivedStore, d.day != DateUtil.today() { recomputeBalances() }
    }

    /// Pahalı türetimleri arka planda yeniden hesapla; en son isteğin sonucu kalır.
    private func scheduleDerived() {
        derivedGeneration += 1
        let gen = derivedGeneration
        let input = Derived.Input(transactions: transactions, reportTransactions: reportTransactions,
                                  accounts: accounts, categories: categories, budgets: budgets,
                                  plans: paymentPlans, occurrences: paymentOccurrences, fx: fx,
                                  workspaceId: activeWorkspaceId, debts: debts, balances: balances)
        derivedTask?.cancel()
        derivedTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }   // daha yeni bir istek geldi
            let d = Derived.compute(input)
            await MainActor.run {
                guard let self, self.derivedGeneration == gen else { return }
                self.derivedStore = d
                self.derivedStamp += 1
                self.writeWidgetSnapshot()
            }
        }
    }

    // MARK: Widget

    /// Ana ekran widget'ının okuduğu özet (App Group). Widget ağa çıkmaz.
    private func writeWidgetSnapshot() {
        guard userId != nil, !isDemo else { return }   // örnek veri gerçek widget'ın üzerine yazmasın
        let my = MonthYear.current()
        let flow = derived?.monthFlow ?? Calc.monthlyFlow(reportTransactions, my, fx: fx)
        let states = budgetStates(my)
        let summary = Calc.topLevelBudgetStates(states, categories: categories)   // iç içe bütçe bir kez
        let lines = states.prefix(6).map { s -> WidgetSnapshot.BudgetLine in
            let info = Calc.budgetLabel(s.budget, categories)
            return .init(name: info.label, colorHex: info.cats.first?.color ?? "#6B7280", spent: s.spent,
                         limit: s.limit, percent: s.percentUsed, status: s.status.rawValue)
        }
        let snap = WidgetSnapshot(
            month: String(format: "%04d-%02d", my.year, my.month), monthTitle: DateUtil.monthTitle(my),
            expense: flow.expense, income: flow.income, net: flow.net, netWorth: netWorth,
            budgetSpent: Money.sum(summary) { $0.spent }, budgetLimit: Money.sum(summary) { $0.limit },
            budgets: Array(lines), amountsHidden: Fmt.amountsHidden, updatedAt: Date(),
            pendingCount: dueApprovals.count + dueRecurring.count,
            upcoming: upcoming(days: 14).prefix(8).map {
                .init(title: $0.title, date: $0.date, amount: $0.amount, currency: $0.currency.rawValue,
                      isIncome: $0.type == .income, kind: Self.widgetKind($0.kind))
            })
        let changed = snap.withoutDate != WidgetSnapshot.load()?.withoutDate
        snap.save()
        if changed { reloadWidgets() }
    }

    nonisolated static func widgetKind(_ k: Upcoming.Kind) -> String {
        switch k {
        case .cardDue: "cardDue"
        case .recurring: "recurring"
        case .planned: "planned"
        }
    }

    /// "Tutarları gizle" değişince widget da gizlesin.
    public func amountsHiddenChanged() { writeWidgetSnapshot() }

    private func reloadWidgets() {
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }

    // MARK: Türetilmiş

    /// Arşivlenmiş kişi de çözülür (bağlı işlemde adı görünsün)
    public func person(_ id: String?) -> Person? {
        guard let id, !id.isEmpty else { return nil }
        return people.first { $0.id == id } ?? all.people.first { $0.id == id }
    }

    /// Formda seçilebilecekler: arşivde olmayan, verilen roldeki kişiler
    public func pickerPeople(_ role: Person.Role) -> [Person] {
        people.filter { $0.role == role && !$0.isArchived }
    }

    public func account(_ id: String?) -> Account? {
        guard let id else { return nil }
        return accounts.first { $0.id == id } ?? all.accounts.first { $0.id == id }
    }

    public func category(_ id: String?) -> Category? {
        guard let id else { return nil }
        return categories.first { $0.id == id } ?? all.categories.first { $0.id == id }
    }

    public var activeAccounts: [Account] { accounts.filter { !$0.isArchived } }

    /// Hesapların toplamı (TRY; döviz hesapları kurla), taksitler dahil
    public var accountsTotal: Double { Calc.netWorth(accounts, balances: wealthBalances, fx: fx) }
    /// Yatırımların güncel değeri (TRY). Fiyatı HİÇ bilinmeyen varlık 0 ₺ sayılmaz,
    /// toplamdan çıkar; ekran `valuationGapNote` ile belirtir (web valuePortfolio).
    public var investValue: Double { Money.sum(holdings.filter(\.hasPrice)) { $0.currentValue } }
    /// Portföyde olup fiyatı bilinmeyen varlıklar (toplama katılmaz)
    public var unpricedAssets: [String] { holdings.filter { !$0.hasPrice }.map(\.asset) }
    /// Kuru bilinmediği için net varlığa katılmayan döviz hesaplarının para birimleri
    public var unvaluedCurrencies: [CurrencyCode] { Calc.unvaluedCurrencies(accounts, balances: balances, fx: fx) }
    /// "AFA fiyatı ve USD kuru bekleniyor" — net/toplam varlık yanında not; eksik yoksa nil
    public var valuationGapNote: String? {
        Calc.valuationGapLabel(assetLabels: unpricedAssets.map { Asset.label($0) },
                               currencies: unvaluedCurrencies.map(\.rawValue))
    }
    /// Kalan borç (yalnız "borçluyum", kapanmamış)
    public var debtBurden: Double { Calc.debtBurden(debts) }
    /// Net değer — web panosu ile aynı: hesaplar + yatırımlar − kalan borç
    public var netWorth: Double { Money.sub(Money.add(accountsTotal, investValue), debtBurden) }
    /// Toplam varlık — pozitif bakiyeler + yatırımlar (brüt). Taksit kartın
    /// borcunu büyütür, varlığını değil: burada HAM bakiye kullanılır.
    public var totalAssets: Double {
        Money.add(Calc.netWorth(accounts, balances: balances, fx: fx, onlyPositive: true), investValue)
    }

    /// Kuru bilinmeyen (bakiyesi olan) döviz hesabı var mı — bunlar toplama katılmaz
    public var hasForeignAccountsWithoutRates: Bool { !unvaluedCurrencies.isEmpty }

    /// Kullanılan etiketler (işlem sayısı ↓). Yalnız arka plan türetiminden —
    /// 20 bin işlemde her çizimde yeniden toplamamak için; hazır değilse boş.
    public var knownTags: [Tags.Aggregate] { derived?.tags ?? [] }

    /// Bütçe kümesinin özeti (ekran önbellekleri için anahtar)
    public var budgetsSignature: Int { Derived.signature(budgets) }

    public func budgetStates(_ my: MonthYear = .current()) -> [Calc.BudgetState] {
        if let d = derived, d.month == my, d.budgetsSignature == Derived.signature(budgets) { return d.budgetStates }
        return Self.budgetStates(budgets, reportTransactions, my, categories: categories, fx: fx)
    }

    /// Özet toplamları (kalan/harcanan/limit) için: iç içe bütçeler bir kez sayılır —
    /// üst kategori bütçesi alttakini kapsar (web topLevelBudgets).
    public func budgetSummaryStates(_ my: MonthYear = .current()) -> [Calc.BudgetState] {
        Calc.topLevelBudgetStates(budgetStates(my), categories: categories)
    }

    /// Web bütçe sayfası yalnız aylık bütçeleri gösterir (eski yıllıklar hariç)
    nonisolated static func budgetStates(_ budgets: [Budget], _ report: [Transaction], _ my: MonthYear,
                                         categories: [FinTrackCore.Category], fx: FX) -> [Calc.BudgetState] {
        budgets.filter { $0.period == "monthly" }
            .map { Calc.enrichBudget($0, report, my, categories: categories, fx: fx) }
            .sorted { $0.percentUsed > $1.percentUsed }
    }

    public func pickerCategories(for type: TransactionType) -> [Category] {
        let scope: CategoryScope = type == .income ? .income : .expense
        return categories.filter { $0.scope == scope && !$0.isArchived }
    }

    // MARK: Yazma

    nonisolated(unsafe) private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    /// JS toISOString ile aynı biçim ("2026-09-26T10:00:00.000Z") — keep_newer_row
    /// damgaları metin olarak kıyaslar, biçim birebir olmalı.
    static func nowISO() -> String { iso.string(from: Date()) }

    /// `now`, ama satırın mevcut damgasından eski değil (+1 ms). Sunucudaki
    /// keep_newer_row eski damgalı yazmayı sessizce yok sayar: saati ileri bir
    /// cihazın düzenlediği satırda iOS düzenlemesi kaybolmasın.
    nonisolated static func stamp(after current: String?, now: String) -> String {
        guard let current, current >= now, let d = iso.date(from: current) else { return now }
        return iso.string(from: d.addingTimeInterval(0.001))
    }

    /// Yeni işlem ya da var olan işlemin düzenlemesi.
    /// `newId`: formun bir kez ürettiği kimlik — belirsiz hatadan sonra tekrar
    /// denemede aynı satır güncellenir, ikinci işlem oluşmaz.
    /// Web TransactionFormModal kuralları: borç ödemesi / alacak tahsilatı borcun
    /// ödenen tutarını değiştirir; Faiz kategorili gelirde stopaj ayrı gider olur;
    /// başka çalışma alanına transfer iki (borç ödemeli: üç) satır yazar.
    public func save(_ draft: TransactionDraft, editing: Transaction?, newId: String? = nil) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        if let e = draft.validationError() { throw ServiceError.message(e) }
        guard let account = account(draft.accountId) else { throw ServiceError.message("Hesap bulunamadı.") }
        if let editing, editing.isLinked, !editing.isPlainDebtLink {
            throw ServiceError.message("Bu işlem başka kayıtlara bağlı; web'den düzenle.")
        }
        let id = newId ?? UUID().uuidString.lowercased()
        if draft.isCrossWorkspace {
            guard editing == nil else { throw ServiceError.message("Alanlar arası transfer düzenlenemez; silip yeniden ekle.") }
            try await saveWorkspaceTransfer(draft, source: account, seed: id)
            return
        }

        // Faiz stopajı: yeni girişte Faiz kategorisi seçiliyse; düzenlemede yalnız
        // satırın zaten bir stopaj kaydı varsa (eski faiz satırlarına gider eklenmesin)
        let linkedTax = editing.flatMap { e in all.transactions.first { $0.id == InterestTax.taxId(for: e.id) && $0.isLive } }
        let interest = interestApplies(draft, editing: editing) ? draft.interestSplit(account: account) : nil
        if interest != nil {
            let r = draft.interestRate(account: account)
            guard r >= 0 && r < 100 else { throw ServiceError.message("Stopaj oranı 0 ile 99 arasında olmalı.") }
        }
        let now = Self.nowISO()
        let record = editing.map { draft.applying(to: $0, account: account, fx: fx, amount: interest?.gross) }
            ?? draft.makeNew(id: id, account: account, workspaceId: activeWorkspaceId, fx: fx, now: now,
                             amount: interest?.gross)

        let touchesDebt = record.isPlainDebtLink || editing?.isPlainDebtLink == true
        if touchesDebt {
            if record.isPlainDebtLink, fx.baseSnapshot(record.amount, record.currency) == nil {
                throw DebtPayments.PaymentError.noRate
            }
            try await serializedDebtOp {
                if record.isPlainDebtCollection, let debtId = record.debtId,
                   let debt = self.all.debts.first(where: { $0.id == debtId && $0.isLive }) {
                    // Kalan alacak (düzenlenen tahsilatın eski payı geri eklenir — web)
                    let own = editing.flatMap { $0.isPlainDebtCollection && $0.debtId == debtId ? self.fx.baseAmount($0) : nil } ?? 0
                    let remaining = Money.add(debt.remaining, own)
                    if self.fx.baseAmount(record) > remaining + 0.005 { throw DebtPayments.PaymentError.overflow(remaining) }
                }
                // İşlem ve borç düzeltmeleri TEK birim (veri denetimi #5): yarıda
                // kalırsa borç ödemesiz işlem / işlemsiz borç artışı kalmaz
                let debtFixes = DebtPayments.reconcileEdit(old: editing, new: record, debts: self.all.debts, fx: self.fx)
                try await self.writeUnit([self.unitRow(record, in: \.transactions)]
                                         + debtFixes.map { self.unitRow($0, in: \.debts) })
            }
        } else {
            try await write(record, in: \.transactions)
        }

        // Bağlı stopaj satırı: yeni ya da güncellenen faizle birlikte; faiz artık
        // faiz değilse ya da stopaj 0'a indiyse silinir (web)
        let saved = all.transactions.first { $0.id == record.id } ?? record
        if let interest, interest.tax > 0 {
            if var tax = linkedTax {
                let before = tax
                tax.amount = interest.tax
                tax.currency = saved.currency
                tax.accountId = saved.accountId
                tax.date = String(saved.date.prefix(10))
                tax.description = InterestTax.taxDescription(saved.description)
                if Money.toMinor(before.amount) != Money.toMinor(tax.amount) || before.currency != tax.currency {
                    tax.amountTry = fx.baseSnapshot(tax.amount, tax.currency)
                }
                await writeFollowUp(tax, in: \.transactions)
            } else {
                let itc = await ensureRecipient("İTC")
                await writeFollowUp(InterestTax.makeTaxRow(interest: saved, tax: interest.tax, categories: categories,
                                                           recipientId: itc, fx: fx, now: now), in: \.transactions)
            }
        } else if let linkedTax {
            await writeFollowUp(linkedTax.tombstoned(at: now), in: \.transactions)
        }
    }

    /// Formda stopaj şeridi görünür mü (web isInterest): gelir, alacak değil,
    /// Faiz kategorisi; düzenlemede yalnız bağlı stopaj satırı varsa.
    public func interestApplies(_ draft: TransactionDraft, editing: Transaction?) -> Bool {
        guard draft.type == .income, !draft.isCollection, draft.splits == nil,
              InterestTax.isInterestCategory(draft.categoryId, categories) else { return false }
        guard let editing else { return true }
        return linkedInterestTax(editing) != nil
    }

    /// Faiz satırının stopaj gideri (varsa)
    public func linkedInterestTax(_ t: Transaction) -> Transaction? {
        let id = InterestTax.taxId(for: t.id)
        return all.transactions.first { $0.id == id && $0.isLive }
    }

    /// Adı verilen alıcı (yoksa oluşturulur; web taxRecipientId). Yazılamazsa nil.
    private func ensureRecipient(_ name: String) async -> String? {
        let key = BankRules.foldText(name)
        if let p = people.first(where: { $0.role == .recipient && BankRules.foldText($0.name) == key }) { return p.id }
        let now = Self.nowISO()
        let p = Person(raw: ["id": .string(UUID().uuidString.lowercased()), "name": .string(name), "role": "recipient",
                             "createdAt": .string(now), "updatedAt": .string(now), "deleted_at": .null,
                             "workspaceId": JSONValue(activeWorkspaceId)])
        do { try await write(p, in: \.people); return p.id } catch { return nil }
    }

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
    private func saveWorkspaceTransfer(_ d: TransactionDraft, source: Account, seed: String) async throws {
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

    // MARK: Fiş eki (web ReceiptField)

    /// Görseli (önceden küçültülmüş JPEG) ya da PDF'i yükle, işleme bağla; eskisi silinir.
    public func attachReceipt(_ t: Transaction, data: Data, name: String, contentType: String) async throws {
        guard let service, let uid = userId, !isDemo else { throw ServiceError.message("Örnek veri modunda fiş eklenemez.") }
        if isAllWorkspaces { throw ServiceError.message(AllWorkspaces.readOnlyMessage) }   // dosya boşuna yüklenmesin
        guard data.count <= 5 * 1024 * 1024 else { throw ServiceError.message("Dosya çok büyük (en çok 5 MB).") }
        let ext = contentType == "application/pdf" ? "pdf" : contentType == "image/png" ? "png" : "jpg"
        let path = "\(uid)/\(t.id)-\(UUID().uuidString.lowercased().prefix(8)).\(ext)"
        try await service.uploadReceipt(path: path, data: data, contentType: contentType)
        let current = all.transactions.first { $0.id == t.id } ?? t
        let old = current.receipt
        var raw = current.raw
        raw["receipt"] = .object(["path": .string(path), "name": .string(String(name.prefix(120))),
                                  "type": .string(contentType), "size": .number(Double(data.count))])
        try await write(Transaction(raw: raw), in: \.transactions)
        if let old { try? await service.removeReceipt(path: old.path) }
    }

    public func receiptURL(_ t: Transaction) async throws -> URL? {
        guard let service, let r = t.receipt else { return nil }
        return try await service.receiptURL(path: r.path)
    }

    public func removeReceipt(_ t: Transaction) async throws {
        guard let service else { return }
        let current = all.transactions.first { $0.id == t.id } ?? t
        guard let r = current.receipt else { return }
        var raw = current.raw
        raw["receipt"] = .null
        try await write(Transaction(raw: raw), in: \.transactions)
        try? await service.removeReceipt(path: r.path)
    }

    /// Uygulamanın kalan limiti (limiti girilmiş kredi kartında mutabakat bunun
    /// üzerinden sorulur — banka uygulaması ve SMS'i borcu değil kalan limiti
    /// gösteriyor, web #256).
    /// Kartın vadesi gelmemiş taksit toplamı (kart değilse 0). `wealthBalances`
    /// ile birlikte hesaplandığı için her çizimde işlem taraması yapmaz.
    public func pendingInstallments(_ account: Account) -> Double {
        guard account.type == .credit_card else { return 0 }
        let raw = balances[account.id] ?? account.initialBalance
        return Money.sub(raw, wealthBalances[account.id] ?? raw)
    }

    public func availableCredit(_ account: Account) -> Double {
        let balance = balances[account.id] ?? account.initialBalance
        return Calc.availableCredit(account, balance: balance, all.transactions)
    }

    /// Mutabakat (web ReconcileBalanceModal): iki iş birlikte yapılır —
    ///   1. DAMGA her onayda yazılır, fark SIFIR olsa bile: "şu tarih
    ///      itibarıyla tuttu" bilgisi sonraki fark analizinin başlangıç
    ///      noktasıdır (web #248).
    ///   2. Fark varsa mutabakat GÜNÜNE düzeltme satırı.
    /// İkisi tek birim yazılır: yarıda kalırsa damga var düzeltme yok (ya da
    /// tersi) bir defter kalmasın.
    ///
    /// `byAvailableCredit`: girilen tutar kartın kalan limiti (web #256).
    /// Kalan = limit + bakiye − bloke taksit olduğu için Δbakiye = Δkalan.
    public func reconcile(_ account: Account, actual input: Double,
                          through: String = DateUtil.today(),
                          byAvailableCredit: Bool = false,
                          id: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let current = all.accounts.first { $0.id == account.id } ?? account
        let balance = balances[current.id] ?? current.initialBalance
        let delta: Double
        let actualSigned: Double
        if byAvailableCredit {
            delta = AccountReconcile.delta(actual: input, balance: availableCredit(current))
            actualSigned = AccountReconcile.round2(balance + delta)
        } else {
            actualSigned = Reconcile.actualSigned(input, account: current)
            delta = AccountReconcile.delta(actual: actualSigned, balance: balance)
        }
        let now = Self.nowISO()
        let stamp = ReconcileStamp(at: now, through: String(through.prefix(10)),
                                   balance: actualSigned, diff: delta)
        let stamped = current.withReconciliations(
            AccountReconcile.pushStamp(current.reconciliations, stamp))
        var unit: [UnitRow] = []
        if delta != 0 {
            let t = try Reconcile.make(account: current, delta: delta, fx: fx,
                                       workspaceId: current.workspaceId ?? activeWorkspaceId,
                                       now: now, id: id, date: stamp.through)
            unit.append(unitRow(t, in: \.transactions))
        }
        unit.append(unitRow(stamped, in: \.accounts))
        try await writeUnit(unit)
    }

    /// Mutabakat kaydını defterden sil (web #256). `alsoCorrection` ile o
    /// damganın yazdığı düzeltme satırı da silinir: yanlış bir mutabakatın
    /// yazdığı düzeltme de yanlıştır, bırakılırsa bakiye sebebi belirsiz
    /// biçimde kaymış kalır. İkisi tek birim.
    public func deleteReconcileStamp(_ account: Account, _ stamp: ReconcileStamp,
                                     alsoCorrection: Bool) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let current = all.accounts.first { $0.id == account.id } ?? account
        let correction = alsoCorrection
            ? AccountReconcile.stampCorrection(all.transactions, accountId: current.id, stamp: stamp)
            : nil
        let left = current.withReconciliations(
            AccountReconcile.removeStamp(current.reconciliations, stamp))
        var unit = [unitRow(left, in: \.accounts)]
        if let correction {
            unit.append(unitRow(correction.tombstoned(at: Self.nowISO()), in: \.transactions))
        }
        try await writeUnit(unit)
    }

    /// Vadesi dolan mevduatın net faizini işle, vadeyi yenile ya da bitir
    /// (web processDepositInterest). Önce buluttan TAZE veri çekilir (web'de
    /// işlenmiş/düzenlenmiş vade yeniden işlenmesin); faiz satırı zaten varsa
    /// yazılmaz. Hesapta yalnız deposit* sütunları kısmi güncellenir — tam satır
    /// yazılsa web'in o arada yaptığı değişiklikler (ad, arşiv, silme) ezilirdi.
    /// Döner: bu çağrıda yazılan net faiz (zaten işlenmişse 0).
    @discardableResult
    public func processDeposit(_ account: Account, renew: Bool) async throws -> Double {
        guard let uid = userId else { throw ServiceError.notSignedIn }
        if !isDemo {
            // Süren yenileme varsa bitmesini bekle (yoksa refresh hemen döner ve
            // taze veri gelmemiş görünürdü), sonra kendi turunu çalıştır
            for _ in 0..<150 where isRefreshing { try? await Task.sleep(nanoseconds: 200_000_000) }
            let before = lastSync
            await refresh()
            guard userId == uid, let s = lastSync, s != before else {
                throw ServiceError.message("Güncel veriler alınamadı. Bağlantını kontrol edip tekrar dene.")
            }
        }
        guard let current = self.account(account.id), current.isLive, !current.isArchived else {
            throw ServiceError.message("Hesap web'de silinmiş ya da arşivlenmiş.")
        }
        // Vade güncellemesi write() dışından gider: salt okuma kilidi burada da
        if isAllWorkspaces { throw ServiceError.message(AllWorkspaces.readOnlyMessage) }
        guard let t = Deposit.terms(current), DateUtil.today() >= t.end
        else { throw ServiceError.message("Vade henüz dolmamış ya da koşullar web'de değişmiş; ekran güncellendi.") }
        let balance = balances[current.id] ?? current.initialBalance
        let now = Self.nowISO()
        guard let r = Deposit.process(account: current, balance: balance, categories: categories, renew: renew, fx: fx,
                                      workspaceId: current.workspaceId ?? activeWorkspaceId, now: now)
        else { return 0 }
        var written = 0.0
        if let tx = r.interest, !Deposit.interestBooked(all.transactions, accountId: current.id, end: t.end) {
            try await write(tx, in: \.transactions)
            written = tx.amount
        }
        var cols = Deposit.nextColumns(t, renew: renew)
        // Damga satırdakinden eski olmasın (saati ileri bir cihaz yazmış olabilir):
        // keep_newer_row eskiyi sessizce yok sayardı
        cols["updatedAt"] = .string(Self.stamp(after: current.updatedAt, now: now))
        if !isDemo {
            guard let service else { throw ServiceError.notSignedIn }
            do {
                try await service.updateColumns(Account.table, id: current.id, cols)
            } catch {
                // Faiz yazıldıysa tekrar denemede ikinci kez yazılmaz (interestBooked)
                throw ServiceError.message(written > 0
                    ? "Faiz işlendi ama vade güncellenemedi. Tekrar dene; faiz ikinci kez yazılmaz."
                    : "Vade güncellenemedi: \(error.localizedDescription)")
            }
        }
        guard userId == uid else { return written }
        var raw = current.raw
        for (k, v) in cols { raw[k] = v }
        if isRefreshing { writesDuringRefresh.append((Account.table, raw)) }
        if written == 0 { beginAction() }   // faiz yazıldıysa vade onunla aynı eylem
        logActivity(Account.table, prev: current.raw, next: raw)
        replaceLocal(Account(raw: raw), in: \.accounts)
        return written
    }

    /// Taksitli alışveriş: N satır aynı grupta (web addInstallmentGroup).
    /// `seed`: formun bir kez ürettiği grup kimliği; satır kimlikleri ondan
    /// türetilir (tekrar denemede aynı grup güncellenir, ikinci grup oluşmaz).
    public func saveInstallments(_ draft: TransactionDraft, count: Int, seed: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        guard let account = account(draft.accountId) else { throw ServiceError.message("Hesap bulunamadı.") }
        let rows = try Installments.makeGroup(draft, count: count, account: account, workspaceId: activeWorkspaceId,
                                              fx: fx, now: Self.nowISO(), groupId: seed,
                                              ids: (0..<count).map { DeterministicID.uuid("inst:\(seed):\($0)") })
        // İlk satır yazılırsa grup "kaydedildi" sayılır: kalanlar geçici hatada
        // kuyruğa alınır (yarım grup kalıp kullanıcı tekrar deneyerek ikinci grup
        // oluşturmasın)
        guard let first = rows.first else { return }
        try await batched {
            try await write(first, in: \.transactions)
            for r in rows.dropFirst() { await writeFollowUp(r, in: \.transactions) }
        }
    }

    /// Taksitli grubu düzenle ya da tekil gideri sonradan taksitlendir (web
    /// updateInstallmentGroup / convertToInstallmentGroup). Girilen tutar TOPLAM;
    /// ilk taksit formun tarihi, sonrakiler +1 ay; sayı azalırsa fazlalar silinir.
    public func saveInstallmentGroup(_ draft: TransactionDraft, editing: Transaction, count: Int,
                                     seed: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        guard let account = account(draft.accountId) else { throw ServiceError.message("Hesap bulunamadı.") }
        let current = all.transactions.first { $0.id == editing.id } ?? editing
        let existing: [Transaction]
        let groupId: String
        if current.isPlainInstallment, let g = current.installGroupId {
            existing = Installments.groupRows(g, in: all.transactions)
            groupId = g
        } else if Installments.isConvertible(current) {
            existing = [current]
            groupId = DeterministicID.uuid("inst-group:\(seed)")
        } else {
            throw ServiceError.message("Bu işlem taksitlendirilemez.")
        }
        let now = Self.nowISO()
        let newIds = (0..<max(0, count - existing.count)).map { DeterministicID.uuid("inst:\(seed):\($0)") }
        let r = try Installments.regroup(draft, count: count, existing: existing, account: account, fx: fx,
                                         now: now, groupId: groupId, newIds: newIds)
        guard let first = r.rows.first else { return }
        try await batched {
            try await write(first, in: \.transactions)
            for row in r.rows.dropFirst() { await writeFollowUp(row, in: \.transactions) }
            for row in r.removed { await writeFollowUp(row, in: \.transactions) }
        }
    }

    /// Silme = tombstone (deleted_at), gerçek DELETE yok.
    /// Borç ödemesi / tahsilat silinirse borcun ödenen tutarı ve taksit sayacı geri
    /// alınır; faiz satırının stopajı ve alanlar arası transferin tüm bacakları
    /// birlikte silinir (web remove).
    public func delete(_ t: Transaction) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        guard t.canDeleteOnIOS else { throw ServiceError.message("Bu işlem başka kayıtlara bağlı; web'den sil.") }
        let now = Self.nowISO()
        if t.isPlainInstallment, let group = t.installGroupId {
            // Taksit: TÜM grup silinir (web remove)
            let rows = all.transactions.filter { $0.installGroupId == group && $0.isLive }
            guard let first = rows.first else { return }
            try await batched {
                try await write(first.tombstoned(at: now), in: \.transactions)
                for row in rows.dropFirst() { await writeFollowUp(row.tombstoned(at: now), in: \.transactions) }
            }
            return
        }
        let group = InterestTax.withLinkedTax([t], all: all.transactions)
        let rows = group + WorkspaceTransfer.peers(of: group, in: all.transactions)
        let debtRows = rows.filter { $0.debtId != nil && ($0.isPlainDebtLink || $0.isWorkspaceTransferLeg) }
        guard !debtRows.isEmpty else {
            try await batched {
                try await write(t.tombstoned(at: now), in: \.transactions)
                for r in rows where r.id != t.id { await writeFollowUp(r.tombstoned(at: now), in: \.transactions) }
            }
            return
        }
        try await serializedDebtOp {
            // Borcun EN GÜNCEL hali (sıradaki borç işlemleri bitti); aynı borca iki satır birikir
            var working: [String: Debt] = [:]
            var order: [String] = []
            for r in debtRows {
                guard let id = r.debtId, let debt = working[id] ?? self.all.debts.first(where: { $0.id == id && $0.isLive })
                else { continue }
                if working[id] == nil { order.append(id) }
                working[id] = DebtPayments.revert(debt, payment: r, fx: self.fx)
            }
            // Silinen işlemler ve borç geri almaları TEK birim (veri denetimi #5)
            var unit = [self.unitRow(t.tombstoned(at: now), in: \.transactions)]
            for r in rows where r.id != t.id { unit.append(self.unitRow(r.tombstoned(at: now), in: \.transactions)) }
            for id in order { if let d = working[id] { unit.append(self.unitRow(d, in: \.debts)) } }
            try await self.writeUnit(unit)
        }
    }

    /// Borç ödemesi (web debts/page handlePay): işlem + borç satırı. Alacakta
    /// (alacaklıyım) "Tahsilat Al": gelir tipli 🤝 tahsilat, kalan alacağı aşamaz.
    public func payDebt(_ debt: Debt, accountId: String?, amount: Double, date: Date,
                        id: String = UUID().uuidString.lowercased()) async throws {
        guard let account = account(accountId), !account.isArchived else { throw ServiceError.message("Hesap seç.") }
        try await serializedDebtOp {
            let latest = self.all.debts.first { $0.id == debt.id } ?? debt
            let out = try latest.owe
                ? DebtPayments.pay(latest, from: account, amount: amount, date: DateUtil.day(date), fx: self.fx,
                                   workspaceId: self.activeWorkspaceId, now: Self.nowISO(), id: id)
                : DebtPayments.collect(latest, into: account, amount: amount, date: DateUtil.day(date), fx: self.fx,
                                           workspaceId: self.activeWorkspaceId, now: Self.nowISO(), id: id)
            // Ödeme işlemi ve borcun ödenen tutarı TEK birim (veri denetimi #5)
            try await self.writeUnit([
                self.unitRow(out.transaction, in: \.transactions),
                self.unitRow(latest.applyingPayment(out.transaction.amountTry ?? 0, installments: 1), in: \.debts),
            ])
        }
    }

    /// Borcu etkileyen işlemler sırayla: iki işlem aynı eski paidAmount'tan
    /// hesaplayıp birbirinin artışını ezmesin.
    private func serializedDebtOp(_ op: @escaping @MainActor () async throws -> Void) async throws {
        let previous = debtOpChain
        let task = Task { @MainActor in
            _ = await previous?.result
            try await op()
        }
        debtOpChain = task
        try await task.value
    }

    /// İlk kaydı izleyen bağlı yazma (ör. ödemeden sonra borç satırı): ilk kayıt
    /// zaten yazıldığı için bu ADIM HATA FIRLATMAZ — kalıcı olmayan her hatada
    /// kuyruğa alınır (kullanıcı tekrar deneyip mükerrer ödeme yapmasın).
    private func writeFollowUp<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>) async {
        let prev = all[keyPath: kp].first { $0.id == record.id }
        do {
            try await write(record, in: kp, followUp: true)
        } catch where !SupabaseService.isPermanentWriteError(error) {
            guard let uid = userId else { return }
            let row = record.rowForWrite(updatedAt: Self.stamp(after: record.updatedAt, now: Self.nowISO()))
            if outbox == nil { openOutbox(uid) }
            outbox?.enqueue(table: T.table, row: row)
            pendingWrites = outbox?.count ?? 0
            logActivity(T.table, prev: Self.logRow(prev), next: row)
            var raw = row
            raw["user_id"] = .string(uid)
            replaceLocal(T(raw: raw), in: kp)
            scheduleRetry()
        } catch {
            lastError = "İşlem kaydedildi ama bağlı kayıt güncellenemedi; web'den kontrol et."
        }
    }

    /// Birlikte yazılacak satırlardan biri (bkz. writeUnit): damgalı satır ve
    /// yazıldıktan sonra yerel kopyayı güncelleyen adım.
    private struct UnitRow {
        let table: String
        let row: JSONObject
        /// Yazmadan önceki hâli (işlem kaydı için); yeni kayıtta nil
        let prev: JSONObject?
        let apply: @MainActor (JSONObject) -> Void
    }

    private func unitRow<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>) -> UnitRow {
        let row = record.rowForWrite(updatedAt: Self.stamp(after: record.updatedAt, now: Self.nowISO()))
        return UnitRow(table: T.table, row: row, prev: Self.logRow(all[keyPath: kp].first { $0.id == record.id }),
                       apply: { raw in self.replaceLocal(T(raw: raw), in: kp) })
    }

    /// Birlikte yazılması gereken satırlar TEK birim (veri denetimi #5/#7, web
    /// localBatch): borç ödemesi + borcun ödenen tutarı; hesap silme + işlemleri +
    /// borç geri almaları. Bulutta çok satırlı işlem yok; bunun yerine satırların
    /// TAMAMI önce tek dosya yazımıyla çevrimdışı kuyruğa girer, sonra sırayla
    /// buluta gider ve giden satır kuyruktan düşer. Arada uygulama kapanır ya da
    /// bağlantı düşerse kalanlar kuyrukta bekler, sonraki gönderimde aynı sırayla
    /// gider — borç ödemesiz işlem ya da hesapsız işlem yarım kalmaz.
    /// İlk satır kalıcı olarak reddedilirse hiçbiri yazılmaz ve hata fırlatılır.
    private func writeUnit(_ rows: [UnitRow]) async throws {
        guard let uid = userId else { throw ServiceError.notSignedIn }
        if isAllWorkspaces && rows.contains(where: { $0.table != Workspace.table }) {
            throw ServiceError.message(AllWorkspaces.readOnlyMessage)
        }
        guard !rows.isEmpty else { return }
        // Yerele yazılacak sürüm (nil: sunucu kalıcı olarak reddetti, yazılmaz)
        var local: [JSONObject?] = rows.map(\.row)
        var rejectedAsOld: Set<Int> = []   // sunucu daha yeni sürümü tuttu: kaydı yazılmaz
        beginAction()
        if !isDemo {
            guard let service else { throw ServiceError.notSignedIn }
            if outbox == nil { openOutbox(uid) }
            let entries = outbox?.enqueueAll(rows.map { (table: $0.table, row: $0.row) }) ?? []
            var keptNewer = 0
            send: for (i, u) in rows.enumerated() {
                do {
                    let kept = try await service.upsertRow(u.table, u.row, userId: uid)
                    guard userId == uid else { return }   // beklerken çıkış yapıldı
                    if i < entries.count { outbox?.remove(entries[i]) }
                    if let kept {
                        // Sunucu daha yeni sürümü tuttu: o yerele yazılır (veri denetimi #1)
                        local[i] = kept.row
                        if kept.newer { keptNewer += 1; rejectedAsOld.insert(i) }
                    }
                } catch where SupabaseService.isNetworkError(error) || SupabaseService.isAuthError(error) {
                    guard userId == uid else { return }
                    // Kalanlar kuyrukta: bağlantı gelince aynı sırayla gönderilir
                    if SupabaseService.isAuthError(error) {
                        Task { await refresh() }
                    } else {
                        scheduleRetry()
                    }
                    break send
                } catch where i == 0 && SupabaseService.isPermanentWriteError(error) {
                    // Hiçbiri yazılmadı: birim kuyruktan çıkar, hata kullanıcıya
                    for e in entries { outbox?.remove(e) }
                    pendingWrites = outbox?.count ?? 0
                    throw error
                } catch where SupabaseService.isPermanentWriteError(error) {
                    if i < entries.count { outbox?.remove(entries[i]) }
                    local[i] = nil
                    lastError = "İşlem kaydedildi ama bağlı kayıt güncellenemedi; web'den kontrol et."
                } catch {
                    // Geçici sunucu hatası (5xx, 429): kalanlar kuyrukta bekler
                    scheduleRetry()
                    break send
                }
            }
            pendingWrites = outbox?.count ?? 0
            if keptNewer > 0 { lastError = Self.keptNewerMessage(keptNewer) }
        }
        guard userId == uid else { return }
        await batched(newAction: false) {
            for (i, u) in rows.enumerated() {
                guard var raw = local[i] else { continue }
                if !rejectedAsOld.contains(i) { logActivity(u.table, prev: u.prev, next: u.row, stamp: raw.str("updatedAt")) }
                if isRefreshing { writesDuringRefresh.append((u.table, raw)) }
                raw["user_id"] = .string(uid)
                u.apply(raw)
            }
        }
    }

    /// Sunucunun sakladığı (bizim gönderdiğimizden farklı) sürümü yerele yazar
    /// (veri denetimi #1, web adoptCloudVersion): keep_newer_row eski damgalı
    /// yazmayı sessizce reddedince cihaz kendi eski kopyasını göstermesin, sonraki
    /// düzenleme de öbür cihazın değişikliğini ezmesin.
    private func adoptCloudRow(table: String, row: JSONObject) {
        if isRefreshing { writesDuringRefresh.append((table, row)) }
        all.overlay(table: table, row: row)
        if batchDepth > 0 { batchDirty = true; return }
        rescope()
        scheduleCacheSave()
    }

    nonisolated static func keptNewerMessage(_ count: Int) -> String {
        "\(count) kayıt başka bir cihazda daha yeni düzenlenmişti; bu cihazdaki eski düzenleme yerine o sürüm alındı."
    }

    /// Yerel kopyayı güncelle (bulut yazması ya da kuyruğa alma sonrası) ve önbelleğe al.
    private func replaceLocal<T: SyncRecord>(_ r: T, in kp: WritableKeyPath<Snapshot, [T]>) {
        if let i = all[keyPath: kp].firstIndex(where: { $0.id == r.id }) {
            all[keyPath: kp][i] = r
        } else {
            all[keyPath: kp].append(r)
        }
        if batchDepth > 0 { batchDirty = true; return }
        rescope()
        scheduleCacheSave()
    }

    /// Çok satırlı işlemler (taksit grubu, grup silme, birikmiş dönemler): yerel
    /// yeniden hesap ve önbellek yazımı işlem sonunda BİR kez.
    private func batched<R>(newAction: Bool = true, _ body: () async throws -> R) async rethrows -> R {
        if newAction { beginAction() }
        batchDepth += 1
        defer {
            batchDepth -= 1
            if batchDepth == 0 && batchDirty {
                batchDirty = false
                rescope()
                scheduleCacheSave()
            }
            commitLogs()
        }
        return try await body()
    }

    // MARK: İşlem kaydı (web Ayarlar → Geçmiş; migration 0030)

    nonisolated private static func newId() -> String { UUID().uuidString.lowercased() }

    /// Yeni kullanıcı eylemi. Toplu işlemin içindeki yazmalar dıştakinin
    /// kimliğini paylaşır; bağlı yazmalar (writeFollowUp) bunu hiç çağırmaz.
    private func beginAction() {
        if batchDepth == 0 { actionId = Self.newId() }
    }

    /// Yerel kaydın, yazılacak satırla aynı yoldan geçmiş hâli
    private static func logRow<T: SyncRecord>(_ r: T?) -> JSONObject? {
        r.map { $0.rowForWrite(updatedAt: $0.updatedAt ?? "") }
    }

    /// Yazma kabul edilince (ya da çevrimdışı kuyruğa girince) çağrılır.
    /// `stamp`: sunucu damgayı düzelttiyse onunki — web geri alırken bununla
    /// "sonradan değişmiş mi" denetler.
    private func logActivity(_ table: String, prev: JSONObject?, next: JSONObject, stamp: String? = nil) {
        guard !isDemo else { return }
        var next = next
        if let stamp { next["updatedAt"] = .string(stamp) }
        guard let row = ActivityLog.row(table: table, prev: prev, next: next, at: Self.nowISO(), id: Self.newId(), batchId: actionId)
        else { return }
        actionLogs.append(row)
        commitLogs()
    }

    private func commitLogs() {
        guard batchDepth == 0, !actionLogs.isEmpty, let uid = userId else { return }
        if outbox == nil { openOutbox(uid) }
        outbox?.enqueueLogs(actionLogs)
        actionLogs = []
        Task { await flushLogs() }
    }

    /// Kayıtları buluta gönder. En iyi gayret: hata kullanıcıya gösterilmez,
    /// gidemeyen satır sonraki yazmada ya da eşitlemede yeniden denenir.
    private func flushLogs() async {
        guard !isDemo, !isFlushingLogs, let service, let uid = userId, outbox?.sendableLogs(limit: 1).isEmpty == false
        else { return }
        isFlushingLogs = true
        defer { isFlushingLogs = false }
        // Oturumsuz istek reddedilir ve satır boşuna düşerdi
        guard await service.sessionStatus() == .valid else { return }
        var size = 100
        while userId == uid, let batch = outbox?.sendableLogs(limit: size), !batch.isEmpty {
            do {
                try await service.insertLogs(batch.map(\.row), userId: uid)
            } catch where SupabaseService.isPermanentWriteError(error) || SupabaseService.isAuthError(error) {
                // Bozuk satırı bulmak için teker teker; tek satır reddedildiyse düşer
                if batch.count > 1 { size = 1; continue }
            } catch { return }
            guard userId == uid else { return }
            outbox?.remove(batch)
        }
    }

    /// Önbelleği arka planda ve gecikmeli yaz (art arda yazmalar tek dosya yazımı).
    private func scheduleCacheSave() {
        guard !isDemo, let uid = userId else { return }
        saveTask?.cancel()
        let snap = all, cache = cache
        saveTask = Task.detached(priority: .utility) {
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            cache.save(snap, userId: uid)
        }
    }

    /// Tek kayıt yaz: buluta upsert, sonra yerel kopya (user_id oturumdan).
    /// Ağ yoksa satır çevrimdışı kuyruğa girer ve yerelde hemen görünür; bağlantı
    /// gelince gönderilir. Sunucu reddederse (yetki, doğrulama) hata fırlatılır.
    private func write<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>, followUp: Bool = false) async throws {
        guard let uid = userId else { throw ServiceError.notSignedIn }
        // "Tüm alanlar" salt okunur: yeni satır hangi alana yazılırdı? (web assertWritable)
        if isAllWorkspaces && T.table != Workspace.table { throw ServiceError.message(AllWorkspaces.readOnlyMessage) }
        let row = record.rowForWrite(updatedAt: Self.stamp(after: record.updatedAt, now: Self.nowISO()))
        let prev = Self.logRow(all[keyPath: kp].first { $0.id == record.id })
        if !followUp { beginAction() }
        var kept: SupabaseService.KeptRow?
        if !isDemo {
            guard let service else { throw ServiceError.notSignedIn }
            do {
                kept = try await service.upsertRow(T.table, row, userId: uid)
            } catch where SupabaseService.isNetworkError(error) || SupabaseService.isAuthError(error) {
                guard userId == uid else { return }   // beklerken çıkış yapıldı: kuyruğa alma
                if outbox == nil { openOutbox(uid) }
                outbox?.enqueue(table: T.table, row: row)
                pendingWrites = outbox?.count ?? 0
                if SupabaseService.isAuthError(error) {
                    // Oturumu doğrula: düştüyse giriş ekranı, değişiklik kuyrukta bekler
                    Task { await refresh() }
                } else {
                    scheduleRetry()
                }
            }
            guard userId == uid else { return }
        }
        if let kept {
            // Sunucu bizimkini değil daha yeni sürümü tuttu (keep_newer_row): o
            // yerele yazılır, kullanıcıya söylenir (veri denetimi #1)
            adoptCloudRow(table: T.table, row: kept.row)
            if kept.newer { lastError = Self.keptNewerMessage(1) }
            else { logActivity(T.table, prev: prev, next: row, stamp: kept.row.str("updatedAt")) }
            return
        }
        logActivity(T.table, prev: prev, next: row)
        if isRefreshing { writesDuringRefresh.append((T.table, row)) }
        var raw = row
        raw["user_id"] = .string(uid)
        replaceLocal(T(raw: raw), in: kp)
    }

    // MARK: Çevrimdışı kuyruk

    private func openOutbox(_ uid: String) {
        guard !isDemo else { return }
        outbox = Outbox(userId: uid)
        pendingWrites = outbox?.count ?? 0
    }

    /// Bekleyenleri sırayla gönder (yalnız oturum doğrulandıktan sonra çağrılır).
    /// Ağ hatasında durur. Kalıcı veri hatası ya da — oturum geçerliyken — yetki
    /// reddi (ör. paylaşılan alandan çıkarıldınız) satırı düşürür: yoksa kuyruk
    /// sonsuza dek tıkanır, arkasındakiler hiç gitmezdi. Geçici hata (5xx, 429)
    /// satırı bekletir, sıradakine geçilir.
    @discardableResult
    public func flushOutbox() async -> Int {
        guard !isDemo, !isFlushing, let service, let uid = userId, let entries = outbox?.entries, !entries.isEmpty
        else { return 0 }
        isFlushing = true
        defer { isFlushing = false; pendingWrites = outbox?.count ?? 0 }
        var rejected = 0
        var failedTransient = false
        for e in entries.sorted(by: { $0.seq < $1.seq }) where e.table != ActivityLog.table {
            do {
                let kept = try await service.upsertRow(e.table, e.row, userId: uid)
                outbox?.remove(e)
                // Sunucu daha yeni sürümü tuttu (veri denetimi #1): o yerele yazılır —
                // arada aynı satırın taze düzenlemesi kuyruğa girdiyse o korunur,
                // sıradaki gönderim onu daha yeni damgayla götürür
                let id = e.row.str("id")
                if let kept, outbox?.entries.contains(where: { $0.table == e.table && $0.row.str("id") == id }) != true {
                    adoptCloudRow(table: e.table, row: kept.row)
                    if kept.newer {
                        flushKeptNewer += 1
                        outbox?.dropLogs(table: e.table, id: id)
                    }
                }
            } catch where SupabaseService.isNetworkError(error) {
                scheduleRetry()
                return rejected
            } catch where SupabaseService.isPermanentWriteError(error) || SupabaseService.isAuthError(error) {
                outbox?.remove(e)
                outbox?.dropLogs(table: e.table, id: e.row.str("id"))
                rejected += 1
            } catch {
                failedTransient = true
            }
        }
        if failedTransient { scheduleRetry() } else { retryDelay = 15 }
        Task { await flushLogs() }
        return rejected
    }

    /// Bekleyen varken artan aralıkla yeniden dene (15 sn → 5 dk; web scheduleRetry).
    private func scheduleRetry() {
        guard !isDemo, retryTask == nil, pendingWrites > 0 || outbox?.isEmpty == false else { return }
        let delay = retryDelay
        retryDelay = min(retryDelay * 2, 300)
        retryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
            guard let self, !Task.isCancelled else { return }
            self.retryTask = nil
            if self.pendingWrites > 0 { await self.refresh() }
        }
    }

    /// Bağlantı gelince bekleyenleri gönder.
    private func startPathMonitor() {
        pathMonitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor [weak self] in
                guard let self, self.pendingWrites > 0 else { return }
                await self.refresh()
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "fintrack.path"))
    }

    // MARK: Onay bekleyenler

    /// Tarihi gelmiş (≤ bugün) onay bekleyen işlemler — web "future-tx-due".
    public var dueApprovals: [Transaction] {
        let today = DateUtil.today()
        return transactions.filter { Calc.awaitsApproval($0) && String($0.date.prefix(10)) <= today }
    }

    /// Önümüzdeki 7 gün içinde onay bekleyecek olanlar — web "future-tx-upcoming".
    public var upcomingApprovals: [Transaction] {
        let today = DateUtil.today()
        guard let t = DateUtil.parseDay(today),
              let h = DateUtil.calendar.date(byAdding: .day, value: 7, to: t) else { return [] }
        let horizon = DateUtil.day(h)
        return transactions.filter {
            let d = String($0.date.prefix(10))
            return Calc.awaitsApproval($0) && d > today && d <= horizon
        }
    }

    /// Onayla (erken onay dahil). Yalnız approvalStatus + approvedAt değişir;
    /// yan etkisi yok, bağlı satırlar da onaylanabilir (web approveTx).
    public func approve(_ t: Transaction) async throws {
        guard Calc.awaitsApproval(t) else { return }
        try await write(t.approved(at: Self.nowISO()), in: \.transactions)
    }

    // MARK: Tekrarlayanlar

    public var dueRecurring: [RecurringTransaction] { settledRecurring.filter { Recurrence.isDue($0) } }

    /// Kaçırılan tüm dönemler için işlem yaz, sonra imleci ilerlet (web approveRecurring).
    /// Kimlikler deterministik: aynı dönem web'de de onaylandıysa kopya oluşmaz.
    public func approveRecurring(_ r: RecurringTransaction) async throws {
        let today = DateUtil.today()
        let existing = Set(all.transactions.filter(\.isLive).map(\.id))
        let out = Recurrence.approve(r, asOf: today, existingIds: existing,
                                     workspaceId: r.workspaceId ?? activeWorkspaceId, fx: fx, now: Self.nowISO())
        try await batched {
            for t in out.transactions { try await write(t, in: \.transactions) }
            try await write(out.template, in: \.recurring)
        }
    }

    public func skipRecurring(_ r: RecurringTransaction) async throws {
        try await write(Recurrence.skip(r, asOf: DateUtil.today()), in: \.recurring)
    }

    /// Duraklat / sürdür. Sürdürürken duraklatılan dönemler "bekleyen" sayılmaz:
    /// imleç bugünden önceyse bugün ya da sonrasındaki ilk döneme alınır (web
    /// resumedNextDue, ödeme denetimi #9).
    public func setRecurringActive(_ r: RecurringTransaction, _ active: Bool) async throws {
        var t = r
        t.isActive = active
        if active && !r.isActive {
            t.nextDueDate = Recurrence.resumedNextDue(r, asOf: DateUtil.today())
        }
        try await write(t, in: \.recurring)
    }

    // MARK: Yaklaşanlar

    public struct Upcoming: Identifiable, Hashable, Sendable {
        public enum Kind: Hashable, Sendable { case recurring, planned, cardDue }
        public var id: String
        public var kind: Kind
        public var title: String
        public var date: String
        public var amount: Double
        public var currency: CurrencyCode
        public var type: TransactionType
        public var refId: String

        public init(id: String, kind: Kind, title: String, date: String, amount: Double,
                    currency: CurrencyCode, type: TransactionType, refId: String) {
            self.id = id; self.kind = kind; self.title = title; self.date = date
            self.amount = amount; self.currency = currency; self.type = type; self.refId = refId
        }
    }

    /// Önümüzdeki `days` gün (bugün hariç): sırası gelecek tekrarlayanlar, onay
    /// bekleyecek planlı işlemler, ödenmemiş kart ekstrelerinin son ödeme günleri.
    public func upcoming(days: Int = 7) -> [Upcoming] {
        let today = DateUtil.today()
        guard let t = DateUtil.parseDay(today),
              let h = DateUtil.calendar.date(byAdding: .day, value: days, to: t) else { return [] }
        let horizon = DateUtil.day(h)
        var out: [Upcoming] = []
        for r in settledRecurring where r.isActive {
            for d in Recurrence.occurrences(r, asOf: horizon) where d > today {
                out.append(.init(id: "r:\(r.id):\(d)", kind: .recurring, title: r.name, date: d,
                                 amount: r.amount, currency: r.currency, type: r.type, refId: r.id))
            }
        }
        for tx in upcomingApprovals {
            out.append(.init(id: "t:\(tx.id)", kind: .planned,
                             title: tx.description.isEmpty ? (category(tx.categoryId)?.name ?? tx.type.label) : tx.description,
                             date: String(tx.date.prefix(10)), amount: tx.amount, currency: tx.currency,
                             type: tx.type, refId: tx.id))
        }
        for a in activeAccounts where a.type == .credit_card {
            guard let s = cardStatements(a, count: 1).statements.first, let due = s.dueDate,
                  due >= today, due <= horizon, s.status == .open || s.status == .partial else { continue }
            out.append(.init(id: "c:\(a.id):\(due)", kind: .cardDue, title: "\(a.name) son ödeme", date: due,
                             amount: max(0, Money.sub(s.total, s.paid)), currency: a.currency, type: .transfer, refId: a.id))
        }
        return out.sorted { $0.date != $1.date ? $0.date < $1.date : $0.title < $1.title }
    }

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
        if deleteTransaction, let id = row.occurrence?.transactionId,
           let t = all.transactions.first(where: { $0.id == id && $0.isLive }) {
            try await delete(t)
        }
        try await applyPaymentWrites(.init(occurrences: [
            PaymentEdits.unpay(row, existing: all.paymentOccurrences, workspaceId: activeWorkspaceId, now: Self.nowISO()),
        ]))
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

    /// Kesimden son ödemeye gün farkı (nil = sabit son ödeme günü)
    public func setCardGap(_ a: Account, _ gap: Int?) async throws {
        let cur = all.accounts.first { $0.id == a.id } ?? a
        var nextPlanDay = cardPlan(cur)?.dayOfMonth
        if let gap, let sd = cur.statementDay { nextPlanDay = BankRules.nominalDueDay(sd, gap) }
        try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: gap,
                                    holidayRule: cur.holidayRule, planDay: nextPlanDay)
        let updated = try await patchAccount(a, ["dueGapDays": gap.map { .number(Double($0)) } ?? .null])
        if let gap, let sd = updated.statementDay { await patchCardPlan(updated, dayOfMonth: BankRules.nominalDueDay(sd, gap)) }
    }

    /// Son ödeme günü elle: sabit gün modu (fark silinir)
    public func setCardDueDay(_ a: Account, _ day: Int?) async throws {
        let cur = all.accounts.first { $0.id == a.id } ?? a
        try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: nil,
                                    holidayRule: cur.holidayRule, planDay: day)
        let updated = try await patchAccount(a, ["dueGapDays": .null])
        await patchCardPlan(updated, dayOfMonth: day)
    }

    /// Kesim/son ödeme kuralı değişmeden ÖNCE kapanmış ekstrelerin tarihlerini
    /// ayın kaydına yaz (PaymentEdits.freezeCardHistory, ödeme denetimi #4).
    /// Değerler kartın YENİ kesim günü / farkı / tatil kuralı / son ödeme günüdür.
    private func freezeCardHistory(_ a: Account, statementDay: Int?, dueGapDays: Int?,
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
        let cur = all.accounts.first { $0.id == a.id } ?? a
        try await freezeCardHistory(cur, statementDay: cur.statementDay, dueGapDays: cur.dueGapDays,
                                    holidayRule: rule.rawValue, planDay: cardPlan(cur)?.dayOfMonth)
        _ = try await patchAccount(a, ["holidayRule": .string(rule.rawValue)])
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

    // MARK: Tekrarlayan önerileri (web recurring-detect)

    private static let dismissedSuggestionsKey = "fintrack.recurringSuggestions.dismissed"
    public private(set) var dismissedSuggestions: Set<String> =
        Set(UserDefaults.standard.stringArray(forKey: AppModel.dismissedSuggestionsKey) ?? [])

    /// Geçmişte her ay tekrarlayan, şablonu olmayan işlemler
    public var recurringSuggestions: [RecurringDetect.Suggestion] {
        RecurringDetect.detect(transactions, recurring: recurring, asOf: DateUtil.today(), dismissed: dismissedSuggestions)
    }

    public func dismissSuggestion(_ s: RecurringDetect.Suggestion) {
        dismissedSuggestions.insert(s.key)
        UserDefaults.standard.set(Array(dismissedSuggestions), forKey: Self.dismissedSuggestionsKey)
    }

    /// Öneriden şablon: bir sonraki ödemeden başlar
    public func addRecurring(from s: RecurringDetect.Suggestion) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let r = RecurringDetect.template(s, id: DeterministicID.uuid("recur-suggest:\(s.key)"), now: Self.nowISO(),
                                         workspaceId: activeWorkspaceId)
        try await write(r, in: \.recurring)
    }

    public func saveRecurring(_ draft: RecurringDraft, editing: RecurringTransaction?,
                              newId: String = UUID().uuidString.lowercased()) async throws {
        if let e = draft.validationError() { throw ServiceError.message(e) }
        guard let account = account(draft.accountId) else { throw ServiceError.message("Hesap bulunamadı.") }
        let r = draft.build(editing: editing, account: account,
                            workspaceId: editing?.workspaceId ?? activeWorkspaceId, id: newId, now: Self.nowISO())
        try await write(r, in: \.recurring)
    }

    /// Şablonu sil (tombstone). Daha önce üretilmiş işlemler yerinde kalır (web ile aynı).
    public func deleteRecurring(_ r: RecurringTransaction) async throws {
        var raw = r.raw
        raw["deleted_at"] = .string(Self.nowISO())
        try await write(RecurringTransaction(raw: raw), in: \.recurring)
    }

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

    // MARK: Yatırımlar (web investment.store)

    /// Alım / satım ekle ya da düzenle: yatırım satırı + hesaba bağlı defter satırları.
    /// `seed`: formun bir kez ürettiği kimlik tohumu (tekrar denemede aynı satırlar).
    public func saveInvestment(_ input: InvestmentTrade.Input, editing: InvestmentTransaction?,
                               seed: String = UUID().uuidString.lowercased()) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let acc = input.accountId.flatMap { account($0) }
        let now = Self.nowISO()
        let current = editing.flatMap { e in all.investments.first { $0.id == e.id } } ?? editing
        let ids = (0..<4).map { DeterministicID.uuid("inv:\(seed):\($0)") }
        let out = try InvestmentTrade.make(input, editing: current, account: acc, investments: investments,
                                           fundTax: fundTax, categories: categories, fx: fx,
                                           workspaceId: activeWorkspaceId, now: now, ids: ids)
        // Değişiklik başka bir satışı o gün elde olandan fazla yapıyorsa hiçbir şey yazılmaz
        let before = investments.filter(\.isLive)
        let after = before.filter { $0.id != out.investment.id } + [out.investment]
        var assets: Set<String> = [input.asset]
        if let c = current { assets.insert(c.asset) }
        if let p = InvestmentTrade.findNewOversell(before: before, after: after, assets: assets) {
            throw InvestmentTrade.TradeError.oversell(InvestmentTrade.oversellMessage(p, changedId: out.investment.id))
        }
        let stale = current.map { InvestmentTrade.linkedLedgerIds($0, in: all.transactions) } ?? []
        let isNewAsset = !all.investments.contains { $0.isLive && $0.asset == input.asset }
        try await batched {
            try await write(out.investment, in: \.investments)
            for id in stale where !out.ledger.contains(where: { $0.id == id }) {
                if let t = all.transactions.first(where: { $0.id == id && $0.isLive }) {
                    await writeFollowUp(t.tombstoned(at: now), in: \.transactions)
                }
            }
            for l in out.ledger { await writeFollowUp(l, in: \.transactions) }
        }
        var from = out.investment
        if let c = current, InvestmentTrade.isEarlier(c, than: from) { from = c }
        await resyncLaterSales(assets: assets, from: from, skipId: out.investment.id)
        if isNewAsset { Task { await refreshPrices() } }
    }

    /// Değişen noktadan SONRAKİ aynı varlık satışlarının defter satırlarını yeniden
    /// hesaplar (web resyncLaterSales): alım değişince satışın maliyeti ve K/Z'si de
    /// değişir. Tetikleyen düzenlemenin parçası; hata asıl kaydı geri almaz.
    private func resyncLaterSales(assets: Set<String>, from: InvestmentTransaction, skipId: String) async {
        let now = Self.nowISO()
        let ctx = InvestmentTrade.SellResyncContext(
            investments: investments, ledger: all.transactions, fx: fx, fundTax: fundTax,
            categories: categories, newId: { UUID().uuidString.lowercased() }, now: now)
        let fixes = InvestmentTrade.laterSaleFixes(assets: assets, fromDate: from.date,
                                                   fromCreatedAt: from.createdAt, skipId: skipId, ctx)
        for f in fixes {
            var unit: [UnitRow] = []
            for c in f.changes {
                switch c {
                case .patch(_, let after): unit.append(unitRow(after, in: \.transactions))
                case .create(let row): unit.append(unitRow(row, in: \.transactions))
                case .delete(let row): unit.append(unitRow(row.tombstoned(at: now), in: \.transactions))
                }
            }
            if !f.linkPatch.isEmpty {
                var raw = f.sale.raw
                for (k, v) in f.linkPatch { raw[k] = v }
                unit.append(unitRow(InvestmentTransaction(raw: raw), in: \.investments))
            }
            do { try await batched { try await writeUnit(unit) } } catch {
                // Asıl kayıt yazıldı; bu satış Ayarlar'daki onarımla ya da sonraki düzenlemede düzelir
                continue
            }
        }
    }

    /// Yatırım işlemini ve bağlı defter satırlarını sil (web removeTransaction).
    public func deleteInvestment(_ t: InvestmentTransaction) async throws {
        guard userId != nil else { throw ServiceError.notSignedIn }
        let now = Self.nowISO()
        let current = all.investments.first { $0.id == t.id } ?? t
        let before = investments.filter(\.isLive)
        if let p = InvestmentTrade.findNewOversell(before: before, after: before.filter { $0.id != current.id },
                                                   assets: [current.asset]) {
            throw InvestmentTrade.TradeError.oversell(InvestmentTrade.oversellMessage(p, changedId: current.id))
        }
        let ledger = InvestmentTrade.linkedLedgerIds(current, in: all.transactions)
        try await batched {
            try await write(current.tombstoned(at: now), in: \.investments)
            for id in ledger {
                if let row = all.transactions.first(where: { $0.id == id && $0.isLive }) {
                    await writeFollowUp(row.tombstoned(at: now), in: \.transactions)
                }
            }
        }
        await resyncLaterSales(assets: [current.asset], from: current, skipId: current.id)
    }

    /// Bir varlığın işlemleri (yeni → eski)
    public func investmentTransactions(_ asset: String) -> [InvestmentTransaction] {
        investments.filter { $0.asset == asset }
            .sorted { $0.date != $1.date ? $0.date > $1.date : $0.createdAt > $1.createdAt }
    }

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

struct Snapshot: Sendable {
    var workspaces: [Workspace] = []
    var accounts: [Account] = []
    var categories: [Category] = []
    var budgets: [Budget] = []
    var transactions: [Transaction] = []
    var investments: [InvestmentTransaction] = []
    var debts: [Debt] = []
    var recurring: [RecurringTransaction] = []
    var goals: [SavingsGoal] = []
    var paymentPlans: [PaymentPlan] = []
    var paymentOccurrences: [PaymentOccurrence] = []
    var people: [Person] = []
}

extension WidgetSnapshot {
    /// Karşılaştırma için zaman damgasız hali (değişmeyen özeti yeniden yazıp widget'ı boşuna yenilemeyelim)
    var withoutDate: WidgetSnapshot { var c = self; c.updatedAt = .distantPast; return c }
}
