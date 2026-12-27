import SwiftUI
import QuartzCore
import FinTrackCore

/// Menü'deki ("Tüm Sayfalar") sekme dışı sayfalar. Web `sidebar/nav.ts` grupları.
enum MenuPage: String, Hashable, CaseIterable {
    case accounts, debts, categories, tags, people
    case investments, reports, monthly, yearly, statistics, forecast
    case goals, trips, recurring, subscriptions, cardCalendar, payments
}

/// Bir sekmenin gezinme yolu. Her sekmenin kendi kalıcı nesnesi var: NavigationStack
/// bu nesneye bağlanır, Router'ın tamamına değil. Böylece bir sekmenin yolu değişince
/// yalnız o sekme güncellenir; aynı yol yeniden yazılınca hiçbir şey olmaz (eskiden
/// her çizimde yeni bir bağlama kuruluyordu, iç sayfa açılınca döngüye giriyordu).
@MainActor
@Observable
final class TabPath {
    private var stored = NavigationPath()
    var path: NavigationPath {
        get { stored }
        set { if stored != newValue { stored = newValue; PageClock.appearedAt = CACurrentMediaTime() } }
    }
    var count: Int { stored.count }
}

/// Eski Plan sekmesinin bölümleri — widget / Siri bağlantıları (fintrack://goals …) hâlâ bunları kullanır.
enum PlanSection: String, CaseIterable {
    case budgets, goals, recurring, subscriptions
}

/// Sekme, Menü ve hızlı ekleme durumu — widget bağlantıları (fintrack://…) buradan yönlenir.
@MainActor
@Observable
final class Router {
    /// Tek örnek: App Intent'ler (Siri / Kestirmeler) de buradan yönlendirir.
    static let shared = Router()

    var tab: MainTabView.Tab = Router.debugTab ?? .home {
        didSet { PageClock.appearedAt = CACurrentMediaTime() }
    }

    var quickAdd = Router.debugFlag("-quickadd") {
        didSet {
            guard !quickAdd else { return }
            quickAddTemplate = nil
            quickAddType = nil
            quickAddSentence = nil
            guard let next = nextSentence else { return }
            nextSentence = nil
            Task {
                try? await Task.sleep(for: .milliseconds(650))   // kapanış animasyonu
                addSentence(next)
            }
        }
    }
    /// Yeni işlem formu bu cümleyle dolu açılsın (Siri / Kestirmeler)
    private(set) var quickAddSentence: String? = Router.debugValue("-sentence")
    private var nextSentence: String?

    /// Siri / Kestirmeler'den gelen cümle. Yarım bir form açıksa onun kapanması beklenir.
    func addSentence(_ s: String) {
        if quickAdd { nextSentence = s; return }
        quickAddSentence = s
        quickAdd = true
    }

    /// Ekstre Yükle (sitenin okuyucusu, uygulama içinde)
    var statementImport = Router.debugFlag("-ekstre")
    /// "Paylaş → FinTrack" ile gelmiş, henüz okunmamış dosya var mı
    private(set) var hasShares = false
    private var shownShare: String?
    /// Boş hızlı ekleme hangi türle açılsın (kısayol: gelir / transfer)
    var quickAddType: TransactionType?

    /// Menü: soldan açılan çekmece (web kenar çubuğu)
    var menuOpen = false
    /// Üst çubuktaki "Ara": sayfa, hesap, kategori ve işlem araması
    var searchOpen = false
    /// Ayarlar sayfası (çekmecenin altından)
    var settingsOpen = Router.debugFlag("-settings")
    /// Her sekmenin kendi gezinme yolu — çekmeceden açılan sayfa bulunulan sekmenin üstüne gelir
    let stacks: [MainTabView.Tab: TabPath] = Dictionary(
        uniqueKeysWithValues: MainTabView.Tab.allCases.map { ($0, TabPath()) })
    /// Çekmecede vurgulanan sayfa (sekme kökündeyken nil)
    private(set) var activePage: MenuPage?
    /// Menü aramasından "İşlemlerde ara": İşlemler sekmesi bu metinle açılır
    var transactionQuery: String?

    init() {
        #if DEBUG
        // `-page accounts`, `-plan recurring`: Menü'deki bir sayfayı aç (simülatör ekran doğrulaması)
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-page"), i + 1 < args.count, let p = MenuPage(rawValue: args[i + 1]) {
            openPage(p)
        } else if let i = args.firstIndex(of: "-plan"), i + 1 < args.count, let s = PlanSection(rawValue: args[i + 1]) {
            openPlan(s)
        }
        // `-catreport`: Raporlar > Kategori raporu (ekran görüntüsü doğrulaması)
        if args.contains("-catreport") {
            select(.reports)
            stacks[.reports]?.path.append(CategoryReportRoute())
        }
        // `-cattx <kategori id>`: Raporlar > Kategori raporu > kategorinin işlemleri (tüm zamanlar)
        if let i = args.firstIndex(of: "-cattx"), i + 1 < args.count {
            select(.reports)
            stacks[.reports]?.path.append(CategoryReportRoute())
            stacks[.reports]?.path.append(CategoryTxRoute(title: "Kategori", categoryIds: [args[i + 1]], uncategorized: false,
                                                          from: "2000-01-01", to: "2100-12-31", type: .expense))
        }
        // `-trip <seyahat kimliği>`: Seyahatler > detay
        if let i = args.firstIndex(of: "-trip"), i + 1 < args.count { push(TripRoute(id: args[i + 1])) }
        // `-datahealth`: Ana sayfa > Veri sağlığı
        if args.contains("-datahealth") { stacks[.home]?.path.append(DataHealthRoute()) }
        if args.contains("-menu") { menuOpen = true }
        if args.contains("-searchsheet") { searchOpen = true }
        #endif
    }

    /// Bulunulan sekmenin gezinme derinliği
    var depth: Int { stacks[tab]?.count ?? 0 }

    /// Bulunulan sekmenin yığınına bir sayfa ekler
    func push<V: Hashable>(_ v: V) {
        if v as? MenuPage == .investments { select(.investments); return }
        if v as? MenuPage == .reports { select(.reports); return }
        stacks[tab]?.path.append(v)
    }

    /// Çekmecedeki bir sayfayı bulunulan sekmede açar (yığın o sayfayla başlar).
    func openPage(_ p: MenuPage) {
        // Yatırımlar artık alt sekme: sayfa olarak değil, sekmesine geçilir
        if p == .investments { select(.investments); return }
        if p == .reports { select(.reports); return }
        var path = NavigationPath()
        path.append(p)
        stacks[tab]?.path = path
        activePage = p
        menuOpen = false
        searchOpen = false
    }

    /// Çekmecede hangi öğe seçili görünsün
    var highlighted: MenuPage? { depth == 0 ? nil : activePage }

    /// Sekmeye geç (çekmece kapanır, sekme köküne döner).
    func select(_ t: MainTabView.Tab) {
        menuOpen = false
        searchOpen = false
        stacks[t]?.path = NavigationPath()
        activePage = nil
        tab = t
    }

    func refreshShares() { hasShares = ShareInbox.shared.pendingId() != nil }

    /// Bekleyen paylaşım varsa Ekstre Yükle açılır. Açık bir form (yarım işlem) varsa
    /// kapanması beklenir; aynı dosya için bir kez açılır, kapatılırsa Menü'den açılır.
    func checkShares() {
        let id = ShareInbox.shared.pendingId()
        hasShares = id != nil
        guard let id, id != shownShare, !quickAdd, !settingsOpen, !searchOpen else { return }
        shownShare = id
        menuOpen = false
        statementImport = true
    }

    func openStatementImport() {
        menuOpen = false
        // Arama penceresi kapanmadan yenisi açılamaz
        let wait = searchOpen
        searchOpen = false
        statementImport = false
        Task {
            try? await Task.sleep(for: .milliseconds(wait ? 650 : 30))
            statementImport = true
        }
    }

    func openSearch() {
        menuOpen = false
        searchOpen = true
    }

    /// İşlemler sekmesi "Yalnız onay bekleyenler" süzgeciyle açılsın
    var transactionPendingOnly = false

    func showPendingTransactions() {
        transactionPendingOnly = true
        select(.transactions)
    }

    func searchTransactions(_ q: String) {
        transactionQuery = q
        select(.transactions)
    }

    func openPlan(_ s: PlanSection) {
        switch s {
        case .budgets: select(.budgets)
        case .goals: openPage(.goals)
        case .recurring: openPage(.recurring)
        case .subscriptions: openPage(.subscriptions)
        }
    }

    /// Hızlı ekleme bir işlemin kopyasıyla açılacaksa doldurulmuş taslak.
    var quickAddTemplate: TransactionDraft?

    /// Kart ödemesi: bankadan karta transfer, tutar ekstre kalanı.
    func payCard(_ card: Account, amount: Double, from accountId: String?) {
        var d = TransactionDraft()
        d.type = .transfer
        d.accountId = accountId
        d.toAccountId = card.id
        d.amountText = amount > 0 ? Fmt.amountInput(amount) : ""
        d.description = "Kredi Kartı Ödemesi"
        quickAddTemplate = d
        quickAdd = true
    }

    /// Var olan işlemin kopyası: aynı alanlar, bugünün tarihi.
    func duplicate(_ t: Transaction) {
        var d = TransactionDraft(editing: t)
        d.date = Date()
        quickAddTemplate = d
        quickAdd = true
    }

    /// fintrack://add · fintrack://budgets · fintrack://summary
    func open(_ url: URL) {
        guard url.scheme == "fintrack" else { return }
        switch url.host {
        case "add":
            let type = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "type" }?.value.flatMap(TransactionType.init(rawValue:))
            // Açık form varsa üstüne yenisi açılmaz
            if !quickAdd { quickAddType = type; quickAdd = true }
        case "ekstre": checkShares()
        case "budgets": openPlan(.budgets)
        case "goals": openPlan(.goals)
        case "recurring": openPlan(.recurring)
        case "subscriptions": openPlan(.subscriptions)
        case "payments": openPage(.payments)
        case "investments": select(.investments)
        case "reports": select(.reports)
        case "accounts": openPage(.accounts)
        case "transactions": select(.transactions)
        default: select(.home)
        }
    }

    // DEBUG: `-tab transactions`, `-quickadd` (simülatör ekran doğrulaması)
    private static var debugTab: MainTabView.Tab? {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-tab"), i + 1 < args.count { return MainTabView.Tab(rawValue: args[i + 1]) }
        #endif
        return nil
    }

    /// `-sentence Migros_250`: değer isteyen ekran doğrulama bayrağı (boşluk yerine alt çizgi)
    private static func debugValue(_ a: String) -> String? {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: a), i + 1 < args.count { return args[i + 1].replacingOccurrences(of: "_", with: " ") }
        #endif
        return nil
    }

    private static func debugFlag(_ a: String) -> Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains(a)
        #else
        return false
        #endif
    }
}
