import SwiftUI
import FinTrackCore

/// Menü'deki ("Tüm Sayfalar") sekme dışı sayfalar. Web `sidebar/nav.ts` grupları.
enum MenuPage: String, Hashable, CaseIterable {
    case accounts, debts, categories, tags, people
    case investments, reports, monthly, statistics, forecast
    case goals, recurring, subscriptions, cardCalendar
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

    var tab: MainTabView.Tab = Router.debugTab ?? .home
    var quickAdd = Router.debugFlag("-quickadd") {
        didSet { if !quickAdd { quickAddTemplate = nil; quickAddType = nil } }
    }
    /// Boş hızlı ekleme hangi türle açılsın (kısayol: gelir / transfer)
    var quickAddType: TransactionType?

    /// Menü ("Tüm Sayfalar") alttan açılan sayfası ve içindeki gezinme yolu
    var menuOpen = false {
        didSet { if !menuOpen { menuPath = NavigationPath(); menuSearch = false } }
    }
    var menuPath = NavigationPath()
    /// Üst çubuktaki "Ara": Menü arama alanı odakta açılır
    var menuSearch = false
    /// Menü aramasından "İşlemlerde ara": İşlemler sekmesi bu metinle açılır
    var transactionQuery: String?

    init() {
        #if DEBUG
        // `-page accounts`, `-plan recurring`: Menü'deki bir sayfayı aç (simülatör ekran doğrulaması)
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-page"), i + 1 < args.count, let p = MenuPage(rawValue: args[i + 1]) {
            menuPath.append(p)
            menuOpen = true
        } else if let i = args.firstIndex(of: "-plan"), i + 1 < args.count, let s = PlanSection(rawValue: args[i + 1]) {
            openPlan(s)
        } else if args.contains("-settings") || args.contains("-menu") {
            menuOpen = true
        }
        #endif
    }

    /// Menü'yü belirli bir sayfada açar.
    func openPage(_ p: MenuPage) {
        var path = NavigationPath()
        path.append(p)
        menuOpen = true
        menuPath = path
    }

    /// Sekmeye geç (Menü açıksa kapanır).
    func select(_ t: MainTabView.Tab) {
        menuOpen = false
        tab = t
    }

    func openSearch() {
        menuOpen = true
        menuSearch = true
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
        case "budgets": openPlan(.budgets)
        case "goals": openPlan(.goals)
        case "recurring": openPlan(.recurring)
        case "subscriptions": openPlan(.subscriptions)
        case "payments": select(.payments)
        case "investments": openPage(.investments)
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

    private static func debugFlag(_ a: String) -> Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains(a)
        #else
        return false
        #endif
    }
}
