import SwiftUI
import FinTrackCore
import FinTrackData

/// Telefon ana sayfası. Üç görünüm var, Ayarlar → Görünüm'den seçilir
/// (`HomeStyles.swift`): Ferah (varsayılan), Widget, Katmanlı. Üçünde de
/// üstte kart şeridi, son işlemler (gelecek tarihliler kutuyla açılır),
/// Dikkat ve grafikler bulunur; Dikkat son işlemlerin altındadır.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @State private var editing: Transaction?
    @AppStorage(HomeStyle.key) private var storedStyle = HomeStyle.airy.rawValue

    private var style: HomeStyle { HomeStyle.debugOverride ?? HomeStyle(rawValue: storedStyle) ?? .airy }

    var body: some View {
        let style = self.style
        ScrollViewReader { proxy in
        ScrollView {
            Group {
                switch style {
                case .airy: AiryHome(editing: $editing)
                case .widgets: WidgetHome(editing: $editing)
                case .layered: LayeredHome(editing: $editing)
                }
            }
            .padding(.top, style == .layered ? 0 : 12)
        }
        #if DEBUG
        .task {
            // Ekran görüntüsü için: -homecharts grafiklere kaydırır
            guard ProcessInfo.processInfo.arguments.contains("-homecharts") else { return }
            try? await Task.sleep(for: .seconds(1.5))
            proxy.scrollTo("charts", anchor: .top)
        }
        #endif
        }
        .background {
            (style == .layered ? LayeredHome.base : Theme.backdrop).ignoresSafeArea()
        }
        .refreshable { await model.refresh() }
        .navigationTitle(style == .widgets ? String(localized: "Ana Sayfa") : String())
        .navigationBarTitleDisplayMode(style == .widgets ? .large : .inline)
        .toolbarBackground(style == .layered ? .hidden : .automatic, for: .navigationBar)
        .toolbarColorScheme(style == .layered ? .dark : nil, for: .navigationBar)
        .animation(.smooth, value: style)
        .sheet(item: $editing) { TransactionFormView(editing: $0) }
    }
}

/// Bu ay kutusu: soluk etiket, kalın tutar (web Stat)
struct StatBox: View {
    let label: String
    let value: String
    var color: Color = .primary
    /// Sayısal değer: sayfa açılınca ve değişince rakamlar yuvarlanarak gelir
    var raw: Double? = nil
    /// İşaretli (+/−) biçim
    var signed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary)
            Group {
                if let raw {
                    RollingText(value: raw, format: { signed ? Fmt.signed($0) : Fmt.currency($0) }, alignment: .leading)
                } else {
                    Text(value)
                }
            }
            .font(.subheadline.bold().monospacedDigit())
            .foregroundStyle(color)
            .lineLimit(1).minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel()
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Kart şeridi

/// Yatay kaydırılan, kartlara oturan şerit; altında sayfa noktaları (etkin nokta uzun).
struct CardStrip: View {
    @Environment(AppModel.self) private var model
    /// Katmanlı ana sayfada net varlık üstte büyük yazıldığı için Toplam kartı çizilmez
    var includeTotal = true
    @State private var current: String?

    static let totalId = "__total"

    var body: some View {
        // Kullanıcının hesap sırası (web applyOrder): uygulamadaki sıra
        let accounts = model.activeAccounts
        let ids = (includeTotal ? [Self.totalId] : []) + accounts.map(\.id)
        VStack(spacing: 12) {
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) {
                    if includeTotal {
                        NavigationLink(value: MenuPage.accounts) { TotalCardView() }
                            .buttonStyle(PressStyle(scale: 0.97))
                            .scrollTransition(.interactive, axis: .horizontal) { c, phase in
                                c.scaleEffect(phase.isIdentity ? 1 : 0.9, anchor: phase.value < 0 ? .trailing : .leading)
                                    .opacity(phase.isIdentity ? 1 : 0.6)
                                    .rotation3DEffect(.degrees(phase.value * -8), axis: (x: 0, y: 1, z: 0))
                            }
                            .containerRelativeFrame(.horizontal) { w, _ in w * CardMetrics.widthRatio }
                            .id(Self.totalId)
                    }
                    ForEach(accounts) { a in
                        NavigationLink(value: a) { AccountCardView(account: a) }
                            .buttonStyle(PressStyle(scale: 0.97))
                            .scrollTransition(.interactive, axis: .horizontal) { c, phase in
                                c.scaleEffect(phase.isIdentity ? 1 : 0.9, anchor: phase.value < 0 ? .trailing : .leading)
                                    .opacity(phase.isIdentity ? 1 : 0.6)
                                    .rotation3DEffect(.degrees(phase.value * -8), axis: (x: 0, y: 1, z: 0))
                            }
                            .containerRelativeFrame(.horizontal) { w, _ in w * CardMetrics.widthRatio }
                            .id(a.id)
                    }
                }
                .scrollTargetLayout()
            }
            .contentMargins(.horizontal, 16, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned)
            .scrollPosition(id: $current, anchor: .leading)
            .frame(height: CardMetrics.height)
            .sensoryFeedback(.selection, trigger: current)

            if ids.count > 1 && ids.count <= 12 {
                let active = current.flatMap { ids.firstIndex(of: $0) } ?? 0
                HStack(spacing: 6) {
                    ForEach(ids.indices, id: \.self) { i in
                        Capsule()
                            .fill(i == active ? Color.primary : Color(.systemGray4))
                            .frame(width: i == active ? 18 : 6, height: 6)
                    }
                }
                .animation(.spring(response: 0.4, dampingFraction: 0.7), value: active)
                .accessibilityHidden(true)
            }
        }
    }
}

// MARK: - Dikkat

/// Aşılan / %80'i geçen bütçeler, son günü 15 gün içindeki ödemeler (gecikmişler
/// dahil) ve onay bekleyen tekrarlayanlar; en çok 6 satır (web Alerts).
struct AttentionList: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    /// Veri sağlığında "gizle" denince liste yenilensin
    @AppStorage(HealthDismiss.key) private var healthDismissed = ""

    enum Tone { case danger, warn, info }
    enum Action: Hashable { case budget(BudgetRoute), payments, recurring, approvals, dataHealth, backup }

    struct Item: Identifiable {
        var id: String
        var pill: String
        var tone: Tone
        var title: String
        var sub: String
        var action: Action
        var order: Int
    }

    static let maxItems = 6

    /// Liste yerine yana kaydırılan küçük kartlar (Ferah ana sayfa)
    var chips = false
    /// Başlık gösterilsin mi (Katmanlı ana sayfada yaprak kendi başlığını çizer)
    var showsHeader = true

    private var items: [Item] { Self.build(model) }

    /// Dikkat satırları — Widget ana sayfasındaki kutucuk da aynı listeyi kullanır.
    static func build(_ model: AppModel) -> [Item] {
        var out: [Item] = []
        let month = MonthYear.current()
        for s in model.budgetStates(month) where s.status != .ok {
            let over = s.status == .exceeded
            out.append(Item(
                id: "b:\(s.budget.id)",
                pill: over ? "Aşıldı" : "%\(s.percentUsed.rounded().safeInt)",
                tone: over ? .danger : .warn,
                title: "\(Calc.budgetLabel(s.budget, model.categories).label) bütçesi",
                sub: "\(Fmt.currency(s.spent)) / \(Fmt.currency(s.limit))",
                action: .budget(BudgetRoute(budget: s.budget, month: month)),
                order: over ? 1 : 3))
        }
        for r in model.derived?.paymentAlerts ?? [] {
            let late = r.daysLeft < 0
            let cur = r.target.currency
            // Tutar girilmemiş kartta kartın güncel borcu yol gösterir
            let amount = r.amount != nil
                ? Fmt.currency(r.remaining, cur)
                : r.target.kind == .card && r.target.outstanding > 0
                    ? "borç \(Fmt.currency(r.target.outstanding, cur))"
                    : "tutar girilmedi"
            out.append(Item(
                id: "p:\(r.id)",
                pill: late ? "Gecikti" : r.daysLeft == 0 ? "Bugün" : "\(r.daysLeft) gün",
                tone: r.daysLeft <= 0 ? .danger : r.daysLeft <= 3 ? .warn : .info,
                title: "\(r.target.name) son ödeme",
                sub: "\(DateUtil.display(r.dueDate, "d MMM")) · \(amount)",
                action: .payments,
                order: r.daysLeft <= 0 ? 0 : 2))
        }
        let due = model.dueRecurring.count
        if due > 0 {
            out.append(Item(id: "recurring", pill: "Onay", tone: .warn,
                            title: "\(due) tekrarlayan işlem onay bekliyor",
                            sub: "Onaylayınca işlem olarak eklenir",
                            action: .recurring, order: 2))
        }
        // Tarihi gelmiş planlı işlemler (eski Özet'teki "Onay bekliyor" kartı)
        let approvals = model.dueApprovals.count
        if approvals > 0 {
            out.append(Item(id: "approvals", pill: "Onay", tone: .info,
                            title: "\(approvals) işlem onay bekliyor",
                            sub: "Tarihi geldi; onaylayınca bakiyeye girer",
                            action: .approvals, order: 2))
        }
        // Veri sağlığı (web başlıktaki "N sorun" işareti): gizlenmemiş bulgular
        let health = HealthDismiss.visible(HealthDismiss.findings(model),
                                           UserDefaults.standard.string(forKey: HealthDismiss.key) ?? "")
        if !health.isEmpty {
            out.append(Item(id: "health", pill: "\(health.count) sorun", tone: .warn,
                            title: health.count == 1 ? "Verilerinde bir sorun var" : "Verilerinde \(health.count) sorun var",
                            sub: Array(Set(health.map(\.check.title))).sorted().joined(separator: " · "),
                            action: .dataHealth, order: 3))
        }
        // Seçilen klasöre yedek kopyası iki haftadır yazılamıyor
        if BackupCopier.shared.isStale(model) {
            out.append(Item(id: "backup", pill: "Yedek", tone: .warn,
                            title: "Yedek kopyası alınamıyor",
                            sub: "Ayarlar'dan klasörü yeniden seç",
                            action: .backup, order: 3))
        }
        // Sıra korunarak öncelik: gecikmiş/bugün ödeme, aşılan bütçe, yaklaşanlar, %80
        return Array(out.enumerated().sorted { ($0.element.order, $0.offset) < ($1.element.order, $1.offset) }
            .map(\.element).prefix(Self.maxItems))
    }

    var body: some View {
        let items = self.items
        VStack(alignment: .leading, spacing: 8) {
            if showsHeader {
                HStack(spacing: 8) {
                    Text("Dikkat").font(.title3.bold())
                    if !items.isEmpty {
                        Text("\(items.count)")
                            .font(.caption.weight(.bold).monospacedDigit())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(Self.color(items.first?.tone ?? .info), in: Capsule())
                    }
                }
                .padding(.bottom, 4)
            }
            if chips && !items.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(items) { item in
                            row(item) { chip(item) }
                                .scrollTransition(.interactive, axis: .horizontal) { c, phase in
                                    c.scaleEffect(phase.isIdentity ? 1 : 0.92).opacity(phase.isIdentity ? 1 : 0.5)
                                }
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.viewAligned)
                .scrollClipDisabled()
            } else if items.isEmpty {
                Text("Her şey yolunda: aşılan bütçe ya da yaklaşan ödeme yok.")
                    .font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16).padding(.vertical, 14)
                    .homeCard()
            } else {
                VStack(spacing: 0) {
                    ForEach(items) { item in
                        row(item) { label(item) }.scrollFx()
                    }
                }
                .padding(.vertical, 6)
                .homeCard()
            }
        }
    }

    @ViewBuilder private func row<L: View>(_ item: Item, @ViewBuilder _ content: () -> L) -> some View {
        switch item.action {
        case .budget(let route):
            NavigationLink(value: route) { content() }.buttonStyle(PressStyle())
        case .payments:
            Button { router.openPage(.payments) } label: { content() }.buttonStyle(PressStyle())
        case .recurring:
            Button { router.openPage(.recurring) } label: { content() }.buttonStyle(PressStyle())
        case .approvals:
            Button { router.showPendingTransactions() } label: { content() }.buttonStyle(PressStyle())
        case .dataHealth:
            NavigationLink(value: DataHealthRoute()) { content() }.buttonStyle(PressStyle())
        case .backup:
            Button { router.settingsOpen = true } label: { content() }.buttonStyle(PressStyle())
        }
    }

    /// Bir Dikkat konusunu açar (Widget kutucuğu: ilk konu)
    @MainActor static func open(_ action: Action, router: Router) {
        switch action {
        case .budget(let route): router.push(route)
        case .payments: router.openPage(.payments)
        case .recurring: router.openPage(.recurring)
        case .approvals: router.showPendingTransactions()
        case .dataHealth: router.push(DataHealthRoute())
        case .backup: router.settingsOpen = true
        }
    }

    static func color(_ tone: Tone) -> Color {
        switch tone {
        case .danger: Theme.expense
        case .warn: Theme.warning
        case .info: Theme.planned
        }
    }

    /// Yatay kart: rozet, başlık, alt satır (Ferah)
    private func chip(_ item: Item) -> some View {
        let color = Self.color(item.tone)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Self.icon(item, size: 32)
                Spacer(minLength: 4)
                Text(item.pill)
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(color)
                    .padding(.horizontal, 9).padding(.vertical, 3)
                    .background(color.opacity(0.15), in: Capsule())
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
                Text(item.sub).font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .padding(14)
        .frame(width: 210, alignment: .leading)
        .homeCard(radius: 20)
    }

    private func label(_ item: Item) -> some View {
        let color = Self.color(item.tone)
        return HStack(spacing: 12) {
            Self.icon(item, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                Text(item.sub).font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            Text(item.pill)
                .font(.caption.weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1)
                .padding(.horizontal, 8).padding(.vertical, 4)
                .background(color.opacity(0.15), in: Capsule())
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Konunun türüne göre daire ikon (işlem satırlarıyla aynı dil)
    static func icon(_ item: Item, size: CGFloat) -> some View {
        let symbol: String = switch item.action {
        case .budget: "chart.pie.fill"
        case .payments: "calendar"
        case .recurring: "repeat"
        case .approvals: "checkmark.seal.fill"
        case .dataHealth: "exclamationmark.shield.fill"
        case .backup: "externaldrive.badge.xmark"
        }
        let tint = Self.color(item.tone)
        return Image(systemName: symbol)
            .font(.system(size: size * 0.4, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(tint.opacity(0.14), in: Circle())
            .accessibilityHidden(true)
    }
}
