import SwiftUI
import FinTrackCore
import FinTrackData

/// Telefon ana sayfası (web `MobileDashboard.tsx`, mobil yön B). Yalnız dört bölüm:
///   1. Kart şeridi: önce Toplam (net varlık), sonra her hesap
///   2. Bu ay: Gelir / Gider / Kalan bütçe
///   3. Son eklenen işlemler
///   4. Dikkat: aşılan bütçeler, yaklaşan ödemeler, onay bekleyen tekrarlayanlar
///   5. Grafikler: harcama dağılımı, son 6 ay, net varlık (detayları Menü'de)
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var editing: Transaction?
    /// "Son işlemler"de gelecek tarihli (planlı) işlemler — varsayılan kapalı (web recentShowFuture)
    @AppStorage("fintrack.recentShowFuture") private var showFuture = false

    private var month: MonthYear { .current() }

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                SyncErrorBanner().padding(.horizontal, 16)
                CardStrip().reveal()
                monthStats.padding(.horizontal, 16).reveal(delay: 0.05)
                // Önce son işlemler, sonra Dikkat (kullanıcı talebi, 8 Ara 2026)
                recent.padding(.horizontal, 16).reveal(delay: 0.1)
                AttentionList().padding(.horizontal, 16).reveal(delay: 0.15)
                HomeCharts().padding(.horizontal, 16).id("charts").reveal(delay: 0.2)
            }
            .padding(.vertical, 12)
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
        .background(Theme.backdrop.ignoresSafeArea())
        .refreshable { await model.refresh() }
        .navigationTitle("Ana Sayfa")
        .sheet(item: $editing) { TransactionFormView(editing: $0) }
    }

    // MARK: Bu ay

    private var monthStats: some View {
        // Web panosuyla aynı: taksitli alım satın alma ayına tam tutarla (collapseInstallments)
        let flow = model.derived?.monthFlow ?? Calc.monthlyFlow(model.reportTransactions, month, fx: model.fx)
        let budgets = model.budgetStates(month)
        // Kalan bütçe: aşılanlar 0 sayılır (web budgetLeft)
        let left = Money.sum(budgets) { max(0, $0.remaining) }
        return HStack(spacing: 8) {
            StatBox(label: "Gelir", value: Fmt.currency(flow.income), color: Theme.income, raw: flow.income)
            StatBox(label: "Gider", value: Fmt.currency(flow.expense), raw: flow.expense)
            if budgets.isEmpty {
                StatBox(label: "Net", value: Fmt.currency(flow.net), color: flow.net < 0 ? Theme.expense : .primary)
            } else {
                Button { router.select(.budgets) } label: { StatBox(label: "Kalan bütçe", value: Fmt.currency(left)) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Bütçe sekmesini açar")
            }
        }
    }

    // MARK: Son işlemler

    private var recent: some View {
        let items = recentTransactions
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Son işlemler").font(.headline)
                Spacer()
                Button { withAnimation(.snappy) { showFuture.toggle() } } label: {
                    Label("Gelecek işlemler", systemImage: showFuture ? "checkmark.square.fill" : "square")
                        .font(.caption.weight(.medium))
                }
                .foregroundStyle(.secondary)
                .accessibilityValue(showFuture ? "Açık" : "Kapalı")
                .padding(.trailing, 8)
                Button("Tümü") { router.select(.transactions) }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            VStack(spacing: 0) {
                if items.isEmpty {
                    Text("Henüz işlem yok. Sağ üstteki + ile ilk işlemini ekle.")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                }
                ForEach(items) { t in
                    Button { editing = t } label: {
                        TransactionRow(t: t)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if t.id != items.last?.id { Divider().padding(.leading, 16) }
                }
            }
            .panel()
        }
    }

    /// Ekleme zamanına göre son 5 kayıt (web RecentList) — sıralamadan, tek geçişte.
    /// Gelecek tarihli (planlı) satırlar kutu işaretlenmedikçe atlanır.
    private var recentTransactions: [Transaction] {
        var top: [Transaction] = []
        let today = DateUtil.today()
        for t in model.transactions where (showFuture || String(t.date.prefix(10)) <= today)
            && (top.count < 5 || t.createdAt > (top.last?.createdAt ?? "")) {
            let i = top.firstIndex { t.createdAt > $0.createdAt } ?? top.count
            top.insert(t, at: i)
            if top.count > 5 { top.removeLast() }
        }
        return top
    }
}

/// Bu ay kutusu: soluk etiket, kalın tutar (web Stat)
struct StatBox: View {
    let label: String
    let value: String
    var color: Color = .primary
    /// Sayısal değer: değişince rakamlar yuvarlanarak geçer
    var raw: Double? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary)
            Text(value)
                .font(.subheadline.bold().monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.6)
                .countUp(raw ?? 0)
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
    @State private var current: String? = CardStrip.totalId

    static let totalId = "__total"

    var body: some View {
        // Kullanıcının hesap sırası (web applyOrder): uygulamadaki sıra
        let accounts = model.activeAccounts
        let ids = [Self.totalId] + accounts.map(\.id)
        VStack(spacing: 12) {
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) {
                    NavigationLink(value: MenuPage.accounts) { TotalCardView() }
                        .buttonStyle(.plain)
                        .containerRelativeFrame(.horizontal) { w, _ in w * CardMetrics.widthRatio }
                        .id(Self.totalId)
                    ForEach(accounts) { a in
                        NavigationLink(value: a) { AccountCardView(account: a) }
                            .buttonStyle(.plain)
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

            if ids.count > 1 && ids.count <= 12 {
                let active = ids.firstIndex(of: current ?? Self.totalId) ?? 0
                HStack(spacing: 6) {
                    ForEach(ids.indices, id: \.self) { i in
                        Capsule()
                            .fill(i == active ? Color.primary : Color(.systemGray4))
                            .frame(width: i == active ? 16 : 6, height: 6)
                    }
                }
                .animation(.snappy, value: active)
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

    enum Tone { case danger, warn, info }
    enum Action: Hashable { case budget(BudgetRoute), payments, recurring, approvals }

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

    private var items: [Item] {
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
        // Sıra korunarak öncelik: gecikmiş/bugün ödeme, aşılan bütçe, yaklaşanlar, %80
        return Array(out.enumerated().sorted { ($0.element.order, $0.offset) < ($1.element.order, $1.offset) }
            .map(\.element).prefix(Self.maxItems))
    }

    var body: some View {
        let items = self.items
        VStack(alignment: .leading, spacing: 8) {
            Text("Dikkat").font(.headline)
            if items.isEmpty {
                Text("Her şey yolunda: aşılan bütçe ya da yaklaşan ödeme yok.")
                    .font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .panel()
            } else {
                VStack(spacing: 0) {
                    ForEach(items) { item in
                        row(item)
                        if item.id != items.last?.id { Divider().padding(.leading, 16) }
                    }
                }
                .panel()
            }
        }
    }

    @ViewBuilder private func row(_ item: Item) -> some View {
        switch item.action {
        case .budget(let route):
            NavigationLink(value: route) { label(item) }.buttonStyle(.plain)
        case .payments:
            Button { router.select(.payments) } label: { label(item) }.buttonStyle(.plain)
        case .recurring:
            Button { router.openPage(.recurring) } label: { label(item) }.buttonStyle(.plain)
        case .approvals:
            Button { router.showPendingTransactions() } label: { label(item) }.buttonStyle(.plain)
        }
    }

    private func label(_ item: Item) -> some View {
        let color: Color = switch item.tone {
        case .danger: Theme.expense
        case .warn: Theme.warning
        case .info: Theme.planned
        }
        return HStack(spacing: 12) {
            Text(item.pill)
                .font(.caption.weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1)
                .padding(.horizontal, 8).padding(.vertical, 4)
                .frame(minWidth: 64)
                .background(color.opacity(0.15), in: Capsule())
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                Text(item.sub).font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
