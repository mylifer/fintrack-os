import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Kategori dağılımı dilimi (üst kategoriye toplanmış).
struct CategorySlice: Identifiable, Hashable {
    var id: String
    var name: String
    var amount: Double
    var color: Color
}

/// Bu ayın giderleri — halka + açıklama. En büyük 4 kategori, kalanı "Diğer".
struct CategoryDonut: View {
    let slices: [CategorySlice]
    let total: Double
    /// Halka dönerek dolar ve dilim/satır seçilebilir (ana sayfa)
    var animated = false
    @State private var progress: Double = 0
    @State private var angle: Double?
    @State private var picked: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private struct Piece: Identifiable {
        var id: String
        var amount: Double
        var color: Color
    }

    private var sum: Double { Money.sum(slices) { $0.amount } }

    /// Dolum animasyonu: dilimler oranla büyür, kalan şeffaf parça küçülür
    private var pieces: [Piece] {
        let p = animated && !reduceMotion ? progress : 1
        var out = slices.map { Piece(id: $0.id, amount: $0.amount * p, color: $0.color) }
        if p < 1 { out.append(Piece(id: "__rest", amount: sum * (1 - p), color: .clear)) }
        return out
    }

    var body: some View {
        let sel = picked
        HStack(alignment: .center, spacing: 18) {
            Chart(pieces) { s in
                SectorMark(angle: .value("Tutar", s.amount),
                           innerRadius: .ratio(sel == s.id ? 0.56 : 0.62),
                           outerRadius: .ratio(sel == s.id ? 1 : 0.94),
                           angularInset: 1.5)
                    .cornerRadius(3)
                    .foregroundStyle(s.color)
                    .opacity(sel == nil || sel == s.id || s.id == "__rest" ? 1 : 0.35)
            }
            .chartLegend(.hidden)
            .chartAngleSelection(value: $angle)
            .frame(width: 110, height: 110)
            .overlay {
                if let s = slices.first(where: { $0.id == sel }) {
                    Text(share(s.amount))
                        .font(.subheadline.weight(.bold).monospacedDigit())
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 7) {
                ForEach(slices) { s in
                    Button { toggle(s.id) } label: {
                        HStack(spacing: 8) {
                            Circle().fill(s.color).frame(width: 8, height: 8)
                                .scaleEffect(sel == s.id ? 1.5 : 1)
                            Text(s.name).font(.subheadline.weight(sel == s.id ? .semibold : .regular)).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(sel == s.id ? Fmt.currency(s.amount) : share(s.amount))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(sel == s.id ? .primary : .secondary)
                                .contentTransition(.numericText())
                                .lineLimit(1)
                        }
                        .opacity(sel == nil || sel == s.id ? 1 : 0.5)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!animated)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("\(s.name), \(Fmt.currency(s.amount)), \(share(s.amount))")
                }
            }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: sel)
        .sensoryFeedback(.selection, trigger: sel)
        .onChange(of: angle) { _, a in
            guard let a else { return }
            var acc = 0.0
            for s in slices {
                acc += s.amount
                if a <= acc { toggle(s.id); return }
            }
        }
        .onAppear {
            guard animated, progress == 0 else { return }
            withAnimation(.easeOut(duration: 1.0).delay(0.2)) { progress = 1 }
        }
    }

    private func toggle(_ id: String) {
        guard animated else { return }
        picked = picked == id ? nil : id
    }

    private func share(_ v: Double) -> String {
        guard total > 0 else { return "" }
        return "%\((v / total * 100).rounded().safeInt)"
    }
}

/// Son aylar: gelir ve gider yan yana çubuk. Tutarlar gizliyse eksen değeri yok.
struct TrendChart: View {
    let series: [(month: MonthYear, flow: Calc.Flow)]
    /// Çubuklar yükselerek gelir; dokunulan ayın tutarları üstte yazar (ana sayfa)
    var interactive = false
    @State private var grown = false
    @State private var selected: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private struct Point: Identifiable {
        var id: String { "\(key)-\(kind)" }
        var key: String
        var label: String
        var kind: String
        var value: Double
        var isCurrent: Bool
    }

    private var points: [Point] {
        let now = MonthYear.current()
        // Birden fazla yıl varsa etikete yıl eklenir: eksen değeri AD olduğu
        // için "Ara 2025" ile "Ara 2026" aynı çubukta birleşirdi.
        let multiYear = Set(series.map(\.month.year)).count > 1
        return series.flatMap { item -> [Point] in
            let key = String(format: "%04d-%02d", item.month.year, item.month.month)
            let short = String(DateUtil.monthTitle(item.month).prefix(3))
            let label = multiYear ? "\(short) \(item.month.year % 100)" : short
            let cur = item.month == now
            return [Point(key: key, label: label, kind: "Gelir", value: item.flow.income, isCurrent: cur),
                    Point(key: key, label: label, kind: "Gider", value: item.flow.expense, isCurrent: cur)]
        }
    }

    var body: some View {
        let grow = !interactive || grown || reduceMotion
        VStack(alignment: .leading, spacing: 8) {
            if interactive { selectionLine }
            chart(grow: grow)
        }
        .onAppear {
            guard interactive, !grown else { return }
            withAnimation(.spring(response: 0.8, dampingFraction: 0.8).delay(0.15)) { grown = true }
        }
    }

    /// Seçili ayın (yoksa bu ayın) gelir ve gideri
    private var selectionLine: some View {
        let pts = points
        let label = selected ?? pts.last(where: { $0.isCurrent })?.label ?? pts.last?.label
        let inc = pts.first { $0.label == label && $0.kind == "Gelir" }?.value ?? 0
        let exp = pts.first { $0.label == label && $0.kind == "Gider" }?.value ?? 0
        return HStack(spacing: 12) {
            Text(label ?? "").font(.subheadline.weight(.semibold))
            Label(Fmt.currency(inc), systemImage: "arrow.down.left").foregroundStyle(Theme.income)
            Label(Fmt.currency(exp), systemImage: "arrow.up.right").foregroundStyle(Theme.expense)
        }
        .font(.caption.weight(.semibold).monospacedDigit())
        .contentTransition(.numericText())
        .animation(.snappy(duration: 0.25), value: selected)
        .lineLimit(1).minimumScaleFactor(0.8)
    }

    private func chart(grow: Bool) -> some View {
        let sel = selected
        return Chart(points) { p in
            BarMark(x: .value("Ay", p.label), y: .value("Tutar", grow ? p.value : 0), width: .ratio(0.7))
                .foregroundStyle(by: .value("Tür", p.kind))
                .position(by: .value("Tür", p.kind))
                .cornerRadius(4)
                .opacity(sel == nil ? (p.isCurrent ? 1 : 0.75) : (sel == p.label ? 1 : 0.3))
        }
        .chartXSelection(value: interactive ? $selected : .constant(nil))
        .sensoryFeedback(.selection, trigger: selected)
        .chartYScale(domain: 0...max(points.map(\.value).max() ?? 0, 1))
        .chartForegroundStyleScale(["Gelir": Theme.income, "Gider": Theme.expense])
        .chartLegend(position: .top, alignment: .leading, spacing: 8)
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { v in
                AxisGridLine()
                if !Fmt.amountsHidden, let d = v.as(Double.self) {
                    AxisValueLabel { Text(Self.compact(d)) }
                }
            }
        }
        .frame(height: 170)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
    }

    private var accessibilitySummary: String {
        series.map { "\(DateUtil.monthTitle($0.month)): gelir \(Fmt.whole($0.flow.income)), gider \(Fmt.whole($0.flow.expense))" }
            .joined(separator: "; ")
    }

    /// 12.500 → "12,5B", 1.250.000 → "1,3M" (eksen etiketi)
    static func compact(_ v: Double) -> String {
        let a = abs(v)
        let (n, suffix): (Double, String) = a >= 1_000_000 ? (v / 1_000_000, "M") : a >= 1_000 ? (v / 1_000, "B") : (v, "")
        let s = n.truncatingRemainder(dividingBy: 1) == 0 || abs(n) >= 100
            ? String(format: "%.0f", n) : String(format: "%.1f", n)
        return s.replacingOccurrences(of: ".", with: ",") + suffix
    }
}

/// Hesap bakiyesinin son 90 günü — eksensiz mini çizgi. Tutarlar gizliyse çizilmez.
struct BalanceSparkline: View {
    @Environment(AppModel.self) private var model
    let account: Account
    var days = 90

    var body: some View {
        if !Fmt.amountsHidden {
            let current = model.balances[account.id] ?? account.initialBalance
            let points = Calc.balanceHistory(account, current: current, posted: Calc.excludeFuture(model.transactions),
                                             fx: model.fx, days: days)
            let values = points.map(\.balance)
            if let lo = values.min(), let hi = values.max(), hi > lo {
                let color = (values.last ?? 0) >= (values.first ?? 0) ? Theme.income : Theme.expense
                Chart(Array(points.enumerated()), id: \.offset) { i, p in
                    AreaMark(x: .value("Gün", i), yStart: .value("Alt", lo), yEnd: .value("Bakiye", p.balance))
                        .foregroundStyle(LinearGradient(colors: [color.opacity(0.25), color.opacity(0.02)],
                                                        startPoint: .top, endPoint: .bottom))
                        .interpolationMethod(.stepEnd)
                    LineMark(x: .value("Gün", i), y: .value("Bakiye", p.balance))
                        .foregroundStyle(color)
                        .lineStyle(StrokeStyle(lineWidth: 1.5))
                        .interpolationMethod(.stepEnd)
                }
                .chartXAxis(.hidden)
                .chartYAxis(.hidden)
                .chartYScale(domain: lo...hi)
                .frame(height: 44)
                .accessibilityLabel("Son \(days) günde bakiye \(Fmt.currency(values.first ?? 0, account.currency)) → \(Fmt.currency(values.last ?? 0, account.currency))")
            }
        }
    }
}
