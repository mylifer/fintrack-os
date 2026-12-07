import SwiftUI
import FinTrackCore
import FinTrackData

/// Alt sekme çubuğu (web mobil yön B, `MobileNav.tsx`): telefonda en çok
/// kullanılan dört ekran + "Menü". Menü sekme değil, alttan açılan "Tüm Sayfalar".
struct MainTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    enum Tab: String { case home, transactions, budgets, payments, menu }

    var body: some View {
        @Bindable var router = router
        // Menü sekmesi seçilmez: dokununca sayfa açılır, bulunulan sekme kalır
        let r = self.router
        let selection = Binding<Tab>(
            get: { r.tab },
            set: { t in
                if t == .menu { r.menuOpen = true } else { r.tab = t }
            })
        TabView(selection: selection) {
            NavigationStack { HomeView().mainToolbar().appDestinations() }
                .tabItem { Label("Ana Sayfa", systemImage: "house") }
                .tag(Tab.home)
            NavigationStack { TransactionsView().mainToolbar().appDestinations() }
                .tabItem { Label("İşlemler", systemImage: "list.bullet.rectangle") }
                .tag(Tab.transactions)
            NavigationStack { BudgetsTabView().mainToolbar().appDestinations() }
                .tabItem { Label("Bütçe", systemImage: "chart.pie") }
                .tag(Tab.budgets)
            NavigationStack { PaymentsView().mainToolbar().appDestinations() }
                .tabItem { Label("Ödemeler", systemImage: "calendar.badge.checkmark") }
                .badge(model.derived?.paymentBadge ?? 0)
                .tag(Tab.payments)
            Color.clear
                .tabItem { Label("Menü", systemImage: "square.grid.2x2") }
                .tag(Tab.menu)
        }
        .sheet(isPresented: $router.menuOpen) {
            MenuView()
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        // Menü açıkken hızlı ekleme Menü'nün üstünde açılır (MenuView); burada değil
        .sheet(isPresented: Binding(get: { r.quickAdd && !r.menuOpen },
                                    set: { r.quickAdd = $0 })) {
            QuickAddSheet()
        }
    }
}

/// Hızlı ekleme sayfası (yeni işlem formu) — Router'daki şablon / türle.
struct QuickAddSheet: View {
    @Environment(Router.self) private var router
    var body: some View {
        TransactionFormView(editing: nil, template: router.quickAddTemplate, initialType: router.quickAddType)
    }
}

/// Ana sekmelerin ortak üst çubuğu (web `MobileTopBar.tsx`): solda çalışma alanı
/// seçici; sağda Ara, İşlem ekle (+) ve tutarları gizle. İşlem eklemenin tek yolu
/// buradaki "+" — sayfalarda ayrıca ekle düğmesi yok.
struct MainToolbar: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @AppStorage("fintrack.amountsHidden") private var amountsHidden = false

    func body(content: Content) -> some View {
        @Bindable var router = router
        content.toolbar {
            if model.workspaces.count > 1 {
                ToolbarItem(placement: .topBarLeading) { WorkspaceMenu() }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { router.openSearch() } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Ara")
                AddButton(isPresented: $router.quickAdd)
                Button { amountsHidden.toggle() } label: {
                    Image(systemName: amountsHidden ? "eye.slash" : "eye")
                }
                .accessibilityLabel(amountsHidden ? "Tutarları göster" : "Tutarları gizle")
            }
        }
    }
}

extension View {
    func mainToolbar() -> some View { modifier(MainToolbar()) }

    /// Sekmelerin ve Menü'nün gezinme hedefleri tek yerde: bir ekran hangi
    /// sekmeden açılırsa açılsın aynı sayfaya gider.
    func appDestinations() -> some View {
        self
            .navigationDestination(for: MenuPage.self) { MenuPageView(page: $0) }
            .navigationDestination(for: Account.self) { AccountDetailView(account: $0) }
            .navigationDestination(for: Debt.self) { DebtDetailView(debt: $0) }
            .navigationDestination(for: CardStatementsRoute.self) { CardStatementsView(accountId: $0.accountId) }
            .navigationDestination(for: BudgetRoute.self) { BudgetDetailView(budget: $0.budget, month: $0.month) }
            .navigationDestination(for: ForecastRoute.self) { _ in ForecastView() }
            .navigationDestination(for: CategoryReportRoute.self) { _ in CategoryReportView() }
            .navigationDestination(for: CategoryTxRoute.self) { CategoryTransactionsView(route: $0) }
            .navigationDestination(for: MonthlySummaryRoute.self) { _ in MonthlySummaryView() }
            .navigationDestination(for: TagRoute.self) { TagTransactionsView(route: $0) }
            .navigationDestination(for: RecurringTransaction.self) { RecurringDetailView(template: $0) }
            .navigationDestination(for: SubscriptionKey.self) { SubscriptionDetailView(key: $0.key) }
    }
}

/// Bütçe detayı hangi ayın harcamasını göstersin
struct BudgetRoute: Hashable {
    var budget: Budget
    var month: MonthYear
}

/// Üst çubukta çalışma alanı seçici (birden çok alan varsa).
struct WorkspaceMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            Picker("Çalışma alanı", selection: Binding(
                get: { model.activeWorkspaceId ?? "" },
                set: { model.setActiveWorkspace($0) }
            )) {
                ForEach(model.workspaces) { Text($0.name).tag($0.id) }
            }
        } label: {
            HStack(spacing: 4) {
                Text(model.workspaces.first { $0.id == model.activeWorkspaceId }?.name ?? "Çalışma alanı")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold))
            }
            .foregroundStyle(.primary)
        }
        .accessibilityLabel("Çalışma alanı")
    }
}

/// Üst çubuktaki "+" — hızlı ekleme.
struct AddButton: View {
    @Binding var isPresented: Bool
    var body: some View {
        Button { isPresented = true } label: {
            Image(systemName: "plus")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.onAccent)
                .frame(width: 32, height: 32)
                .background(Theme.accent, in: Circle())
        }
        .accessibilityLabel("İşlem ekle")
    }
}

/// Bağlantı / eşitleme durumu şeridi: hata ya da gönderilmeyi bekleyen değişiklikler.
struct SyncErrorBanner: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        if let e = model.lastError {
            banner(icon: "wifi.exclamationmark",
                   text: model.pendingWrites > 0 ? "\(e) \(model.pendingWrites) değişiklik gönderilmeyi bekliyor." : e,
                   color: Theme.warning)
        } else if model.pendingWrites > 0 {
            banner(icon: "icloud.and.arrow.up",
                   text: "\(model.pendingWrites) değişiklik bağlantı gelince gönderilecek.",
                   color: Theme.planned)
        }
    }

    private func banner(icon: String, text: String, color: Color) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
            Text(text).font(.footnote)
            Spacer()
            if model.isRefreshing {
                ProgressView().controlSize(.small)
            } else {
                Button("Tekrar dene") { Task { await model.refresh() } }.font(.footnote.bold())
            }
        }
        .padding(12)
        .background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}
