import SwiftUI
import FinTrackCore
import FinTrackData

/// Çekmece ve aramada kullanılan sayfa listesi (web `sidebar/nav.ts` NAV_GROUPS).
enum MenuTarget: Hashable {
    case tab(MainTabView.Tab)
    case page(MenuPage)
    case settings
    case statementImport
}

struct MenuItem: Identifiable {
    var label: String
    var icon: String
    var target: MenuTarget
    var badge: Int = 0
    var danger = false
    var id: String { label }
}

struct MenuGroup: Identifiable {
    var title: String
    var items: [MenuItem]
    var id: String { title }
}

@MainActor
enum MenuCatalog {
    static func groups(_ model: AppModel) -> [MenuGroup] {
        [
            MenuGroup(title: "Genel", items: [
                MenuItem(label: "Ana Sayfa", icon: "house", target: .tab(.home)),
                MenuItem(label: "Hesaplar", icon: "building.columns", target: .page(.accounts)),
                MenuItem(label: "İşlemler", icon: "list.bullet.rectangle", target: .tab(.transactions)),
                MenuItem(label: "Ekstre Yükle", icon: "square.and.arrow.down.on.square", target: .statementImport,
                         badge: Router.shared.hasShares ? 1 : 0),
                MenuItem(label: "Kategoriler", icon: "square.grid.2x2", target: .page(.categories)),
                MenuItem(label: "Etiketler", icon: "tag", target: .page(.tags)),
                MenuItem(label: "Kişiler", icon: "person.2", target: .page(.people)),
            ]),
            MenuGroup(title: "Analiz", items: [
                MenuItem(label: "Yatırımlar", icon: "chart.line.uptrend.xyaxis", target: .tab(.investments)),
                MenuItem(label: "Raporlar", icon: "chart.bar.xaxis", target: .tab(.reports)),
                MenuItem(label: "Aylık Özet", icon: "calendar", target: .page(.monthly)),
                MenuItem(label: "Yıl Özeti", icon: "calendar.badge.checkmark", target: .page(.yearly)),
                MenuItem(label: "İstatistikler", icon: "chart.bar.xaxis", target: .page(.statistics)),
                MenuItem(label: "Tahmin", icon: "waveform.path.ecg", target: .page(.forecast)),
            ]),
            MenuGroup(title: "Planlama", items: [
                MenuItem(label: "Bütçeler", icon: "chart.pie.fill", target: .tab(.budgets)),
                MenuItem(label: "Hedefler", icon: "target", target: .page(.goals)),
                MenuItem(label: "Seyahatler", icon: "airplane", target: .page(.trips)),
                MenuItem(label: "Borçlar", icon: "arrow.left.arrow.right", target: .page(.debts)),
                MenuItem(label: "Ödeme Takibi", icon: "calendar.badge.checkmark", target: .page(.payments),
                         badge: model.derived?.paymentBadge ?? 0, danger: true),
                MenuItem(label: "Kart Takvimi", icon: "creditcard", target: .page(.cardCalendar)),
                MenuItem(label: "Tekrarlayan", icon: "arrow.triangle.2.circlepath", target: .page(.recurring),
                         badge: model.dueRecurring.count),
                MenuItem(label: "Abonelikler", icon: "repeat", target: .page(.subscriptions)),
            ]),
        ]
    }

    static let settings = MenuItem(label: "Ayarlar", icon: "gearshape", target: .settings)

    static func open(_ item: MenuItem, _ router: Router) {
        switch item.target {
        case .tab(let t): router.select(t)
        case .page(let p): router.openPage(p)
        case .settings:
            router.menuOpen = false
            router.searchOpen = false
            router.settingsOpen = true
        case .statementImport: router.openStatementImport()
        }
    }
}

/// Menü çekmecesi (web kenar çubuğu): soldan kayar, arkası kararır. Üstte marka
/// ve çalışma alanı, altında arama, gruplu sayfa listesi (bulunulan sayfa
/// vurgulu), en altta Ayarlar. Sola kaydırmak ya da karartmaya dokunmak kapatır.
struct MenuDrawer: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @AppStorage("fintrack.amountsHidden") private var amountsHidden = false
    @State private var drag: CGFloat = 0

    private let spring = Animation.spring(response: 0.38, dampingFraction: 0.86)

    var body: some View {
        GeometryReader { geo in
            let width = min(geo.size.width * 0.84, 340)
            ZStack(alignment: .leading) {
                if router.menuOpen {
                    Color.black.opacity(0.35 * Double(1 - min(1, -drag / width)))
                        .ignoresSafeArea()
                        .onTapGesture { close() }
                        .accessibilityLabel("Menüyü kapat")
                        .accessibilityAddTraits(.isButton)
                        .transition(.opacity)
                    panel(top: geo.safeAreaInsets.top, bottom: geo.safeAreaInsets.bottom)
                        .frame(width: width)
                        .offset(x: min(0, drag))
                        .gesture(
                            DragGesture(minimumDistance: 12)
                                .onChanged { drag = min(0, $0.translation.width) }
                                .onEnded { v in
                                    if v.translation.width < -width * 0.3 || v.predictedEndTranslation.width < -width * 0.6 {
                                        close()
                                    } else {
                                        withAnimation(spring) { drag = 0 }
                                    }
                                }
                        )
                        .transition(.move(edge: .leading))
                        .ignoresSafeArea()
                }
            }
            .animation(spring, value: router.menuOpen)
        }
        .allowsHitTesting(router.menuOpen)
        .onChange(of: router.menuOpen) { _, open in if open { drag = 0 } }
        .sensoryFeedback(.impact(weight: .light), trigger: router.menuOpen)
    }

    private func close() {
        withAnimation(spring) { router.menuOpen = false }
    }

    private func panel(top: CGFloat, bottom: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header.padding(.top, top + 12)
            searchButton.padding(.horizontal, 12).padding(.top, 14).padding(.bottom, 6)
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(MenuCatalog.groups(model)) { g in
                        Text(g.title)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 12)
                            .padding(.top, 14)
                            .padding(.bottom, 4)
                        ForEach(g.items) { row($0) }
                    }
                }
                .padding(.horizontal, 8)
                .padding(.bottom, 12)
            }
            .scrollIndicators(.hidden)
            Divider()
            VStack(spacing: 2) {
                row(MenuCatalog.settings)
                Button {
                    amountsHidden.toggle()
                } label: {
                    rowLabel(icon: amountsHidden ? "eye.slash" : "eye",
                             label: amountsHidden ? "Tutarları göster" : "Tutarları gizle", active: false)
                }
                .buttonStyle(DrawerRowStyle())
                if let email = model.email {
                    Text(email)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .padding(.horizontal, 12)
                        .padding(.top, 6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 8)
            .padding(.top, 8)
            .padding(.bottom, bottom + 12)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Theme.card)
        .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: 24, topTrailingRadius: 24, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 24, x: 6)
    }

    private var header: some View {
        HStack(spacing: 10) {
            BrandMark(size: 34)
            VStack(alignment: .leading, spacing: 1) {
                Text("FinTrack").font(.headline)
                if model.workspaces.count > 1 {
                    WorkspaceMenu()
                } else if let w = model.workspaces.first {
                    Text(w.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            Button { close() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 32, height: 32)
                    .background(Theme.muted, in: Circle())
            }
            .accessibilityLabel("Kapat")
        }
        .padding(.horizontal, 16)
    }

    private var searchButton: some View {
        Button { router.openSearch() } label: {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                Text("Ara…").foregroundStyle(.secondary)
                Spacer()
            }
            .font(.subheadline)
            .padding(.horizontal, 12)
            .frame(height: 40)
            .background(Theme.muted, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ara")
    }

    private func isActive(_ item: MenuItem) -> Bool {
        switch item.target {
        case .tab(let t): router.highlighted == nil && router.tab == t
        case .page(let p): router.highlighted == p
        case .settings, .statementImport: false
        }
    }

    private func row(_ item: MenuItem) -> some View {
        Button { MenuCatalog.open(item, router) } label: {
            HStack(spacing: 0) {
                rowLabel(icon: item.icon, label: item.label, active: isActive(item))
                if item.badge > 0 {
                    let color = item.danger ? Theme.expense : Theme.warning
                    Text("\(item.badge)")
                        .font(.caption.bold().monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(color, in: Capsule())
                        .padding(.trailing, 12)
                }
            }
            .background(isActive(item) ? Theme.muted : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(DrawerRowStyle())
        .accessibilityAddTraits(isActive(item) ? .isSelected : [])
    }

    private func rowLabel(icon: String, label: String, active: Bool) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 17, weight: active ? .semibold : .regular))
                .foregroundStyle(active ? Theme.accent : .secondary)
                .frame(width: 24)
            Text(label)
                .font(.subheadline.weight(active ? .semibold : .medium))
                .foregroundStyle(.primary)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
}

/// Çekmece satırı: basılıyken hafif koyulaşır
private struct DrawerRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Theme.muted.opacity(0.7) : .clear,
                        in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Arama (web komut paleti): sayfalar, hesaplar, kategoriler, kişiler ve işlemler.
struct SearchSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var searching = true

    private static let tr = Locale(identifier: "tr_TR")
    private func hit(_ s: String, _ q: String) -> Bool {
        s.range(of: q, options: [.caseInsensitive, .diacriticInsensitive], locale: Self.tr) != nil
    }

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        NavigationStack {
            List {
                if q.isEmpty {
                    Section("Sayfalar") {
                        ForEach(MenuCatalog.groups(model).flatMap(\.items)) { pageRow($0) }
                        pageRow(MenuCatalog.settings)
                    }
                } else {
                    results(q)
                }
            }
            .homeList()
            .scrollDismissesKeyboard(.immediately)
            .searchable(text: $query, isPresented: $searching,
                        placement: .navigationBarDrawer(displayMode: .always),
                        prompt: "Sayfa, hesap, kategori, işlem…")
            .navigationTitle("Ara")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                #if DEBUG
                let args = ProcessInfo.processInfo.arguments
                if query.isEmpty, let i = args.firstIndex(of: "-q"), i + 1 < args.count { query = args[i + 1] }
                #endif
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Kapat")
                }
            }
        }
    }

    @ViewBuilder private func results(_ q: String) -> some View {
        let pages = (MenuCatalog.groups(model).flatMap(\.items) + [MenuCatalog.settings]).filter { hit($0.label, q) }
        let accounts = model.activeAccounts.filter { hit($0.name, q) }.prefix(6)
        let categories = model.categories.filter { hit($0.name, q) }.prefix(6)
        let people = model.people.filter { !$0.isArchived && hit($0.name, q) }.prefix(6)
        let match = TxSearch.matcher(q, categories: model.categories, accounts: model.accounts, people: model.people)
        let txs = Array(model.transactions.lazy.filter(match).prefix(8))

        if !pages.isEmpty {
            Section("Sayfalar") { ForEach(pages) { pageRow($0) } }
        }
        if !accounts.isEmpty {
            Section("Hesaplar") {
                ForEach(Array(accounts)) { a in
                    Button {
                        router.searchOpen = false
                        router.push(a)
                    } label: {
                        HStack(spacing: 12) {
                            AccountAvatar(account: a, size: 30)
                            Text(a.name).foregroundStyle(.primary)
                            Spacer()
                            Text(Fmt.currency(model.balances[a.id] ?? a.initialBalance, a.currency))
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        if !categories.isEmpty {
            Section("Kategoriler") {
                ForEach(Array(categories)) { c in
                    Button { router.searchTransactions(c.name) } label: {
                        HStack(spacing: 12) {
                            let i = Icons.category(c.icon)
                            IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color), size: 30)
                            Text(c.name).foregroundStyle(.primary)
                        }
                    }
                }
            }
        }
        if !people.isEmpty {
            Section("Kişiler") {
                ForEach(Array(people)) { p in
                    Button { router.searchTransactions(p.name) } label: {
                        HStack(spacing: 12) {
                            LogoTile(domain: Logos.personDomain(name: p.name, url: p.url), size: 30) {
                                MonogramTile(name: p.name, color: .secondary, size: 30)
                            }
                            Text(p.name).foregroundStyle(.primary)
                        }
                    }
                }
            }
        }
        Section("İşlemler") {
            ForEach(txs) { t in
                Button { router.searchTransactions(q) } label: { TransactionRow(t: t) }
                    .buttonStyle(.plain)
            }
            Button { router.searchTransactions(q) } label: {
                Label("Tüm sonuçları İşlemler'de gör", systemImage: "magnifyingglass")
            }
        }
    }

    private func pageRow(_ item: MenuItem) -> some View {
        Button { MenuCatalog.open(item, router) } label: {
            HStack(spacing: 12) {
                Image(systemName: item.icon).foregroundStyle(.secondary).frame(width: 24)
                Text(item.label).foregroundStyle(.primary)
                Spacer()
                if item.badge > 0 {
                    Text("\(item.badge)").font(.caption.bold()).foregroundStyle(item.danger ? Theme.expense : Theme.warning)
                }
            }
        }
    }
}

/// Menü'den açılan sayfa.
struct MenuPageView: View {
    let page: MenuPage

    var body: some View {
        switch page {
        case .accounts: AccountsView()
        case .debts: DebtsPage()
        case .categories: CategoriesManageView()
        case .tags: TagsView()
        case .people: PeopleManageView()
        case .investments: InvestmentsView()
        case .reports: CategoryReportView()
        case .monthly: MonthlySummaryView()
        case .yearly: YearSummaryView()
        case .statistics: StatisticsView()
        case .forecast: ForecastView()
        case .goals: GoalsPage()
        case .trips: TripsPage()
        case .recurring: RecurringPage()
        case .subscriptions: SubscriptionsPage()
        case .cardCalendar: CardCalendarView()
        case .payments: PaymentsView()
        }
    }
}
