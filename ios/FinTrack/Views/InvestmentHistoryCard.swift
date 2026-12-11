import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Yatırım geçmişi grafiği — ana sayfadaki net varlık çizgisiyle aynı görünüm
/// (mürekkep rengi tek çizgi, hafif alan, parmakla gün seçimi). Tek varlıkta
/// "Değer" (elindekinin o günkü değeri) ve "Fiyat" (birim fiyat, alım/satım
/// noktalarıyla) arasında geçilir; grupta (tüm altın …) yalnız değer.
/// Kullanıcı talebi (11 Ara 2026): her varlığın detayında, fonlar ve kapanan
/// pozisyonlar dahil grafik; tüm altında katmanlı grafik yerine tek çizgi.
struct InvestmentHistoryCard: View {
    @Environment(AppModel.self) private var model
    /// Tek varlık ya da grubun varlıkları
    let assets: Set<String>
    /// Fiyat görünümü (yalnız tek varlıkta)
    var allowPrice = false
    var startInPrice = false

    enum Mode: String, CaseIterable { case value = "Değer", price = "Fiyat" }

    @State private var range: InvestmentGroup.Range = .all
    @State private var mode: Mode = .value
    @State private var histories: [String: [PricePoint]]?
    @State private var selected: Date?
    @State private var didSetMode = false

    private struct P: Identifiable {
        let date: Date
        let day: String
        let value: Double
        /// Değer görünümünde elde kalanın maliyeti
        let cost: Double?
        var id: String { day }
    }

    private struct Trade: Identifiable {
        let id: String
        let date: Date
        let price: Double
        let buy: Bool
    }

    private var single: String? { assets.count == 1 ? assets.first : nil }
    private var first: String? { InvestmentGroup.firstDay(model.investments, assets: assets) }
    private var dates: [String] { InvestmentGroup.dates(range, first: first) }

    private var points: [P] {
        let prices = model.prices
        let at = PriceHistory.resolver(histories: histories ?? model.priceHistories) { prices.price($0) }
        let ds = dates
        if mode == .price, let a = single {
            return ds.compactMap { d in
                let v = at(a, d)
                guard v > 0, let date = DateUtil.parseDay(d) else { return nil }
                return P(date: date, day: d, value: v, cost: nil)
            }
        }
        let pts = InvestmentGroup.timeline(model.investments, assets: assets, dates: ds, priceAt: at)
        guard let i = pts.firstIndex(where: { $0.value > 0 || $0.cost > 0 }) else { return [] }
        return pts[i...].compactMap { p in
            DateUtil.parseDay(p.date).map { P(date: $0, day: p.date, value: p.value, cost: p.cost) }
        }
    }

    private var trades: [Trade] {
        guard mode == .price, let a = single, let from = dates.first else { return [] }
        return model.investments.filter { $0.isLive && $0.asset == a && String($0.date.prefix(10)) >= from }
            .compactMap { t in
                DateUtil.parseDay(String(t.date.prefix(10))).map {
                    Trade(id: t.id, date: $0, price: t.pricePerUnit, buy: t.type == "buy")
                }
            }
    }

    private var rangeText: String {
        switch range {
        case .month: "son 1 ayda"
        case .quarter: "son 3 ayda"
        case .year: "son 1 yılda"
        case .all: "tüm zamanlarda"
        }
    }

    var body: some View {
        let pts = points
        let values = pts.map(\.value)
        let lo = values.min() ?? 0, hi = values.max() ?? 0
        let pick = selected.flatMap { d in pts.min { abs($0.date.timeIntervalSince(d)) < abs($1.date.timeIntervalSince(d)) } }
        let shown = pick ?? pts.last
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                if allowPrice {
                    Picker("Görünüm", selection: $mode) {
                        ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 130)
                }
                Spacer(minLength: 4)
                ForEach(InvestmentGroup.Range.allCases, id: \.self) { r in
                    Button { withAnimation(.snappy(duration: 0.25)) { range = r } } label: {
                        Text(r.rawValue)
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 8).padding(.vertical, 5)
                            .background(range == r ? Color.primary : Color.clear, in: Capsule())
                            .foregroundStyle(range == r ? Color(.systemBackground) : Color.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
            if let shown {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Fmt.currency(shown.value)).font(.title3.weight(.semibold).monospacedDigit())
                        .contentTransition(.numericText(value: shown.value))
                        .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
                    // Değerde: o günkü kâr/zarar (değer − maliyet); fiyatta: dönem başından değişim
                    let base = shown.cost ?? (pts.first?.value ?? shown.value)
                    let diff = Money.sub(shown.value, base)
                    Text("\(diff >= 0 ? "+" : "−")\(Fmt.currency(abs(diff)))")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(diff >= 0 ? Theme.income : Theme.expense)
                        .lineLimit(1).minimumScaleFactor(0.8)
                    Text(pick.map { DateUtil.display($0.day, "d MMM yyyy") }
                         ?? (shown.cost != nil ? "kâr/zarar" : rangeText))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                .animation(.snappy(duration: 0.2), value: shown.value)
            }
            if pts.count < 2 {
                Text(histories == nil ? "Geçmiş fiyatlar yükleniyor…" : "Grafik için yeterli geçmiş yok.")
                    .font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 150)
            } else {
                Chart {
                    ForEach(pts) { p in
                        AreaMark(x: .value("Tarih", p.date), yStart: .value("Alt", lo), yEnd: .value("Değer", p.value))
                            .foregroundStyle(LinearGradient(colors: [Theme.accent.opacity(0.16), Theme.accent.opacity(0.01)],
                                                            startPoint: .top, endPoint: .bottom))
                        LineMark(x: .value("Tarih", p.date), y: .value("Değer", p.value))
                            .foregroundStyle(Theme.accent)
                            .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                    }
                    ForEach(trades) { t in
                        PointMark(x: .value("Tarih", t.date), y: .value("Değer", t.price))
                            .symbolSize(36)
                            .foregroundStyle(t.buy ? Theme.income : Theme.expense)
                    }
                    if let pick {
                        RuleMark(x: .value("Seçili", pick.date))
                            .foregroundStyle(Color.secondary.opacity(0.4))
                            .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        PointMark(x: .value("Seçili", pick.date), y: .value("Değer", pick.value))
                            .symbolSize(90)
                            .foregroundStyle(Theme.accent)
                    }
                }
                .chartYScale(domain: yDomain(lo, hi))
                .chartYAxis(.hidden)
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
                .chartXSelection(value: $selected)
                .sensoryFeedback(.selection, trigger: pick?.date)
                .frame(height: 150)
                .environment(\.locale, Locale(identifier: "tr_TR"))
                .drawIn()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(mode == .price ? "Fiyat" : "Değer") grafiği, bugün \(Fmt.currency(values.last ?? 0))")
                Text(mode == .price
                     ? "Yeşil nokta alım, kırmızı nokta satış. Bir güne bakmak için parmağını grafikte gezdir."
                     : "Bir güne bakmak için parmağını grafikte gezdir.")
                    .font(.caption).foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 4)
        .onAppear {
            if !didSetMode { didSetMode = true; if allowPrice && startInPrice { mode = .price } }
        }
        .task(id: range) { await load() }
    }

    /// Alım/satım noktaları da görünsün diye fiyat görünümünde alan genişler
    private func yDomain(_ lo: Double, _ hi: Double) -> ClosedRange<Double> {
        var l = lo, h = hi
        for t in trades { l = min(l, t.price); h = max(h, t.price) }
        return l...(h == l ? l + 1 : h)
    }

    private func load() async {
        guard !assets.isEmpty else { histories = [:]; return }
        let h = await PriceHistoryService.fetch(assets: assets, dates: dates)
        guard !Task.isCancelled else { return }
        histories = h.isEmpty ? model.priceHistories : h
    }
}
