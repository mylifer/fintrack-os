import SwiftUI
import FinTrackCore
import FinTrackData

/// "Tüm Sayfalar" (web `MobileNav.tsx` → MoreSheetBody): üstte arama, altında
/// web'deki grup sırasıyla iki sütunlu sayfa listesi ve Ayarlar. Sekme ekranları
/// (Ana Sayfa, İşlemler, Bütçeler, Ödeme Takibi) sekmeye geçer; ötekiler bu
/// sayfanın içinde açılır.
struct MenuView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var settings = false

    enum Target: Hashable {
        case tab(MainTabView.Tab)
        case page(MenuPage)
        case settings
    }

    struct Item: Identifiable {
        var label: String
        var icon: String
        var target: Target
        var badge: Int = 0
        var danger = false
        var id: String { label }
    }

    struct NavGroup: Identifiable {
        var title: String
        var items: [Item]
        var id: String { title }
    }

    /// Web `NAV_GROUPS` sırası (yalnız telefonda karşılığı olanlar)
    private var groups: [NavGroup] {
        [
            NavGroup(title: "Genel", items: [
                Item(label: "Ana Sayfa", icon: "house", target: .tab(.home)),
                Item(label: "Hesaplar", icon: "building.columns", target: .page(.accounts)),
                Item(label: "Borçlar", icon: "arrow.left.arrow.right", target: .page(.debts)),
                Item(label: "İşlemler", icon: "list.bullet.rectangle", target: .tab(.transactions)),
                Item(label: "Kategoriler", icon: "square.grid.2x2", target: .page(.categories)),
                Item(label: "Etiketler", icon: "tag", target: .page(.tags)),
                Item(label: "Kişiler", icon: "person.2", target: .page(.people)),
            ]),
            NavGroup(title: "Analiz", items: [
                Item(label: "Yatırımlar", icon: "chart.line.uptrend.xyaxis", target: .page(.investments)),
                Item(label: "Raporlar", icon: "chart.pie", target: .page(.reports)),
                Item(label: "Aylık Özet", icon: "calendar", target: .page(.monthly)),
                Item(label: "İstatistikler", icon: "chart.bar.xaxis", target: .page(.statistics)),
                Item(label: "Tahmin", icon: "waveform.path.ecg", target: .page(.forecast)),
            ]),
            NavGroup(title: "Planlama", items: [
                Item(label: "Bütçeler", icon: "chart.pie.fill", target: .tab(.budgets)),
                Item(label: "Hedefler", icon: "target", target: .page(.goals)),
                Item(label: "Ödeme Takibi", icon: "calendar.badge.checkmark", target: .tab(.payments),
                     badge: model.derived?.paymentBadge ?? 0, danger: true),
                Item(label: "Kart Takvimi", icon: "creditcard", target: .page(.cardCalendar)),
                Item(label: "Tekrarlayan", icon: "arrow.triangle.2.circlepath", target: .page(.recurring),
                     badge: model.dueRecurring.count),
                Item(label: "Abonelikler", icon: "repeat", target: .page(.subscriptions)),
            ]),
        ]
    }

    private let settingsItem = Item(label: "Ayarlar", icon: "gearshape", target: .settings)

    private var matches: [Item] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        return (groups.flatMap(\.items) + [settingsItem]).filter {
            $0.label.range(of: q, options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "tr_TR")) != nil
        }
    }

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.menuPath) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if query.trimmingCharacters(in: .whitespaces).isEmpty {
                        ForEach(groups) { g in
                            Text(g.title)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.top, 16)
                                .padding(.bottom, 6)
                            grid(g.items)
                        }
                        grid([settingsItem]).padding(.top, 16)
                    } else {
                        searchResults
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(Color(.systemGroupedBackground))
            .searchable(text: $query, isPresented: $router.menuSearch,
                        placement: .navigationBarDrawer(displayMode: .always), prompt: "Ara…")
            .navigationTitle("Tüm Sayfalar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Kapat")
                }
            }
            .appDestinations()
        }
        .sheet(isPresented: $settings) { SettingsView() }
        // Menü'deki sayfalardan (kart ödemesi, kopyala) açılan hızlı ekleme
        .sheet(isPresented: $router.quickAdd) { QuickAddSheet() }
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-settings") { settings = true }
            #endif
        }
    }

    private func grid(_ items: [Item]) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
            ForEach(items) { item in
                Button { open(item) } label: { tile(item) }
                    .buttonStyle(.plain)
            }
        }
    }

    private func tile(_ item: Item) -> some View {
        HStack(spacing: 10) {
            Image(systemName: item.icon)
                .font(.system(size: 17))
                .foregroundStyle(.secondary)
                .frame(width: 22)
            Text(item.label)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.primary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if item.badge > 0 {
                let color = item.danger ? Theme.expense : Theme.warning
                Text("\(item.badge)")
                    .font(.caption.bold().monospacedDigit())
                    .foregroundStyle(color)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(color.opacity(0.15), in: Capsule())
            }
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(.separator).opacity(0.6)))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var searchResults: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        VStack(alignment: .leading, spacing: 8) {
            if !matches.isEmpty {
                Text("Sayfalar")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .padding(.top, 16)
                grid(matches)
            }
            Text("İşlemler")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.top, 16)
            Button { router.searchTransactions(q) } label: {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary).frame(width: 22)
                    Text("İşlemlerde ara: “\(q)”").font(.subheadline).lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                }
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    private func open(_ item: Item) {
        switch item.target {
        case .tab(let t): router.select(t)
        case .page(let p): router.menuPath.append(p)
        case .settings: settings = true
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
        case .statistics: StatisticsView()
        case .forecast: ForecastView()
        case .goals: GoalsPage()
        case .recurring: RecurringPage()
        case .subscriptions: SubscriptionsPage()
        case .cardCalendar: CardCalendarView()
        }
    }
}
