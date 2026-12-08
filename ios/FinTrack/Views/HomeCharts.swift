import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Ana Sayfa grafikleri (web panosundaki grafik kartları):
/// bu ayın harcama dağılımı, son 6 ay gelir/gider, net varlık trendi.
struct HomeCharts: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var netWorth: [(date: String, value: Double)] = []
    @State private var computedKey: Int?

    private var netWorthKey: Int {
        var h = Hasher()
        h.combine(model.transactions.count)
        h.combine(model.accounts.count)
        h.combine(model.investments.count)
        h.combine(model.priceHistories.count)
        h.combine(model.prices.updatedAt)
        h.combine(model.derivedStamp)
        return h.finalize()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            let slices = categorySlices
            if !slices.isEmpty {
                chartCard("Harcama dağılımı", action: { router.openPage(.reports) }) {
                    CategoryDonut(slices: slices, total: Money.sum(slices) { $0.amount }, animated: true)
                }
            }
            let series = (model.derived?.series ?? []).map { (month: $0.month, flow: $0.flow) }
            if series.contains(where: { $0.flow.income > 0 || $0.flow.expense > 0 }) {
                chartCard("Son 6 ay", action: { router.openPage(.monthly) }) {
                    TrendChart(series: series, interactive: true)
                }
            }
            if netWorth.count > 1 {
                chartCard("Net varlık", action: { router.openPage(.statistics) }) {
                    NetWorthLine(points: netWorth)
                }
            }
        }
        .task(id: netWorthKey) {
            // Sekmeye her dönüşte değil, yalnız veri değişince; ana akışı kilitlemesin diye arka planda
            let key = netWorthKey
            guard key != computedKey else { return }
            let accounts = model.accounts, balances = model.balances, txs = model.transactions
            let investments = model.investments, prices = model.prices, debts = model.debts
            let fx = model.fx, histories = model.priceHistories
            let result = await Task.detached(priority: .userInitiated) {
                NetWorthHistory.allTime(accounts: accounts, balances: balances, transactions: txs,
                                        investments: investments, prices: prices, debts: debts, fx: fx,
                                        histories: histories)
            }.value
            guard !Task.isCancelled else { return }
            netWorth = result
            computedKey = key
        }
    }

    /// Başlık kartın üstünde (Son işlemler ile aynı dil); grafik çerçevesiz kartta,
    /// ekrana kaydırınca yaylanarak gelir ve çizimi o anda oynar.
    private func chartCard<C: View>(_ title: String, action: @escaping () -> Void,
                                    @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HomeSectionHeader(title: title, action: action, actionTitle: "Detay")
            content()
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .homeCard()
        }
        .revealOnScroll(replay: true)
    }

    /// Bu ayın giderleri üst kategoriye toplanır; en büyük 4 + "Diğer"
    private var categorySlices: [CategorySlice] {
        let byCategory: [String: Double]
        if let d = model.derived {
            byCategory = d.expenseByCategory
        } else {
            let r = DateUtil.monthRange(.current())
            byCategory = Calc.expenseByCategory(model.reportTransactions.filter {
                Calc.isFlow($0) && DateUtil.isInRange($0.date, r.from, r.to)
            }, fx: model.fx)
        }
        var byTop: [String: Double] = [:]
        // web report-data: yalnız iadesi harcamasını aşan (≤ 0) kategoriler önce düşer,
        // sonra üst kategoriye toplanır — iade kardeş kategorinin harcamasını yemez
        for (catId, amount) in byCategory where amount > 0 {
            var c = model.category(catId)
            var seen: Set<String> = []
            while let cur = c, seen.insert(cur.id).inserted, let p = cur.parentId, let parent = model.category(p) { c = parent }
            byTop[c?.id ?? "", default: 0] = Money.add(byTop[c?.id ?? "", default: 0], amount)
        }
        let sorted = byTop.filter { $0.value > 0 }.sorted { $0.value > $1.value }
        var out = sorted.prefix(4).map { id, amount in
            let c = model.category(id)
            return CategorySlice(id: id.isEmpty ? "none" : id, name: c?.name ?? "Kategorisiz",
                                 amount: amount, color: c.map { Color(hex: $0.color) } ?? .gray)
        }
        let rest = sorted.dropFirst(4)
        if !rest.isEmpty {
            out.append(CategorySlice(id: "other", name: "Diğer", amount: Money.sum(rest) { $0.value },
                                     color: Color(.systemGray3)))
        }
        return out
    }
}

/// Net varlık çizgisi (web net varlık grafiği): mürekkep rengi çizgi, hafif alan
struct NetWorthLine: View {
    let points: [(date: String, value: Double)]
    @State private var selected: Date?

    private var dated: [(date: Date, value: Double)] {
        points.compactMap { p in DateUtil.parseDay(p.date).map { ($0, p.value) } }
    }

    var body: some View {
        let pts = dated
        let values = pts.map(\.value)
        let lo = values.min() ?? 0, hi = values.max() ?? 0
        let first = values.first ?? 0
        let pick = selected.flatMap { d in pts.min { abs($0.date.timeIntervalSince(d)) < abs($1.date.timeIntervalSince(d)) } }
        let shownValue = pick?.value ?? (values.last ?? 0)
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(Fmt.currency(shownValue)).font(.title3.weight(.semibold).monospacedDigit())
                    .contentTransition(.numericText(value: shownValue))
                    .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
                let diff = Money.sub(shownValue, first)
                Text("\(diff >= 0 ? "+" : "−")\(Fmt.currency(abs(diff)))")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(diff >= 0 ? Theme.income : Theme.expense)
                    .lineLimit(1).minimumScaleFactor(0.8)
                Text(pick.map { DateUtil.display(DateUtil.day($0.date), "d MMM yyyy") } ?? "tüm zamanlarda")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            .animation(.snappy(duration: 0.2), value: shownValue)
            Chart {
                ForEach(Array(pts.enumerated()), id: \.offset) { _, p in
                    AreaMark(x: .value("Tarih", p.date), yStart: .value("Alt", lo), yEnd: .value("Net", p.value))
                        .foregroundStyle(LinearGradient(colors: [Theme.accent.opacity(0.16), Theme.accent.opacity(0.01)],
                                                        startPoint: .top, endPoint: .bottom))
                    LineMark(x: .value("Tarih", p.date), y: .value("Net", p.value))
                        .foregroundStyle(Theme.accent)
                        .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                }
                if let pick {
                    RuleMark(x: .value("Seçili", pick.date))
                        .foregroundStyle(Color.secondary.opacity(0.4))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    PointMark(x: .value("Seçili", pick.date), y: .value("Net", pick.value))
                        .symbolSize(90)
                        .foregroundStyle(Theme.accent)
                }
            }
            .chartYScale(domain: lo...(hi == lo ? lo + 1 : hi))
            .chartYAxis(.hidden)
            .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
            .chartXSelection(value: $selected)
            .sensoryFeedback(.selection, trigger: pick?.date)
            .frame(height: 150)
            .environment(\.locale, Locale(identifier: "tr_TR"))
            .drawIn()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Net varlık grafiği, bugün \(Fmt.currency(values.last ?? 0))")
            Text("Bir güne bakmak için parmağını grafikte gezdir.")
                .font(.caption).foregroundStyle(.tertiary)
        }
    }
}
