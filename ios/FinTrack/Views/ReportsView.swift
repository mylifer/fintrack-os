import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Raporlar sekmesi (web /reports): ay seçici, gelir–gider özeti, nakit akışı,
/// gider ve gelir dağılımı, kategori trendi, net varlık, etiketler ve diğer
/// raporlara kısayollar. Ana sayfanın kart dili; kartlar ekrana girerken
/// yaylanarak gelir, tutarlar her açılışta yuvarlanır.
/// Hesap kuralı web ile aynı: taksitli alım satın alma ayına tam tutarla
/// (`reportTransactions`), mutabakat ve anapara hareketleri hariç (`Calc.isFlow`).
struct ReportsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var month = MonthYear.current()
    @State private var netWorth: [(date: String, value: Double)] = []
    @State private var netWorthKey: Int?

    var body: some View {
        let txs = monthTxs(month)
        let flow = Calc.monthlyFlow(model.reportTransactions, month, fx: model.fx)
        let prev = Calc.monthlyFlow(model.reportTransactions, month.previous, fx: model.fx)
        let expenseSlices = Self.slices(Calc.amountByCategory(txs, type: .expense, fx: model.fx), model: model)
        let incomeSlices = Self.slices(Calc.amountByCategory(txs, type: .income, fx: model.fx), model: model)
        let series = Calc.monthlySeries(model.reportTransactions, endingAt: month, count: 6, fx: model.fx)
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                monthBar
                summaryCard(flow, prev: prev)
                    .revealOnScroll(replay: true)

                if series.contains(where: { $0.flow.income > 0 || $0.flow.expense > 0 }) {
                    card("Nakit akışı", action: { router.openPage(.monthly) }, actionTitle: "Aylık özet") {
                        TrendChart(series: series, interactive: true)
                    }
                }

                if !expenseSlices.isEmpty {
                    card("Gider dağılımı", action: { router.push(CategoryReportRoute()) }) {
                        CategoryDonut(slices: expenseSlices, total: Money.sum(expenseSlices) { $0.amount }, animated: true)
                    }
                }

                let trend = categoryTrend(series.map(\.month), top: expenseSlices)
                if trend.lines.count > 0 {
                    card("Kategori trendi", action: nil) {
                        CategoryTrendChart(points: trend.points, lines: trend.lines)
                    }
                    .id("trend")
                }

                if !incomeSlices.isEmpty {
                    card("Gelir dağılımı", action: nil) {
                        CategoryDonut(slices: incomeSlices, total: Money.sum(incomeSlices) { $0.amount }, animated: true)
                    }
                }

                if netWorth.count > 1 {
                    card("Net varlık", action: { router.openPage(.statistics) }, actionTitle: "İstatistik") {
                        NetWorthLine(points: netWorth)
                    }
                }

                let tags = Tags.aggregate(txs, fx: model.fx).filter { $0.expense > 0 }
                    .sorted { $0.expense > $1.expense }.prefix(5)
                if !tags.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        HomeSectionHeader(title: "Etiketler", action: { router.openPage(.tags) })
                        VStack(spacing: 0) {
                            ForEach(Array(tags.enumerated()), id: \.element.id) { i, t in
                                if i > 0 { Divider().padding(.leading, 34) }
                                NavigationLink(value: TagRoute(key: t.key, tag: t.tag)) {
                                    tagRow(t, max: tags.first?.expense ?? 1)
                                }
                                .buttonStyle(PressStyle(scale: 0.98))
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 6)
                        .homeCard()
                    }
                    .revealOnScroll(replay: true)
                }

                VStack(alignment: .leading, spacing: 12) {
                    HomeSectionHeader(title: "Diğer raporlar")
                    VStack(spacing: 0) {
                        shortcut("Kategori raporu", "Alt kategoriler ve geçen ayla fark", "list.bullet.indent") {
                            router.push(CategoryReportRoute())
                        }
                        Divider().padding(.leading, 56)
                        shortcut("Aylık özet", "Ay ay gelir, gider ve tasarruf", "calendar") { router.openPage(.monthly) }
                        Divider().padding(.leading, 56)
                        shortcut("İstatistikler", "Dönem toplamları ve ortalamalar", "chart.bar.doc.horizontal") {
                            router.openPage(.statistics)
                        }
                        Divider().padding(.leading, 56)
                        shortcut("Nakit akışı tahmini", "Önümüzdeki aylarda bakiye", "chart.line.uptrend.xyaxis") {
                            router.openPage(.forecast)
                        }
                    }
                    .padding(.vertical, 4)
                    .homeCard()
                }
                .revealOnScroll()

                Text("Taksitli alımlar satın alma ayına tam tutarla yazılır; mutabakat ve yatırım anaparası hariç.")
                    .font(.caption).foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
                    .id("bottom")
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 28)
        }
        .onAppear {
            #if DEBUG
            // `-reportsscroll trend|bottom`: simülatör ekran görüntüsü için aşağı kaydır
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-reportsscroll"), i + 1 < args.count {
                let target = args[i + 1]
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    proxy.scrollTo(target, anchor: .top)
                }
            }
            #endif
        }
        }
        .background(Theme.background.ignoresSafeArea())
        .refreshable { await model.refresh() }
        .navigationTitle("Raporlar")
        .task(id: netWorthInputs) { await loadNetWorth() }
    }

    // MARK: - Bölümler

    private var monthBar: some View {
        HStack(spacing: 10) {
            circleButton("chevron.left", label: "Önceki ay") { month = month.previous }
            Spacer()
            Text(DateUtil.monthTitle(month))
                .font(.headline)
                .contentTransition(.numericText())
            Spacer()
            circleButton("chevron.right", label: "Sonraki ay") { month = month.next }
                .disabled(month == .current())
                .opacity(month == .current() ? 0.35 : 1)
        }
        .padding(8)
        .homeCard(radius: 30)
        .sensoryFeedback(.selection, trigger: month)
    }

    private func circleButton(_ symbol: String, label: String, _ action: @escaping () -> Void) -> some View {
        Button {
            withAnimation(.snappy) { action() }
        } label: {
            Image(systemName: symbol)
                .font(.subheadline.weight(.bold))
                .frame(width: 36, height: 36)
                .background(Color(.tertiarySystemFill), in: Circle())
        }
        .buttonStyle(PressStyle(scale: 0.9))
        .foregroundStyle(.primary)
        .accessibilityLabel(label)
    }

    private func summaryCard(_ flow: Calc.Flow, prev: Calc.Flow) -> some View {
        let rate: Double? = flow.income > 0 ? (flow.net / flow.income) * 100 : nil
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Net").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                RollingText(value: flow.net, format: { Fmt.signed($0) }, alignment: .leading)
                    .font(.system(size: 36, weight: .bold).monospacedDigit())
                    .foregroundStyle(flow.net >= 0 ? Color.primary : Theme.expense)
                    .lineLimit(1).minimumScaleFactor(0.6)
                // Bu ay: geçen ayın aynı dönemiyle (1…bugün); geçmiş ay: geçen ayın tamamıyla
                let isCurrent = month == .current()
                let mtd = isCurrent ? Calc.monthToDateExpense(model.reportTransactions, fx: model.fx) : nil
                let cur = mtd?.current ?? flow.expense
                let base = mtd?.previous ?? prev.expense
                if base > 0 {
                    let change = (cur - base) / base * 100
                    HStack(spacing: 4) {
                        Image(systemName: change <= 0 ? "arrow.down.right" : "arrow.up.right")
                        Text("Gider \(isCurrent ? "geçen ayın aynı dönemine" : "geçen aya") göre %\(Int(abs(change).rounded()))\(change <= 0 ? " az" : " fazla")")
                    }
                    .font(.caption.weight(.medium))
                    .foregroundStyle(change <= 0 ? Theme.income : Theme.expense)
                }
            }
            HStack(spacing: 8) {
                mini("Gelir", flow.income, color: Theme.income)
                mini("Gider", flow.expense, color: Theme.expense)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Tasarruf").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    if let rate {
                        RollingText(value: rate, format: { "%\($0.rounded().safeInt)" }, alignment: .leading)
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                    } else {
                        Text("—").font(.subheadline.weight(.semibold))
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(.tertiarySystemFill).opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .homeCard()
    }

    private func mini(_ label: String, _ value: Double, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary)
            RollingText(value: value, alignment: .leading)
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.tertiarySystemFill).opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func card<C: View>(_ title: String, action: (() -> Void)?, actionTitle: String = "Detay",
                               @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HomeSectionHeader(title: title, action: action, actionTitle: actionTitle)
            content()
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .homeCard()
        }
        .revealOnScroll(replay: true)
    }

    private func tagRow(_ t: Tags.Aggregate, max: Double) -> some View {
        HStack(spacing: 12) {
            Circle().fill(Color(hex: Tags.color(t.key))).frame(width: 10, height: 10)
                .padding(.leading, 4)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text("#\(t.tag)").font(.subheadline.weight(.medium)).lineLimit(1)
                    Spacer()
                    RollingText(value: t.expense)
                        .font(.subheadline.weight(.semibold).monospacedDigit())
                }
                GeometryReader { g in
                    Capsule().fill(Color(.tertiarySystemFill))
                        .overlay(alignment: .leading) {
                            Capsule().fill(Color(hex: Tags.color(t.key)))
                                .frame(width: g.size.width * CGFloat(max > 0 ? min(t.expense / max, 1) : 0))
                        }
                }
                .frame(height: 5)
            }
        }
        .padding(.vertical, 10)
        .foregroundStyle(.primary)
        .contentShape(Rectangle())
    }

    private func shortcut(_ title: String, _ sub: String, _ symbol: String,
                          _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.subheadline.weight(.semibold))
                    .frame(width: 32, height: 32)
                    .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold))
                    Text(sub).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .foregroundStyle(.primary)
    }

    // MARK: - Veri

    private func monthTxs(_ my: MonthYear) -> [Transaction] {
        let r = DateUtil.monthRange(my)
        return model.reportTransactions.filter { Calc.isFlow($0) && DateUtil.isInRange($0.date, r.from, r.to) }
    }

    /// Kategori kimliğini en üst kategoriye çıkarır (döngüye karşı korumalı)
    private static func topId(_ id: String, model: AppModel) -> String {
        var c = model.category(id)
        var seen: Set<String> = []
        while let cur = c, seen.insert(cur.id).inserted, let p = cur.parentId, let parent = model.category(p) { c = parent }
        return c?.id ?? ""
    }

    /// Üst kategoriye toplanmış dilimler: en büyük 5 + "Diğer" (web report-data:
    /// iadesi harcamasını aşan kategori önce düşer)
    static func slices(_ byCategory: [String: Double], model: AppModel) -> [CategorySlice] {
        var byTop: [String: Double] = [:]
        for (catId, amount) in byCategory where amount > 0 {
            let top = topId(catId, model: model)
            byTop[top, default: 0] = Money.add(byTop[top, default: 0], amount)
        }
        let sorted = byTop.filter { $0.value > 0 }.sorted { $0.value > $1.value }
        var out = sorted.prefix(5).map { id, amount in
            let c = model.category(id)
            return CategorySlice(id: id.isEmpty ? "none" : id, name: c?.name ?? "Kategorisiz",
                                 amount: amount, color: c.map { Color(hex: $0.color) } ?? .gray)
        }
        let rest = sorted.dropFirst(5)
        if !rest.isEmpty {
            out.append(CategorySlice(id: "other", name: "Diğer", amount: Money.sum(rest) { $0.value },
                                     color: Color(.systemGray3)))
        }
        return out
    }

    /// Bu ayın en büyük 4 gider kategorisinin son 6 aydaki seyri
    private func categoryTrend(_ months: [MonthYear], top: [CategorySlice])
        -> (points: [CategoryTrendChart.Point], lines: [CategorySlice]) {
        let lines = top.filter { $0.id != "other" && $0.id != "none" }.prefix(4)
        guard !lines.isEmpty, months.count > 1 else { return ([], []) }
        let ids = Set(lines.map(\.id))
        var points: [CategoryTrendChart.Point] = []
        for my in months {
            var sums: [String: Double] = [:]
            for (catId, amount) in Calc.amountByCategory(monthTxs(my), type: .expense, fx: model.fx) where amount > 0 {
                let t = Self.topId(catId, model: model)
                if ids.contains(t) { sums[t, default: 0] = Money.add(sums[t, default: 0], amount) }
            }
            for l in lines {
                points.append(.init(month: my, categoryId: l.id, amount: sums[l.id] ?? 0))
            }
        }
        return (points, Array(lines))
    }

    private var netWorthInputs: Int {
        var h = Hasher()
        h.combine(model.transactions.count)
        h.combine(model.accounts.count)
        h.combine(model.investments.count)
        h.combine(model.priceHistories.count)
        h.combine(model.prices.updatedAt)
        h.combine(model.derivedStamp)
        return h.finalize()
    }

    private func loadNetWorth() async {
        let key = netWorthInputs
        guard key != netWorthKey else { return }
        let accounts = model.accounts, balances = model.balances, txs = model.transactions
        let investments = model.investments, prices = model.prices, debts = model.debts
        let fx = model.fx, histories = model.priceHistories
        let result = await Task.detached(priority: .utility) {
            NetWorthHistory.allTime(accounts: accounts, balances: balances, transactions: txs,
                                    investments: investments, prices: prices, debts: debts, fx: fx,
                                    histories: histories)
        }.value
        guard !Task.isCancelled else { return }
        netWorth = result
        netWorthKey = key
    }
}

/// Kategori trendi: her kategori kendi renginde bir çizgi, son 6 ay
struct CategoryTrendChart: View {
    struct Point: Identifiable {
        var month: MonthYear
        var categoryId: String
        var amount: Double
        var id: String { "\(month.year)-\(month.month)-\(categoryId)" }
    }
    let points: [Point]
    let lines: [CategorySlice]
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func label(_ my: MonthYear) -> String {
        let names = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"]
        return names[max(0, min(11, my.month - 1))]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Chart {
                ForEach(lines) { l in
                    ForEach(points.filter { $0.categoryId == l.id }) { p in
                        LineMark(x: .value("Ay", label(p.month)),
                                 y: .value("Tutar", drawn || reduceMotion ? p.amount : 0),
                                 series: .value("Kategori", l.name))
                            .foregroundStyle(l.color)
                            .interpolationMethod(.catmullRom)
                            .lineStyle(StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))
                        PointMark(x: .value("Ay", label(p.month)),
                                  y: .value("Tutar", drawn || reduceMotion ? p.amount : 0))
                            .foregroundStyle(l.color)
                            .symbolSize(22)
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) { v in
                    AxisGridLine()
                    if !Fmt.amountsHidden, let d = v.as(Double.self) { AxisValueLabel { Text(TrendChart.compact(d)) } }
                }
            }
            .frame(height: 170)
            // Legend
            FlowLegend(items: lines)
        }
        .onAppear { withAnimation(.spring(response: 0.8, dampingFraction: 0.85).delay(0.15)) { drawn = true } }
        .onDisappear { drawn = false }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Kategori trendi, son 6 ay")
    }
}

private struct FlowLegend: View {
    let items: [CategorySlice]
    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)],
                  alignment: .leading, spacing: 6) {
            ForEach(items) { i in
                HStack(spacing: 6) {
                    Circle().fill(i.color).frame(width: 8, height: 8)
                    Text(i.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
    }
}
