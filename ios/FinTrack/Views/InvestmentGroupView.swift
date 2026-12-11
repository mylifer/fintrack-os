import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Yatırımlarda bir grubun (Altın, Döviz, Fonlar …) toplam sayfası: tüm türlerin
/// birlikte değeri, zaman içinde değer ve maliyet grafiği (türler üst üste),
/// altında gram karşılığı, altta türler (her biri kendi detayına gider).
/// Kullanıcı seçimi A (11 Ara 2026, yalnız iOS).
struct InvestmentGroupView: View {
    @Environment(AppModel.self) private var model
    let kind: AssetKind
    @State private var range: InvestmentGroup.Range = .all
    @State private var histories: [String: [PricePoint]]?
    @State private var selected: Date?

    private var holdings: [Holding] {
        model.holdings.filter { $0.kind == kind }.sorted { $0.currentValue > $1.currentValue }
    }
    private var priced: [Holding] { holdings.filter(\.hasPrice) }
    private var value: Double { Money.sum(priced) { $0.currentValue } }
    private var cost: Double { Money.sum(priced) { $0.totalCost } }
    private var pnl: Double { Money.sub(value, cost) }
    private var groupAssets: [String] { InvestmentGroup.assets(model.investments, kind: kind) }

    /// Grafikte sıra: bugünkü değeri büyük olan altta
    private var stackOrder: [String] {
        let live = holdings.map(\.asset)
        return live + groupAssets.filter { !live.contains($0) }
    }

    private var dates: [String] {
        InvestmentGroup.dates(range, first: InvestmentGroup.firstDay(model.investments, kind: kind))
    }

    private var points: [InvestmentGroup.Point] {
        let prices = model.prices
        let at = PriceHistory.resolver(histories: histories ?? model.priceHistories) { prices.price($0) }
        let pts = InvestmentGroup.timeline(model.investments, kind: kind, dates: dates, priceAt: at)
        // Baştaki boş (henüz alım yok) günler atlanır
        guard let i = pts.firstIndex(where: { $0.value > 0 || $0.cost > 0 }) else { return [] }
        return Array(pts[i...])
    }

    var body: some View {
        List {
            Section { header }
            Section { chart } footer: {
                Text("Türler üst üste; kesikli çizgi elde kalanın maliyeti. Bir güne bakmak için parmağını grafikte gezdir.")
            }
            Section {
                ForEach(holdings, id: \.asset) { h in
                    NavigationLink(value: InvestmentAssetRoute(asset: h.asset)) {
                        HoldingRow(h: h, weight: value > 0 && h.hasPrice ? h.currentValue / value * 100 : nil)
                    }
                }
            } header: {
                Text("Türler")
            } footer: {
                if kind == .gold, holdings.contains(where: { $0.asset != "GOLD_GRAM" }) {
                    Text("Gram karşılığı: çeyrek, yarım, tam ve diğer ziynetler gram ağırlığıyla (22 ayar) çevrilir.")
                }
            }
        }
        .homeList()
        .navigationTitle(kind.label)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: range) { await load() }
    }

    // MARK: Özet

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Tüm \(kind.label.lowercased(with: Locale(identifier: "tr_TR"))) · \(holdings.count) tür")
                .font(.caption.weight(.medium)).foregroundStyle(.secondary)
            Text(Fmt.currency(value))
                .font(.largeTitle.weight(.bold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.6)
            if cost > 0 {
                Text("\(Fmt.signed(pnl)) \(percent(pnl, of: cost)) toplam")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(pnl >= 0 ? Theme.income : Theme.expense)
            }
            if let grams = InvestmentGroup.goldGrams(holdings), grams > 0 {
                HStack(spacing: 16) {
                    stat("Gram karşılığı", "\(grams.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: "tr_TR")))) gr")
                    if cost > 0 { stat("Ort. maliyet", "\(Fmt.currency(cost / grams)) / gr") }
                }
                .padding(.top, 4)
            } else if cost > 0 {
                stat("Toplam maliyet", Fmt.currency(cost)).padding(.top, 4)
            }
            if holdings.count != priced.count {
                Text("Fiyatı alınamayan türler toplama katılmadı.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit())
        }
    }

    // MARK: Grafik

    private struct Dated: Identifiable {
        let date: Date
        let p: InvestmentGroup.Point
        var id: String { p.date }
    }

    private struct Layer: Identifiable {
        let id: String
        let date: Date
        let asset: String
        let value: Double
    }

    private var chart: some View {
        let pts = points
        let order = stackOrder
        let dated = pts.compactMap { p in DateUtil.parseDay(p.date).map { Dated(date: $0, p: p) } }
        let layers = dated.flatMap { d in
            order.map { a in Layer(id: "\(d.p.date)|\(a)", date: d.date, asset: a, value: d.p.byAsset[a] ?? 0) }
        }
        let labels = order.map(Asset.label)
        let pick = selected.flatMap { s in
            dated.min { abs($0.date.timeIntervalSince(s)) < abs($1.date.timeIntervalSince(s)) }
        }
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ForEach(InvestmentGroup.Range.allCases, id: \.self) { r in
                    Button { withAnimation(.snappy(duration: 0.25)) { range = r } } label: {
                        Text(r.rawValue)
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(range == r ? Color.primary : Color.clear, in: Capsule())
                            .foregroundStyle(range == r ? Color(.systemBackground) : Color.secondary)
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
                if histories == nil { ProgressView().controlSize(.small) }
            }
            if let pick {
                HStack(alignment: .firstTextBaseline) {
                    Text(Fmt.currency(pick.p.value)).font(.headline.monospacedDigit())
                    let diff = Money.sub(pick.p.value, pick.p.cost)
                    Text(Fmt.signed(diff)).font(.subheadline.monospacedDigit())
                        .foregroundStyle(diff >= 0 ? Theme.income : Theme.expense)
                    Spacer()
                    Text(DateUtil.display(pick.p.date, "d MMM yyyy")).font(.caption).foregroundStyle(.secondary)
                }
            }
            if dated.count < 2 {
                Text("Grafik için yeterli geçmiş yok.")
                    .font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 120)
            } else {
                Chart {
                    ForEach(layers) { l in
                        AreaMark(x: .value("Tarih", l.date), y: .value("Değer", l.value))
                            .foregroundStyle(by: .value("Tür", Asset.label(l.asset)))
                            .interpolationMethod(.monotone)
                    }
                    ForEach(dated) { d in
                        LineMark(x: .value("Tarih", d.date), y: .value("Maliyet", d.p.cost),
                                 series: .value("Seri", "maliyet"))
                            .foregroundStyle(Color.secondary)
                            .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
                            .interpolationMethod(.stepEnd)
                    }
                    if let pick {
                        RuleMark(x: .value("Seçili", pick.date))
                            .foregroundStyle(Color.secondary.opacity(0.4))
                            .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    }
                }
                .chartForegroundStyleScale(domain: labels, range: shades(labels.count))
                .chartLegend(position: .bottom, alignment: .leading, spacing: 8)
                .chartYAxis {
                    AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { v in
                        AxisGridLine()
                        AxisValueLabel { if let d = v.as(Double.self) { Text(Fmt.whole(d)).font(.caption) } }
                    }
                }
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
                .chartXSelection(value: $selected)
                .frame(height: 200)
                .environment(\.locale, Locale(identifier: "tr_TR"))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(kind.label) değer grafiği, bugün \(Fmt.currency(pts.last?.value ?? 0))")
            }
        }
        .padding(.vertical, 4)
    }

    /// Grup renginin açık-koyu tonları (alttaki en koyu)
    private func shades(_ n: Int) -> [Color] {
        guard n > 0 else { return [] }
        return (0..<n).map { i in
            kind.color.opacity(n == 1 ? 0.75 : 0.95 - 0.6 * Double(i) / Double(n - 1))
        }
    }

    private func load() async {
        let assets = Set(groupAssets)
        guard !assets.isEmpty else { histories = [:]; return }
        let h = await PriceHistoryService.fetch(assets: assets, dates: dates)
        guard !Task.isCancelled else { return }
        histories = h.isEmpty ? model.priceHistories : h
    }
}

/// Yatırımlarda grup sayfası (kökte kayıtlı, InvestmentAssetRoute gibi)
struct InvestmentGroupRoute: Hashable {
    var kind: AssetKind
}
