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

    public internal(set) var workspaces: [Workspace] = []
    public private(set) var activeWorkspaceId: String?
    /// "Tüm alanlar"a geçmeden önce açık olan alan: birleşik görünümün
    /// "… alanına dön" düğmesi buraya döner (yoksa varsayılan alana).
    public private(set) var lastSingleWorkspaceId: String?
    var defaultWorkspaceId: String?
    var memberIds: [String] = []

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
    public private(set) var trips: [Trip] = []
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
    var all = Snapshot()

    var service: SupabaseService?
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
    /// Eylem bitince kuyruğa girecek kayıt satırları
    private var actionLogs: [JSONObject] = []
    private var isFlushingLogs = false
    private var saveTask: Task<Void, Never>?
    private var derivedTask: Task<Void, Never>?
    private var retryDelay: UInt64 = 15
    private let pathMonitor = NWPathMonitor()
    /// DEBUG örnek veri modu (simülatörde ekran doğrulama): buluta hiçbir şey yazılmaz.
    var isDemo = false
    private static let activeKey = "fintrack.activeWorkspaceId"
    private static let pricesKey = "fintrack.prices"
    private static let fundTaxKey = "fintrack.fundTax"
    private static let healthIgnoredKey = "fintrack.healthIgnored"

    /// Web'de "Sorun değil" denmiş bulgular (`check:key`): iPhone'da da gösterilmez.
    /// Son okunan küme saklanır; çevrimdışı açılışta uyarı geri gelmesin.
    public private(set) var healthIgnored = Set(UserDefaults.standard.stringArray(forKey: AppModel.healthIgnoredKey) ?? [])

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
        if discardPending {
            outbox?.clear()
            // Yalnız bu telefonda duran karar listesi: sonraki kullanıcıya kalmasın. Oturum
            // kendiliğinden düştüyse durur, aynı kişi girince öneriler yeniden çıkmaz.
            dismissedSuggestions = []
            UserDefaults.standard.removeObject(forKey: Self.dismissedSuggestionsKey)
        }
        outbox = nil
        actionLogs = []
        pendingWrites = 0
        retryTask?.cancel()
        retryTask = nil
        await service?.signOut()
        healthIgnored = []
        UserDefaults.standard.removeObject(forKey: Self.healthIgnoredKey)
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
            async let tr = try? service.fetchAll(Trip.self, userId: uid, memberIds: members)
            async let pp = try? service.fetchAll(PaymentPlan.self, userId: uid, memberIds: members)
            async let po = try? service.fetchAll(PaymentOccurrence.self, userId: uid, memberIds: members)
            async let pe = try? service.fetchAll(Person.self, userId: uid, memberIds: members)
            async let hi = service.readHealthIgnored()
            var snap = Snapshot(workspaces: try await ws, accounts: try await ac, categories: try await ca,
                                budgets: try await bu, transactions: try await tx,
                                investments: try await iv, debts: try await de)
            snap.recurring = await re ?? all.recurring
            snap.goals = await go ?? all.goals
            snap.trips = await tr ?? all.trips
            snap.paymentPlans = await pp ?? all.paymentPlans
            snap.paymentOccurrences = await po ?? all.paymentOccurrences
            snap.people = await pe ?? all.people
            let ignored = await hi
            guard userId == uid else { return }   // çekiş sürerken çıkış yapıldı
            if let ignored, ignored != healthIgnored {
                healthIgnored = ignored
                UserDefaults.standard.set(ignored.sorted(), forKey: Self.healthIgnoredKey)
            }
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

    func apply(_ snap: Snapshot) {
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
        trips = all.trips.filter(inActive)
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
        try await UserAction.run {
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
        try await UserAction.run { () async throws -> Double in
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
            logActivity(Account.table, prev: current.raw, next: raw, action: UserAction.currentOrNew())   // faizle aynı eylem
            replaceLocal(Account(raw: raw), in: \.accounts)
            return written
        }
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
    func serializedDebtOp(_ op: @escaping @MainActor () async throws -> Void) async throws {
        let previous = debtOpChain
        let task = Task { @MainActor in
            _ = await previous?.result
            try await UserAction.run { try await op() }
        }
        debtOpChain = task
        try await task.value
    }

    /// İlk kaydı izleyen bağlı yazma (ör. ödemeden sonra borç satırı): ilk kayıt
    /// zaten yazıldığı için bu ADIM HATA FIRLATMAZ — kalıcı olmayan her hatada
    /// kuyruğa alınır (kullanıcı tekrar deneyip mükerrer ödeme yapmasın).
    func writeFollowUp<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>) async {
        let prev = all[keyPath: kp].first { $0.id == record.id }
        do {
            try await write(record, in: kp)
        } catch where !SupabaseService.isPermanentWriteError(error) {
            guard let uid = userId else { return }
            let row = record.rowForWrite(updatedAt: Self.stamp(after: record.updatedAt, now: Self.nowISO()))
            if outbox == nil { openOutbox(uid) }
            outbox?.enqueue(table: T.table, row: row)
            pendingWrites = outbox?.count ?? 0
            logActivity(T.table, prev: Self.logRow(prev), next: row, action: UserAction.currentOrNew())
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
    struct UnitRow {
        let table: String
        let row: JSONObject
        /// Yazmadan önceki hâli (işlem kaydı için); yeni kayıtta nil
        let prev: JSONObject?
        let apply: @MainActor (JSONObject) -> Void
    }

    func unitRow<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>) -> UnitRow {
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
    func writeUnit(_ rows: [UnitRow]) async throws {
        guard let uid = userId else { throw ServiceError.notSignedIn }
        if isAllWorkspaces && rows.contains(where: { $0.table != Workspace.table }) {
            throw ServiceError.message(AllWorkspaces.readOnlyMessage)
        }
        guard !rows.isEmpty else { return }
        // Yerele yazılacak sürüm (nil: sunucu kalıcı olarak reddetti, yazılmaz)
        var local: [JSONObject?] = rows.map(\.row)
        var rejectedAsOld: Set<Int> = []   // sunucu daha yeni sürümü tuttu: kaydı yazılmaz
        let action = UserAction.currentOrNew()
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
        await batched {
            for (i, u) in rows.enumerated() {
                guard var raw = local[i] else { continue }
                if !rejectedAsOld.contains(i) { logActivity(u.table, prev: u.prev, next: u.row, action: action, stamp: raw.str("updatedAt")) }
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
    func batched<R>(_ body: () async throws -> R) async rethrows -> R {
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
        return try await UserAction.run { try await body() }
    }

    // MARK: İşlem kaydı (web Ayarlar → Geçmiş; migration 0030)

    nonisolated private static func newId() -> String { UUID().uuidString.lowercased() }

    /// Yerel kaydın, yazılacak satırla aynı yoldan geçmiş hâli
    private static func logRow<T: SyncRecord>(_ r: T?) -> JSONObject? {
        r.map { $0.rowForWrite(updatedAt: $0.updatedAt ?? "") }
    }

    /// Yazma kabul edilince (ya da çevrimdışı kuyruğa girince) çağrılır.
    /// `stamp`: sunucu damgayı düzelttiyse onunki — web geri alırken bununla
    /// "sonradan değişmiş mi" denetler.
    /// `action`: eylemin kimliği; yazma başlarken alınır, ağ beklenirken değişmez.
    private func logActivity(_ table: String, prev: JSONObject?, next: JSONObject, action: String, stamp: String? = nil) {
        guard !isDemo else { return }
        var next = next
        if let stamp { next["updatedAt"] = .string(stamp) }
        guard let row = ActivityLog.row(table: table, prev: prev, next: next, at: Self.nowISO(), id: Self.newId(), batchId: action)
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
    func write<T: SyncRecord>(_ record: T, in kp: WritableKeyPath<Snapshot, [T]>) async throws {
        guard let uid = userId else { throw ServiceError.notSignedIn }
        // "Tüm alanlar" salt okunur: yeni satır hangi alana yazılırdı? (web assertWritable)
        if isAllWorkspaces && T.table != Workspace.table { throw ServiceError.message(AllWorkspaces.readOnlyMessage) }
        let row = record.rowForWrite(updatedAt: Self.stamp(after: record.updatedAt, now: Self.nowISO()))
        let prev = Self.logRow(all[keyPath: kp].first { $0.id == record.id })
        let action = UserAction.currentOrNew()
        var kept: SupabaseService.KeptRow?
        if !isDemo {
            guard let service else { throw ServiceError.notSignedIn }
            do {
                kept = try await service.upsertRow(T.table, row, userId: uid)
                // Çevrimdışıyken kuyruğa girmiş eski sürüm artık gereksiz: sonradan
                // gönderilse "başka cihazda düzenlendi" uyarısı çıkar, kayıt satırı düşerdi
                if userId == uid, outbox?.dropSuperseded(table: T.table, by: row) == true {
                    pendingWrites = outbox?.count ?? 0
                }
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
            else { logActivity(T.table, prev: prev, next: row, action: action, stamp: kept.row.str("updatedAt")) }
            return
        }
        logActivity(T.table, prev: prev, next: row, action: action)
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
    var trips: [Trip] = []
    var paymentPlans: [PaymentPlan] = []
    var paymentOccurrences: [PaymentOccurrence] = []
    var people: [Person] = []
}

extension WidgetSnapshot {
    /// Karşılaştırma için zaman damgasız hali (değişmeyen özeti yeniden yazıp widget'ı boşuna yenilemeyelim)
    var withoutDate: WidgetSnapshot { var c = self; c.updatedAt = .distantPast; return c }
}
