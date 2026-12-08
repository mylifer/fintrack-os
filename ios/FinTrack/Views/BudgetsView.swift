import SwiftUI
import FinTrackCore
import FinTrackData

/// Bütçe sekmesi (web `MobileBudgets.tsx`, mobil yön B): üstte tek "kalan" kartı,
/// altında iki sütunlu halka ızgarası — hangi bütçenin dolduğu bir bakışta görünür.
/// Halkaya dokununca bütçe detayı (düzenleme ve silme orada).
struct BudgetsTabView: View {
    @Environment(AppModel.self) private var model
    @State private var month = MonthYear.current()
    @State private var newBudget = false

    var body: some View {
        let states = model.budgetStates(month)
        ScrollView {
            VStack(spacing: 16) {
                if !model.budgets.isEmpty {
                    BudgetSummaryCard(states: states, month: $month)
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)],
                              spacing: 12) {
                        ForEach(states, id: \.budget.id) { s in
                            NavigationLink(value: BudgetRoute(budget: s.budget, month: month)) { BudgetRing(state: s) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                Button { newBudget = true } label: {
                    Label("Bütçe ekle", systemImage: "plus")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(.primary)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            }
            .padding(16)
        }
        .background(Theme.backdrop.ignoresSafeArea())
        .overlay {
            if model.budgets.isEmpty {
                ContentUnavailableView("Bütçe yok", systemImage: "chart.pie",
                                       description: Text("Bir kategoriye aylık sınır koy; harcadıkça halka dolar."))
                    .allowsHitTesting(false)
            }
        }
        .refreshable { await model.refresh() }
        .navigationTitle("Bütçe")
        .sheet(isPresented: $newBudget) { BudgetFormView(editing: nil) }
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-newbudget") { newBudget = true }
            #endif
        }
    }
}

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

/// "Aralık 2026 · 24 gün kaldı", büyük kalan (ya da aşım) tutarı, ince ilerleme çubuğu
/// ve "{harcanan} / {limit} harcandı". Ay okları önceki aylara gider.
struct BudgetSummaryCard: View {
    let states: [Calc.BudgetState]
    @Binding var month: MonthYear

    var body: some View {
        // Kuruş üzerinden (web toMinor/toMajor)
        let spent = Money.sum(states) { $0.spent }
        let limit = Money.sum(states) { $0.limit }
        let left = Money.sub(limit, spent)
        let over = left < 0
        let pct = limit > 0 ? min(100, Int((spent / limit * 100).rounded())) : 0
        let barColor = over ? BudgetColors.exceeded : pct >= 80 ? BudgetColors.warning : BudgetColors.ok
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                Text(title).font(.subheadline).foregroundStyle(.secondary)
                Spacer()
                Button { month = month.previous } label: {
                    Image(systemName: "chevron.left").frame(width: 32, height: 28)
                }
                .accessibilityLabel("Önceki ay")
                Button { month = month.next } label: {
                    Image(systemName: "chevron.right").frame(width: 32, height: 28)
                }
                .accessibilityLabel("Sonraki ay")
                .disabled(month == .current())
            }
            .buttonStyle(.borderless)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Fmt.currency(abs(left)))
                    .font(.title2.bold().monospacedDigit())
                    .lineLimit(1).minimumScaleFactor(0.6)
                Text(over ? "aşım" : "kaldı")
                    .font(.body.weight(.medium))
                    .foregroundStyle(over ? Theme.expense : .secondary)
            }
            .padding(.top, 2)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color(.tertiarySystemFill))
                    Capsule().fill(barColor).frame(width: g.size.width * CGFloat(pct) / 100)
                }
            }
            .frame(height: 8)
            .padding(.top, 12)
            .accessibilityHidden(true)
            Text("\(Fmt.currency(spent)) / \(Fmt.currency(limit)) harcandı")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
                .padding(.top, 8)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel()
    }

    /// Bu ayda kalan gün sayısı da (geçmiş ayda yok)
    private var title: String {
        guard month == .current() else { return DateUtil.monthTitle(month) }
        let cal = DateUtil.calendar
        let now = Date()
        let days = cal.range(of: .day, in: .month, for: now)?.count ?? 30
        let left = days - cal.component(.day, from: now)
        return "\(DateUtil.monthTitle(month)) · \(left) gün kaldı"
    }
}

/// Izgaradaki bütçe kartı: ortada yüzdeli halka, altında renk noktası + kategori,
/// en altta "{harcanan} / {limit}" (aşımda kırmızı).
struct BudgetRing: View {
    @Environment(AppModel.self) private var model
    let state: Calc.BudgetState
    @State private var filled = false

    var body: some View {
        let info = Calc.budgetLabel(state.budget, model.categories)
        let pct = state.percentUsed.rounded().safeInt
        let color = BudgetColors.of(state.status)
        VStack(spacing: 6) {
            ZStack {
                Circle().stroke(Color(.tertiarySystemFill), lineWidth: 7)
                Circle()
                    .trim(from: 0, to: filled ? CGFloat(min(max(pct, 0), 100)) / 100 : 0)
                    .stroke(color, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text("%\(pct)")
                    .font(.system(size: 13, weight: .bold).monospacedDigit())
                    .minimumScaleFactor(0.7)
                    .countUp(Double(pct))
            }
            .frame(width: 58, height: 58)
            .onAppear { withAnimation(.easeOut(duration: 0.8).delay(0.1)) { filled = true } }
            .animation(.smooth, value: pct)
            .padding(3)
            HStack(spacing: 6) {
                Circle().fill(info.cats.first.map { Color(hex: $0.color) } ?? .gray).frame(width: 8, height: 8)
                Text(info.label).font(.subheadline.weight(.semibold)).lineLimit(1)
            }
            Text("\(Fmt.currency(state.spent)) / \(Fmt.currency(state.limit))")
                .font(.caption.monospacedDigit())
                .fontWeight(state.status == .exceeded ? .medium : .regular)
                .foregroundStyle(state.status == .exceeded ? Theme.expense : .secondary)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity)
        .panel()
        .contentShape(Rectangle())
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
        let state = Calc.enrichBudget(budget, model.reportTransactions, month, categories: model.categories, fx: model.fx)
        TransactionList(transactions: txs, editing: $editing, pendingDelete: $pendingDelete)
            .safeAreaInset(edge: .top) {
                BudgetProgressRow(state: state)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .background(.bar)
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
