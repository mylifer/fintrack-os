import SwiftUI
import FinTrackCore
import FinTrackData

/// Dönem sekmeleri (web PeriodTabs): Gün / Hafta / Ay / Yıl / Tümü, seçili sekme
/// kayarak geçer; altta ‹ dönem adı › ile önceki/sonraki döneme gidilir.
struct PeriodBar: View {
    @Binding var period: DatePeriod
    var kinds: [DatePeriod.Kind] = DatePeriod.Kind.allCases
    @Namespace private var ns

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 2) {
                ForEach(kinds, id: \.self) { k in
                    let on = period.kind == k
                    Button {
                        withAnimation(.snappy(duration: 0.3)) { period = DatePeriod(k) }
                    } label: {
                        Text(k.label)
                            .font(.subheadline.weight(on ? .semibold : .medium))
                            .foregroundStyle(on ? Theme.onAccent : .secondary)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background {
                                if on {
                                    Capsule().fill(Theme.accent).matchedGeometryEffect(id: "pill", in: ns)
                                }
                            }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(3)
            .background(Theme.muted, in: Capsule())

            if period.kind != .all {
                HStack {
                    stepButton("chevron.left", "Önceki dönem") { period.offset -= 1 }
                    Spacer()
                    Text(period.title())
                        .font(.subheadline.weight(.semibold))
                        .contentTransition(.numericText(value: Double(period.offset)))
                    Spacer()
                    stepButton("chevron.right", "Sonraki dönem") { period.offset += 1 }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .sensoryFeedback(.selection, trigger: period)
    }

    private func stepButton(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(.snappy) { action() } } label: {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .frame(width: 36, height: 32)
                .background(Theme.muted, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Gelir / Gider / Transfer kutuları ve gelir–gider oran çubuğu (web işlem özeti).
struct FlowSummary: View {
    @Environment(AppModel.self) private var model
    let transactions: [Transaction]
    var showTransfer = true

    var body: some View {
        let real = transactions.filter { $0.plannedRecurringId == nil }
        let flow = Calc.periodFlow(real, from: "0000-01-01", to: "9999-12-31", fx: model.fx)
        let transfer = Money.sum(real.filter { $0.type == .transfer }) { abs(model.fx.baseAmount($0)) }
        let total = flow.income + flow.expense
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                StatBox(label: "Gelir", value: Fmt.currency(flow.income), color: Theme.income, raw: flow.income)
                StatBox(label: "Gider", value: Fmt.currency(flow.expense), color: Theme.expense, raw: flow.expense)
                if showTransfer {
                    StatBox(label: "Transfer", value: Fmt.currency(transfer), color: .secondary, raw: transfer)
                } else {
                    StatBox(label: "Net", value: Fmt.signed(flow.net), color: flow.net < 0 ? Theme.expense : Theme.income, raw: flow.net, signed: true)
                }
            }
            if total > 0 {
                GeometryReader { g in
                    HStack(spacing: 2) {
                        Capsule().fill(Theme.income)
                            .frame(width: max(flow.income > 0 ? 4 : 0, g.size.width * flow.income / total))
                        Capsule().fill(Theme.expense)
                    }
                }
                .frame(height: 6)
                .animation(.smooth, value: flow.income / total)
                .accessibilityHidden(true)
            }
            HStack {
                Text("\(real.count) işlem")
                Spacer()
                RollingText(value: flow.net, format: { "Net \(Fmt.signed($0))" })
                    .foregroundStyle(flow.net < 0 ? Theme.expense : Theme.income)
            }
            .font(.caption.weight(.medium).monospacedDigit())
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
        }
    }
}
