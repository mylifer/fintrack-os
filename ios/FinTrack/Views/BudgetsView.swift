import SwiftUI
import FinTrackCore
import FinTrackData

/// Bütçe sekmesi — ana sayfanın kart dili: üstte büyük "kalan" kartı (yuvarlanan
/// tutar, dolan çubuk, üç küçük değer), altında halkalı bütçe kartları. Kartlar
/// ekrana girerken yaylanarak gelir; sayfaya her dönüşte tutarlar yeniden yuvarlanır.
struct BudgetsTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var month = MonthYear.current()
    @State private var newBudget = false
    #if DEBUG
    nonisolated(unsafe) private static var debugRan = false
    #endif

    var body: some View {
        let states = model.budgetStates(month)
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if !model.budgets.isEmpty {
                    #if DEBUG
                    if DebugFlags.oldCode {
                        BudgetSummaryCard(states: states, month: $month).modifier(OldRevealOnScroll(replay: true))
                    } else {
                        BudgetSummaryCard(states: states, month: $month).revealOnScroll()
                    }
                    #else
                    BudgetSummaryCard(states: states, month: $month).revealOnScroll()
                    #endif
                    HomeSectionHeader(title: "Bütçeler") {
                        Text("\(states.count)").font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                    }
                    #if DEBUG
                    if DebugFlags.oldCode {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)],
                                  spacing: 12) {
                            ForEach(states, id: \.budget.id) { s in
                                NavigationLink(value: BudgetRoute(budget: s.budget, month: month)) { BudgetRing(state: s) }
                                    .buttonStyle(PressStyle())
                                    .modifier(OldRevealOnScroll(replay: false))
                            }
                        }
                    } else {
                        budgetGrid(states)
                    }
                    #else
                    budgetGrid(states)
                    #endif
                }
                Button { newBudget = true } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "plus")
                            .font(.subheadline.weight(.bold))
                            .frame(width: 32, height: 32)
                            .background(Color(.tertiarySystemFill), in: Circle())
                        Text("Bütçe ekle").font(.body.weight(.semibold))
                        Spacer()
                    }
                    .padding(14)
                    .homeCard(radius: 20)
                    .foregroundStyle(.primary)
                }
                .buttonStyle(PressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .unlessFlag("-xnobg") { $0.background(Theme.background.ignoresSafeArea()) }
        .overlay {
            if model.budgets.isEmpty {
                ContentUnavailableView("Bütçe yok", systemImage: "chart.pie",
                                       description: Text("Bir kategoriye aylık sınır koy; harcadıkça halka dolar."))
                    .allowsHitTesting(false)
            }
        }
        .unlessFlag("-xnorefresh") { $0.refreshable { await model.refresh() } }
        .navigationTitle("Bütçe")
        #if DEBUG
        .navigationBarTitleDisplayMode(DebugFlags.has("-xinline") ? .inline : .automatic)
        #endif
        .sheet(isPresented: $newBudget) { BudgetFormView(editing: nil) }
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-newbudget") { newBudget = true }
            // `-budgetdetail`: açılıştan sonra "Yemek" (yoksa ilk) bütçenin detayına gir
            // `-budgetback`: ayrıca geri dön; 4 kez gir–çık (geri dönüşte çökme denemesi)
            if ProcessInfo.processInfo.arguments.contains("-budgetdetail"), router.depth == 0, !Self.debugRan {
                Self.debugRan = true
                let back = ProcessInfo.processInfo.arguments.contains("-budgetback")
                Task {
                    try? await Task.sleep(for: .seconds(2.5))
                    let s = model.budgetStates(month)
                    guard let b = (s.first { Calc.budgetLabel($0.budget, model.categories).label == "Yemek" } ?? s.first)?.budget else { return }
                    for i in 0..<(back ? 4 : 1) {
                        print("DEBUGNAV \(String(format: "%.1f", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000))) gir \(i)")
                        router.push(BudgetRoute(budget: b, month: month))
                        guard back else { break }
                        try? await Task.sleep(for: .seconds(1.5))
                        // Telefondaki geri düğmesi gibi UIKit üzerinden (yoksa yoldan)
                        if !DebugFlags.has("-xpath"), DebugNav.popVisible() {
                            print("DEBUGNAV \(String(format: "%.1f", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000))) geri \(i) (UIKit)")
                        } else {
                            print("DEBUGNAV \(String(format: "%.1f", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000))) geri \(i) (yol)")
                            var p = router.stacks[.budgets]!.path
                            if !p.isEmpty { p.removeLast() }
                            router.stacks[.budgets]!.path = p
                        }
                        try? await Task.sleep(for: .seconds(1.5))
                    }
                    print("DEBUGNAV \(String(format: "%.1f", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000))) bitti")
                }
            }
            #endif
        }
    }

    private func budgetGrid(_ states: [Calc.BudgetState]) -> some View {
        // Tembel olmayan ızgara: birkaç bütçe var; tembel ızgara geri dönüşte
        // hücreleri geçişin ortasında yeniden kurup bağlantıları baştan bağlıyordu
        Grid(horizontalSpacing: 12, verticalSpacing: 12) {
            ForEach(Array(stride(from: 0, to: states.count, by: 2)), id: \.self) { i in
                GridRow {
                    budgetCell(states[i])
                    if i + 1 < states.count {
                        budgetCell(states[i + 1])
                    } else {
                        Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                    }
                }
            }
        }
    }

    private func budgetCell(_ s: Calc.BudgetState) -> some View {
        NavigationLink(value: BudgetRoute(budget: s.budget, month: month)) { BudgetRing(state: s) }
            .buttonStyle(PressStyle())
            .revealOnScroll()
    }
}

#if DEBUG
/// Simülatör denemesi: görünen gezinme yığınını geri düğmesi gibi bir sayfa geri alır
@MainActor enum DebugNav {
    static func popVisible() -> Bool {
        for scene in UIApplication.shared.connectedScenes {
            guard let ws = scene as? UIWindowScene else { continue }
            for w in ws.windows {
                if let nav = find(w.rootViewController) { nav.popViewController(animated: true); return true }
            }
        }
        return false
    }

    private static func find(_ vc: UIViewController?) -> UINavigationController? {
        guard let vc else { return nil }
        if let n = vc as? UINavigationController, n.viewControllers.count > 1, n.view.window != nil { return n }
        for c in vc.children { if let f = find(c) { return f } }
        return find(vc.presentedViewController)
    }
}
#endif

/// Halka ve çubuk renkleri (web RING): yeşil, %80+ turuncu, aşımda kırmızı.
enum BudgetColors {
    static let ok = Color(hex: "#16A34A")
    static let warning = Color(hex: "#F59E0B")
    static let exceeded = Color(hex: "#DC2626")

    static func of(_ status: BudgetStatus) -> Color {
        switch status {
        case .ok: ok
        case .warning: warning
        case .exceeded: exceeded
        }
    }
}

/// Üst kart: ay ve kalan gün, büyük kalan (ya da aşım) tutarı, dolan çubuk ve
/// harcanan / limit / günlük pay. Ay okları önceki aylara gider.
struct BudgetSummaryCard: View {
    let states: [Calc.BudgetState]
    @Binding var month: MonthYear
    @State private var grown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Kuruş üzerinden (web toMinor/toMajor)
        let spent = Money.sum(states) { $0.spent }
        let limit = Money.sum(states) { $0.limit }
        let left = Money.sub(limit, spent)
        let over = left < 0
        let ratio = limit > 0 ? min(1, spent / limit) : 0
        let barColor = over ? BudgetColors.exceeded : ratio >= 0.8 ? BudgetColors.warning : BudgetColors.ok
        let days = daysLeft
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                    .contentTransition(.opacity)
                Spacer()
                monthButton("chevron.left", "Önceki ay") { month = month.previous }
                monthButton("chevron.right", "Sonraki ay") { month = month.next }
                    .disabled(month == .current())
                    .opacity(month == .current() ? 0.35 : 1)
            }
            Text(over ? "Aşım" : "Kalan")
                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                .padding(.top, 14)
            RollingAmount(value: abs(left), font: .system(size: 38, weight: .bold))
                .foregroundStyle(over ? Theme.expense : .primary)
                .lineLimit(1).minimumScaleFactor(0.6)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color(.tertiarySystemFill))
                    Capsule().fill(barColor)
                        .frame(width: max(8, g.size.width * CGFloat(grown || reduceMotion ? ratio : 0)))
                }
            }
            .frame(height: 10)
            .padding(.top, 14)
            .accessibilityHidden(true)
            HStack(spacing: 8) {
                mini("Harcanan", spent)
                mini("Limit", limit)
                if let days, days > 0, !over {
                    mini("Günlük", left / Double(days))
                }
            }
            .padding(.top, 16)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .homeCard()
        .animation(.smooth, value: month)
        .onAppear { withAnimation(.spring(response: 0.9, dampingFraction: 0.8).delay(0.15)) { grown = true } }
        .onDisappear { grown = false }
        .sensoryFeedback(.selection, trigger: month)
    }

    private func monthButton(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.subheadline.weight(.bold))
                .frame(width: 34, height: 34)
                .background(Color(.tertiarySystemFill), in: Circle())
                .foregroundStyle(.primary)
        }
        .buttonStyle(PressStyle(scale: 0.9))
        .accessibilityLabel(label)
    }

    private func mini(_ label: String, _ value: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary)
            RollingText(value: value, alignment: .leading)
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.tertiarySystemFill).opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    /// Bu ayda kalan gün (geçmiş ayda nil)
    private var daysLeft: Int? {
        guard month == .current() else { return nil }
        let cal = DateUtil.calendar
        let now = Date()
        let days = cal.range(of: .day, in: .month, for: now)?.count ?? 30
        return days - cal.component(.day, from: now) + 1
    }

    private var title: String {
        guard let d = daysLeft else { return DateUtil.monthTitle(month) }
        return "\(DateUtil.monthTitle(month)) · \(d) gün kaldı"
    }
}

/// Bütçe kartı: renkli halka (her açılışta dolar), ortada yuvarlanan yüzde,
/// altında kategori ve "{harcanan} / {limit}".
struct BudgetRing: View {
    @Environment(AppModel.self) private var model
    let state: Calc.BudgetState
    @State private var filled = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let info = Calc.budgetLabel(state.budget, model.categories)
        let pct = state.percentUsed.rounded().safeInt
        let color = BudgetColors.of(state.status)
        let cat = info.cats.first
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top) {
                ZStack {
                    Circle().stroke(Color(.tertiarySystemFill), lineWidth: 7)
                    Circle()
                        .trim(from: 0, to: filled || reduceMotion ? CGFloat(min(max(pct, 0), 100)) / 100 : 0)
                        .stroke(color, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                    RollingText(value: Double(pct), format: { "%\($0.rounded().safeInt)" }, alignment: .center)
                        .font(.system(size: 13, weight: .bold).monospacedDigit())
                        .minimumScaleFactor(0.7)
                }
                .frame(width: 56, height: 56)
                Spacer()
                if let c = cat {
                    let i = Icons.category(c.icon)
                    IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color), size: 30)
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(info.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text("\(Fmt.currency(state.spent)) / \(Fmt.currency(state.limit))")
                    .font(.caption.monospacedDigit())
                    .fontWeight(state.status == .exceeded ? .semibold : .regular)
                    .foregroundStyle(state.status == .exceeded ? Theme.expense : .secondary)
                    .lineLimit(1).minimumScaleFactor(0.7)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .homeCard(radius: 22)
        .contentShape(Rectangle())
        .onAppear { withAnimation(.spring(response: 0.9, dampingFraction: 0.8).delay(0.2)) { filled = true } }
        .onDisappear { filled = false }
        .animation(.smooth, value: pct)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(info.label): yüzde \(pct), \(Fmt.currency(state.spent)) / \(Fmt.currency(state.limit))")
    }
}

struct BudgetProgressRow: View {
    @Environment(AppModel.self) private var model
    let state: Calc.BudgetState
    var compact = false

    private var color: Color {
        switch state.status {
        case .ok: BudgetColors.ok
        case .warning: Theme.warning
        case .exceeded: Theme.expense
        }
    }

    var body: some View {
        let info = Calc.budgetLabel(state.budget, model.categories)
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                if let c = info.cats.first {
                    let i = Icons.category(c.icon)
                    IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color), size: compact ? 24 : 32)
                }
                Text(info.label).font(compact ? .subheadline : .body).lineLimit(1)
                Spacer()
                Text("%\(state.percentUsed.rounded().safeInt)")
                    .font(.caption.bold().monospacedDigit())
                    .foregroundStyle(state.status == .ok ? Color.secondary : color)
            }
            ProgressView(value: min(state.spent, state.limit), total: max(state.limit, 1))
                .tint(color)
            if !compact {
                HStack {
                    Text("\(Fmt.currency(state.spent)) / \(Fmt.currency(state.limit))")
                    Spacer()
                    if state.status == .exceeded {
                        Text("\(Fmt.currency(Money.sub(state.spent, state.limit))) aşıldı").foregroundStyle(Theme.expense)
                    } else {
                        Text("\(Fmt.currency(state.remaining)) kaldı")
                    }
                }
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
                if state.carryover > 0 {
                    Text("Geçen aydan devreden \(Fmt.currency(state.carryover))")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, compact ? 0 : 4)
    }
}

/// Bütçeye bu ay yazılan işlemler (alt kategoriler dahil).
struct BudgetDetailView: View {
    @Environment(AppModel.self) private var model
    let budget: Budget
    let month: MonthYear
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?
    @State private var editingBudget = false
    @Environment(\.dismiss) private var dismiss

    /// Güncel hali (düzenleme sonrası)
    private var current: Budget { model.budgets.first { $0.id == budget.id } ?? budget }

    private var txs: [Transaction] {
        let budget = current
        let ids = Calc.expandCategoryIds(Calc.budgetCategoryIds(budget), model.categories)
        let r = DateUtil.monthRange(month)
        return model.reportTransactions.filter { t in
            t.type == .expense && Calc.isFlow(t) && DateUtil.isInRange(t.date, r.from, r.to)
                && Calc.categorySlices(t).contains { $0.categoryId.map(ids.contains) ?? false }
        }
        .sorted { $0.date.prefix(10) != $1.date.prefix(10) ? $0.date.prefix(10) > $1.date.prefix(10) : $0.createdAt > $1.createdAt }
    }

    var body: some View {
        let budget = current
        let txs = self.txs
        let state = Calc.enrichBudget(budget, model.reportTransactions, month, categories: model.categories, fx: model.fx)
        TransactionList(transactions: txs, editing: $editing, pendingDelete: $pendingDelete)
            .unlessFlag("-xnodetailinset") {
                $0.safeAreaInset(edge: .top) {
                    BudgetProgressRow(state: state)
                        .padding(.horizontal, 20)
                        .padding(.vertical, 12)
                        .background(.bar)
                }
            }
            .overlay {
                if txs.isEmpty { ContentUnavailableView("Bu ay harcama yok", systemImage: "tray") }
            }
            .navigationTitle(Calc.budgetLabel(budget, model.categories).label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Düzenle") { editingBudget = true } } }
            .sheet(isPresented: $editingBudget) { BudgetFormView(editing: budget) }
            .onChange(of: model.budgets.contains { $0.id == self.budget.id }) { _, exists in
                if !exists { dismiss() }
            }
            .sheet(item: $editing) { TransactionFormView(editing: $0) }
            .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
    }
}
