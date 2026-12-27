import SwiftUI
import FinTrackCore
import FinTrackData

/// Alt sekme çubuğu (web mobil yön B, `MobileNav.tsx`): telefonda en çok
/// kullanılan dört ekran + "Menü". Menü sekme değil: soldan kayan çekmece
/// (web kenar çubuğu) açar; çekmeceden seçilen sayfa bulunulan sekmede açılır.
struct MainTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.scenePhase) private var scenePhase

    /// Açılışta sekmeler örtünün altında bir kez kuruldu mu (süreç başına bir kez)
    @State private var warmed = MainTabView.didWarm
    nonisolated(unsafe) private static var didWarm = false

    enum Tab: String, CaseIterable { case home, transactions, reports, investments, budgets }

    var body: some View {
        @Bindable var router = router
        // Çekmece artık ana sayfanın sol üstündeki düğmeyle açılır (sekme değil)
        let r = self.router
        let selection = Binding<Tab>(
            get: { r.tab },
            set: { t in
                if t == r.tab {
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
                TabStack(tab: .reports) { ReportsView() }.equatable()
                    .tabItem { Label("Raporlar", systemImage: "chart.bar.xaxis") }
                    .tag(Tab.reports)
                TabStack(tab: .investments) { InvestmentsView() }.equatable()
                    .tabItem { Label("Yatırımlar", systemImage: "chart.line.uptrend.xyaxis") }
                    .tag(Tab.investments)
                TabStack(tab: .budgets) { BudgetsTabView() }.equatable()
                    .tabItem { Label("Bütçe", systemImage: "chart.pie") }
                    .tag(Tab.budgets)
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
        .fullScreenCover(isPresented: $router.statementImport) { StatementImportView() }
        // "Paylaş → FinTrack" ile gelen dosya: uygulama öne gelince ya da açık form kapanınca
        .onChange(of: scenePhase, initial: true) { _, p in if p == .active { router.checkShares() } }
        .onChange(of: router.quickAdd || router.settingsOpen || router.searchOpen) { _, busy in
            guard !busy else { return }
            Task {
                try? await Task.sleep(for: .milliseconds(650))   // kapanış animasyonu
                router.checkShares()
            }
        }
        #if DEBUG
        // `-sharepreview`: paylaşım ekranının görünümü (eklenti simülatörde açılamıyor)
        .fullScreenCover(isPresented: .constant(ProcessInfo.processInfo.arguments.contains("-sharepreview"))) {
            ShareStatusView(phase: .ready(["Dönem içi harcamalar.pdf"], notified: true), close: {})
        }
        #endif
    }


    /// Ekran görüntüsü alan iş akışı bu dosyayı bekler: açılış perdesi kalktı, gerçek
    /// ekran çizildi. Sabit süre beklerken yavaş turlarda perde çekiliyordu.
    private func markReadyForScreenshots() {
        #if DEBUG
        guard ProcessInfo.processInfo.arguments.contains("-demo"),
              let doc = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        else { return }
        try? "ok".write(to: doc.appendingPathComponent("hazir.txt"), atomically: true, encoding: .utf8)
        #endif
    }

    /// Her sekmenin ekranı ilk gösterilişte sıfırdan kurulur (liste, grafik, yazı, cam
    /// efektleri) ve ilk geçiş yarım saniye takılıyordu. Açılışta, örtü dururken her
    /// sekme bir kez seçilip kurulur; kullanıcının ilk dokunuşu hazır ekrana gelir.
    private func prewarm() async {
        guard !Self.didWarm else { warmed = true; markReadyForScreenshots(); return }
        Self.didWarm = true
        // Veri gelmeden kurulan ekran veri gelince yeniden kurulur: önce veriyi bekle
        let start = Date()
        while model.derived == nil, Date().timeIntervalSince(start) < 4 {
            try? await Task.sleep(for: .milliseconds(50))
        }
        let original = router.tab
        PerfRecorder.shared.note("ön kurulum başladı")
        for t in [Tab.transactions, .reports, .investments, .budgets, .home] where t != original {
            router.tab = t
            try? await Task.sleep(for: .milliseconds(60))
        }
        router.tab = original
        try? await Task.sleep(for: .milliseconds(60))
        PerfRecorder.shared.note("ön kurulum bitti")
        // Kurulum animasyondan önce bittiyse yarıda kesilmesin
        await SplashClock.waitUntilDone()
        withAnimation(.easeOut(duration: 0.25)) { warmed = true }
        markReadyForScreenshots()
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
            root().pageEntrance().mainToolbar(home: tab == .home).allWorkspacesBanner().appDestinations()
        }
    }
}

/// Hızlı ekleme sayfası (yeni işlem formu) — Router'daki şablon / türle.
struct QuickAddSheet: View {
    @Environment(Router.self) private var router
    var body: some View {
        TransactionFormView(editing: nil, template: router.quickAddTemplate, initialType: router.quickAddType,
                            initialSentence: router.quickAddSentence)
    }
}

/// Ana sekmelerin ortak üst çubuğu (web `MobileTopBar.tsx`): solda çalışma alanı
/// seçici; sağda Ara, İşlem ekle (+) ve tutarları gizle. İşlem eklemenin tek yolu
/// buradaki "+" — sayfalarda ayrıca ekle düğmesi yok.
struct MainToolbar: ViewModifier {
    /// Ana sayfa: solda çekmece düğmesi ve çalışma alanı seçici; göz düğmesi yok
    var home = false
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @AppStorage("fintrack.amountsHidden") private var amountsHidden = false

    func body(content: Content) -> some View {
        @Bindable var router = router
        content.toolbar {
            if home {
                ToolbarItem(placement: .topBarLeading) { DrawerButton() }
                if !model.workspaces.isEmpty {
                    ToolbarItem(placement: .topBarLeading) { WorkspaceMenu() }
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { router.openSearch() } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Ara")
                // "Tüm alanlar" salt okunur: ekleme yok (kilit yine AppModel.write'ta)
                if !model.isAllWorkspaces { AddButton(isPresented: $router.quickAdd) }
                if !home {
                    Button { amountsHidden.toggle() } label: {
                        Image(systemName: amountsHidden ? "eye.slash" : "eye")
                            .contentTransition(.symbolEffect(.replace))
                    }
                    .accessibilityLabel(amountsHidden ? "Tutarları göster" : "Tutarları gizle")
                }
            }
        }
    }
}

/// Soldan açılan çekmecenin düğmesi; bekleyen ödeme varsa üstünde sayı rozeti
struct DrawerButton: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let badge = model.derived?.paymentBadge ?? 0
        Button {
            withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { router.menuOpen = true }
        } label: {
            Image(systemName: "line.3.horizontal")
                .overlay(alignment: .topTrailing) {
                    if badge > 0 {
                        Text("\(min(badge, 99))")
                            .font(.system(size: 12, weight: .bold).monospacedDigit())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .frame(minWidth: 17, minHeight: 17)
                            .background(Theme.expense, in: Capsule())
                            .offset(x: 10, y: -9)
                    }
                }
        }
        .accessibilityLabel(badge > 0 ? "Menü, \(badge) bekleyen ödeme" : "Menü")
    }
}

extension View {
    func mainToolbar(home: Bool = false) -> some View { modifier(MainToolbar(home: home)) }

    /// "Tüm alanlar" seçiliyken ekranın üstündeki koyu şerit (web AllWorkspacesBanner)
    func allWorkspacesBanner() -> some View { safeAreaInset(edge: .top, spacing: 0) { AllWorkspacesBanner() } }

    /// Sekmelerin ve Menü'nün gezinme hedefleri tek yerde: bir ekran hangi
    /// sekmeden açılırsa açılsın aynı sayfaya gider.
    func appDestinations() -> some View {
        self
            .navigationDestination(for: MenuPage.self) { MenuPageView(page: $0).pageAppear() }
            .navigationDestination(for: Account.self) { AccountDetailView(account: $0).pageAppear() }
            .navigationDestination(for: Debt.self) { DebtDetailView(debt: $0).pageAppear() }
            .navigationDestination(for: CardStatementsRoute.self) { CardStatementsView(accountId: $0.accountId).pageAppear() }
            .navigationDestination(for: BudgetRoute.self) { BudgetDetailView(budget: $0.budget, month: $0.month).pageAppear() }
            .navigationDestination(for: ForecastRoute.self) { _ in ForecastView().pageAppear() }
            .navigationDestination(for: CategoryReportRoute.self) { _ in CategoryReportView().pageAppear() }
            .navigationDestination(for: CategoryTxRoute.self) { CategoryTransactionsView(route: $0).pageAppear() }
            .navigationDestination(for: MonthlySummaryRoute.self) { _ in MonthlySummaryView().pageAppear() }
            .navigationDestination(for: TripRoute.self) { TripDetailView(route: $0).pageAppear() }
            .navigationDestination(for: TagRoute.self) { TagTransactionsView(route: $0).pageAppear() }
            .navigationDestination(for: DataHealthRoute.self) { _ in DataHealthView().pageAppear() }
            .navigationDestination(for: RecurringTransaction.self) { RecurringDetailView(template: $0).pageAppear() }
            .navigationDestination(for: SubscriptionKey.self) { SubscriptionDetailView(key: $0.key).pageAppear() }
            .navigationDestination(for: InvestmentAssetRoute.self) { InvestmentDetailView(asset: $0.asset).pageAppear() }
            .navigationDestination(for: InvestmentGroupRoute.self) { InvestmentGroupView(kind: $0.kind).pageAppear() }
    }
}

/// Yatırım detayı. Hedef kökte kayıtlı (iç sayfada `navigationDestination` her
/// açılışta yığını yeniden kurduruyordu — Yatırımlar ikinci açılışta ~30 sn takılıyordu).
struct InvestmentAssetRoute: Hashable {
    var asset: String
}

/// Bütçe detayı hangi ayın harcamasını göstersin. Kimlik yalnız bütçe kimliği ve
/// ay: gezinme yolu her yazılışta karşılaştırılıyor, bütçenin ham satırını (raw)
/// karşılaştırmaya gerek yok.
struct BudgetRoute: Hashable {
    var budget: Budget
    var month: MonthYear

    static func == (a: Self, b: Self) -> Bool { a.budget.id == b.budget.id && a.month == b.month }
    func hash(into h: inout Hasher) {
        h.combine(budget.id)
        h.combine(month)
    }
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
                // Birleşik, salt okunur görünüm (web "Tüm alanlar", kullanıcı seçimi D)
                if model.workspaces.count > 1 {
                    Label("Tüm alanlar", systemImage: "square.stack.3d.up").tag(AllWorkspaces.id)
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(model.isAllWorkspaces ? "Tüm alanlar"
                     : model.workspaces.first { $0.id == model.activeWorkspaceId }?.name ?? "Çalışma alanı")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .frame(maxWidth: 150, alignment: .leading)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold))
            }
            .foregroundStyle(.primary)
        }
        .accessibilityLabel("Çalışma alanı")
    }
}

/// "Tüm alanlar" şeridi: kaç alanın birleştiğini, görünümün salt okunur olduğunu
/// söyler ve önceki alana döndürür (web AllWorkspacesBanner).
struct AllWorkspacesBanner: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.isAllWorkspaces {
            HStack(spacing: 10) {
                Text("**Tüm alanlar** · \(model.workspaces.count) alan birleşik, salt okunur")
                    .font(.subheadline)
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let w = model.returnWorkspace {
                    Button { model.setActiveWorkspace(w.id) } label: {
                        Text("\(w.name) alanına dön")
                            .font(.caption.weight(.medium))
                            .lineLimit(1)
                            .padding(.horizontal, 10)
                            .frame(minHeight: 32)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.4)))
                    }
                    .foregroundStyle(.white)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(Color.black)
            .accessibilityElement(children: .combine)
        }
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
