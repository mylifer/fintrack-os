import SwiftUI
import FinTrackCore
import FinTrackData

/// Alt sekme çubuğu (web mobil yön B, `MobileNav.tsx`): telefonda en çok
/// kullanılan dört ekran + "Menü". Menü sekme değil: soldan kayan çekmece
/// (web kenar çubuğu) açar; çekmeceden seçilen sayfa bulunulan sekmede açılır.
struct MainTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    /// Açılışta sekmeler örtünün altında bir kez kuruldu mu (süreç başına bir kez)
    @State private var warmed = MainTabView.didWarm
    nonisolated(unsafe) private static var didWarm = false

    enum Tab: String, CaseIterable { case home, transactions, budgets, investments, menu }

    var body: some View {
        @Bindable var router = router
        // Menü sekmesi çekmeceyi açar; açıkken sekme çubuğunda Menü seçili görünür,
        // kapanınca bulunulan sekmeye döner. `tab` hep gerçek sekmedir (sayfalar onda açılır).
        let r = self.router
        let selection = Binding<Tab>(
            get: { r.menuOpen ? .menu : r.tab },
            set: { t in
                if t == .menu {
                    withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { r.menuOpen = true }
                } else if r.menuOpen {
                    // Çekmece açıkken bir sekmeye dokunuldu: çekmece kapanır, o sekmeye geçilir
                    withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { r.menuOpen = false }
                    r.tab = t
                } else if t == r.tab {
                    // Aynı sekmeye yeniden dokununca köke dön (iOS alışkanlığı)
                    r.select(t)
                } else {
                    r.tab = t
                }
            })
        ZStack(alignment: .leading) {
            TabView(selection: selection) {
                // Her sekme ayrı ve eşitlenebilir: sekme değişince MainTabView yeniden çizilir,
                // ama diğer sekmelerin ekranları baştan değerlendirilmez (eskiden her geçişte
                // dört sekmenin gövdesi de çalışıyor, İşlemler listesi baştan süzülüyordu)
                TabStack(tab: .home) { HomeView() }.equatable()
                    .tabItem { Label("Ana Sayfa", systemImage: "house") }
                    .tag(Tab.home)
                TabStack(tab: .transactions) { TransactionsView() }.equatable()
                    .tabItem { Label("İşlemler", systemImage: "list.bullet.rectangle") }
                    .tag(Tab.transactions)
                TabStack(tab: .budgets) { BudgetsTabView() }.equatable()
                    .tabItem { Label("Bütçe", systemImage: "chart.pie") }
                    .tag(Tab.budgets)
                TabStack(tab: .investments) { InvestmentsView() }.equatable()
                    .tabItem { Label("Yatırımlar", systemImage: "chart.line.uptrend.xyaxis") }
                    .tag(Tab.investments)
                // Çekmecenin arkasında görünen düz zemin
                Theme.background.ignoresSafeArea()
                    .tabItem { Label("Menü", systemImage: "line.3.horizontal") }
                    // Ödeme Takibi Menü'de: bekleyen ödeme sayısı burada görünür
                    .badge(model.derived?.paymentBadge ?? 0)
                    .tag(Tab.menu)
            }
            MenuDrawer()
            // Açılış örtüsü: altında sekmeler bir kez kurulur, sonra kalkar
            if !warmed {
                SplashView()
                    .transition(.opacity)
                    .zIndex(10)
            }
        }
        .sensoryFeedback(.selection, trigger: router.tab) { _, _ in warmed }
        .task { await prewarm() }
        .onChange(of: router.tab) { _, t in PerfRecorder.shared.mark("sekme \(t.rawValue)") }
        .onChange(of: router.depth) { old, new in PerfRecorder.shared.mark(new > old ? "sayfa aç" : "geri") }
        .onChange(of: router.menuOpen) { _, open in PerfRecorder.shared.mark(open ? "menü aç" : "menü kapat") }
        // Liste satırlarının marka/logo eşleştirmesini arka planda önceden yap: İşlemler'e
        // ilk geçişte her satır için düzenli ifade taraması ana akışı bekletmesin
        .task { await LogoCache.shared.preload() }
        .task(id: model.dataVersion) {
            let texts = Array(Set(model.transactions.prefix(4000).map(\.description) + model.people.map(\.name)))
            await Task.detached(priority: .utility) {
                for s in texts {
                    _ = Logos.brandDomain(s)
                    _ = Subscriptions.brand(forDescription: s)
                }
            }.value
        }
        #if DEBUG
        .task {
            // `-openafter <sayfa>` / `-pushafter <sayfa>`: açılıştan sonra sayfayı Menü'deki
            // (openPage) ya da ana sayfa bağlantısındaki (push) yoldan aç — ekran görüntüsüyle
            // gezinmenin çalıştığı denetlenir
            let args = ProcessInfo.processInfo.arguments
            for flag in ["-openafter", "-pushafter"] {
                guard let i = args.firstIndex(of: flag), i + 1 < args.count,
                      let p = MenuPage(rawValue: args[i + 1]) else { continue }
                try? await Task.sleep(for: .seconds(2))
                if flag == "-openafter" { router.openPage(p) } else { router.push(p) }
            }
        }
        .task {
            guard PerfProbe.enabled else { return }
            await PerfProbe().run(router: router, model: model)
        }
        #endif
        .sheet(isPresented: $router.searchOpen) { SearchSheet() }
        .sheet(isPresented: $router.settingsOpen) { SettingsView() }
        .sheet(isPresented: $router.quickAdd) { QuickAddSheet() }
    }


    /// Her sekmenin ekranı ilk gösterilişte sıfırdan kurulur (liste, grafik, yazı, cam
    /// efektleri) ve ilk geçiş yarım saniye takılıyordu. Açılışta, örtü dururken her
    /// sekme bir kez seçilip kurulur; kullanıcının ilk dokunuşu hazır ekrana gelir.
    private func prewarm() async {
        guard !Self.didWarm else { warmed = true; return }
        Self.didWarm = true
        // Veri gelmeden kurulan ekran veri gelince yeniden kurulur: önce veriyi bekle
        let start = Date()
        while model.derived == nil, Date().timeIntervalSince(start) < 4 {
            try? await Task.sleep(for: .milliseconds(50))
        }
        let original = router.tab
        PerfRecorder.shared.note("ön kurulum başladı")
        for t in [Tab.transactions, .budgets, .investments, .home] where t != original {
            router.tab = t
            try? await Task.sleep(for: .milliseconds(60))
        }
        router.tab = original
        try? await Task.sleep(for: .milliseconds(60))
        PerfRecorder.shared.note("ön kurulum bitti")
        withAnimation(.easeOut(duration: 0.25)) { warmed = true }
    }
}

/// Bir sekmenin gezinme yığını. Eşitliği yalnız sekmeye bakar: üst görünüm (sekme
/// çubuğu) yeniden çizilince bu sekme atlanır; kendi okuduğu veri (gezinme yolu,
/// ekranın gözlediği model alanları) değişince yine kendisi güncellenir.
private struct TabStack<Root: View>: View, Equatable {
    let tab: MainTabView.Tab
    @ViewBuilder let root: () -> Root
    @Environment(Router.self) private var router

    nonisolated static func == (a: Self, b: Self) -> Bool { a.tab == b.tab }

    var body: some View {
        // Sekmenin kendi kalıcı yol nesnesine bağlanır: bağlama her çizimde aynı,
        // gövde yolun içeriğini okumaz. Aynı yol yeniden yazılmaz (TabPath).
        @Bindable var stack = router.stacks[tab]!
        NavigationStack(path: $stack.path) {
            root().mainToolbar().appDestinations()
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
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { router.openSearch() } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Ara")
                AddButton(isPresented: $router.quickAdd)
                Button { amountsHidden.toggle() } label: {
                    Image(systemName: amountsHidden ? "eye.slash" : "eye")
                        .contentTransition(.symbolEffect(.replace))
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
            .navigationDestination(for: InvestmentAssetRoute.self) { InvestmentDetailView(asset: $0.asset) }
    }
}

/// Yatırım detayı. Hedef kökte kayıtlı (iç sayfada `navigationDestination` her
/// açılışta yığını yeniden kurduruyordu — Yatırımlar ikinci açılışta ~30 sn takılıyordu).
struct InvestmentAssetRoute: Hashable {
    var asset: String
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
        .padding(14)
        .background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .transition(.move(edge: .top).combined(with: .opacity))
        .accessibilityElement(children: .combine)
    }
}
