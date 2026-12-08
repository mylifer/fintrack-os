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

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            let slices = categorySlices
            if !slices.isEmpty {
                chartCard("Bu ay harcama dağılımı", action: { router.openPage(.reports) }) {
                    CategoryDonut(slices: slices, total: Money.sum(slices) { $0.amount })
                }
            }
            let series = (model.derived?.series ?? []).map { (month: $0.month, flow: $0.flow) }
            if series.contains(where: { $0.flow.income > 0 || $0.flow.expense > 0 }) {
                chartCard("Son 6 ay", action: { router.openPage(.monthly) }) {
                    TrendChart(series: series).drawIn(duration: 0.7)
                }
            }
            if netWorth.count > 1 {
                chartCard("Net varlık", action: { router.openPage(.statistics) }) {
                    NetWorthLine(points: netWorth)
                }
            }
        }
        .task(id: model.transactions.count &+ model.accounts.count &+ model.investments.count &+ model.priceHistories.count &+ (model.prices.updatedAt?.hashValue ?? 0)) {
            netWorth = NetWorthHistory.allTime(accounts: model.accounts, balances: model.balances,
                                               transactions: model.transactions, investments: model.investments,
                                               prices: model.prices, debts: model.debts, fx: model.fx, histories: model.priceHistories)
        }
    }

    private func chartCard<C: View>(_ title: String, action: @escaping () -> Void,
                                    @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(title).font(.headline)
                Spacer()
                Button("Detay", action: action)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            content()
        }
        .padding(16)
        .panel()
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

    var body: some View {
        let values = points.map(\.value)
        let lo = values.min() ?? 0, hi = values.max() ?? 0
        let last = values.last ?? 0, first = values.first ?? 0
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(Fmt.currency(last)).font(.title3.weight(.semibold).monospacedDigit()).countUp(last)
                    .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
                let diff = Money.sub(last, first)
                Text("\(diff >= 0 ? "+" : "−")\(Fmt.currency(abs(diff)))")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(diff >= 0 ? Theme.income : Theme.expense)
                    .lineLimit(1).minimumScaleFactor(0.8)
                Text("tüm zamanlarda").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Chart {
                ForEach(Array(points.enumerated()), id: \.offset) { _, p in
                    if let d = DateUtil.parseDay(p.date) {
                        AreaMark(x: .value("Tarih", d), yStart: .value("Alt", lo), yEnd: .value("Net", p.value))
                            .foregroundStyle(Theme.accent.opacity(0.08))
                        LineMark(x: .value("Tarih", d), y: .value("Net", p.value))
                            .foregroundStyle(Theme.accent)
                            .lineStyle(StrokeStyle(lineWidth: 2))
                    }
                }
            }
            .chartYScale(domain: lo...(hi == lo ? lo + 1 : hi))
            .chartYAxis(.hidden)
            .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
            .frame(height: 140)
            .environment(\.locale, Locale(identifier: "tr_TR"))
            .drawIn()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Net varlık grafiği, bugün \(Fmt.currency(last))")
        }
    }
}
