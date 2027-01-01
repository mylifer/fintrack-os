import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// Abonelikler — "abonelik" etiketli giderlerden türetilir (web /subscriptions).
/// Şablon değil: her ödeme kullanıcının girdiği işlemdir.
struct SubscriptionsContent: View {
    @Environment(AppModel.self) private var model
    @State private var sort = SubscriptionSort.cost
    /// Takvimde seçilen ay (YYYY-MM); boşken bekleyen yenilemesi olan ilk ay
    @State private var pickedMonth: String?
    @State private var pickedDay: String?

    var body: some View {
        let summary = Subscriptions.summarize(model.transactions, fx: model.fx)
        let today = DateUtil.today()
        let next = SubscriptionRenewals.next(summary.groups, recurring: model.recurring, today: today, fx: model.fx)
        let groups = sorted(summary.groups, next: next)
        List {
            if summary.serviceCount > 0 {
                Section { stats(summary) }
                if let banner = riseBanner(summary.groups) {
                    Section { banner }
                }
                renewals(summary.groups, today: today)
                Section("Son 12 ay") { history }
                Section {
                    ForEach(groups) { g in
                        NavigationLink(value: SubscriptionKey(key: g.key)) { SubscriptionRow(group: g, next: next[g.key], today: today) }
                    }
                } header: {
                    HStack {
                        Text("Servisler")
                        Spacer()
                        Picker("Sırala", selection: $sort) {
                            ForEach(SubscriptionSort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .textCase(nil)
                    }
                }
            }
        }
        .homeList()
        .overlay {
            if summary.serviceCount == 0 {
                ContentUnavailableView {
                    Label("Henüz abonelik yok", systemImage: "repeat.circle")
                } description: {
                    Text("Netflix, Spotify gibi ödemeleri eklerken \"Abonelik\"i aç; burada toplanır, zamlar yakalanır.")
                }
            }
        }
    }

    private func sorted(_ groups: [SubscriptionGroup], next: [String: SubscriptionCalendarItem]) -> [SubscriptionGroup] {
        switch sort {
        case .cost: groups
        // Yenilemesi beklenmeyen (bitmiş) abonelikler sona
        case .next: groups.sorted { (next[$0.key]?.date ?? "9999") < (next[$1.key]?.date ?? "9999") }
        case .last: groups.sorted { $0.lastDate > $1.lastDate }
        }
    }

    // MARK: Yenileme takvimi (web SubscriptionCalendar)

    @ViewBuilder private func renewals(_ groups: [SubscriptionGroup], today: String) -> some View {
        let month = pickedMonth ?? openMonth(groups, today: today)
        let items = SubscriptionRenewals.calendar(groups, recurring: model.recurring, month: month, today: today, fx: model.fx)
        let waiting = items.filter { $0.kind != .paid }
        // Bekleyenler üstte: ay sonunda liste ödenmişlerle başlamasın
        let paid = items.filter { $0.kind == .paid }
        let shown: [SubscriptionCalendarItem] = pickedDay == nil ? waiting + paid : items.filter { $0.date == pickedDay }
        let byKey = Dictionary(groups.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
        Section {
            SubscriptionMonthGrid(month: month, today: today, items: items, groups: byKey, selected: $pickedDay) { step in
                pickedMonth = String(SubscriptionRenewals.addMonths(month + "-01", step, anchor: 1).prefix(7))
                pickedDay = nil
            }
            if shown.isEmpty {
                Text("Bu ayda abonelik ödemesi yok.").font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(shown) { i in
                NavigationLink(value: SubscriptionKey(key: i.groupKey)) {
                    RenewalRow(item: i, group: byKey[i.groupKey], today: today)
                }
            }
        } header: {
            Text("Yenileme takvimi")
        } footer: {
            VStack(alignment: .leading, spacing: 2) {
                if !waiting.isEmpty {
                    Text("\(waiting.count) yenileme · \(Fmt.whole(Money.sum(waiting) { $0.amountTry }))")
                }
                if shown.contains(where: { $0.kind == .estimate }) {
                    Text("Günler ve tutarlar son ödemelerine göre tahmin edilir.")
                }
            }
        }
    }

    /// Bu ayda bekleyen yenileme kalmadıysa takvim gelecek ayla açılır
    private func openMonth(_ groups: [SubscriptionGroup], today: String) -> String {
        let month = String(today.prefix(7))
        let left = SubscriptionRenewals.calendar(groups, recurring: model.recurring, month: month, today: today, fx: model.fx)
            .contains { $0.kind != .paid }
        return left ? month : String(SubscriptionRenewals.addMonths(today, 1, anchor: 1).prefix(7))
    }

    private func stats(_ s: SubscriptionsSummary) -> some View {
        HStack(spacing: 0) {
            tile("Bu ay", Fmt.whole(s.monthTotalTry))
            Divider().frame(height: 32)
            tile("Aylık tahmini", Fmt.whole(s.monthlyEstimateTry))
            Divider().frame(height: 32)
            tile("Abonelik", "\(s.serviceCount)")
        }
    }

    private func tile(_ label: String, _ value: String) -> some View {
        VStack(spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    /// Son 3 ayda zam gelen abonelikler (web: fiyat değişimi ≥ %1, 90 gün).
    private func riseBanner(_ groups: [SubscriptionGroup]) -> AnyView? {
        guard let t = DateUtil.parseDay(DateUtil.today()),
              let from = DateUtil.calendar.date(byAdding: .day, value: -90, to: t) else { return nil }
        let cutoff = DateUtil.day(from)
        let rises = groups.filter { ($0.priceChange?.date ?? "") >= cutoff }
        guard !rises.isEmpty else { return nil }
        let extra = rises.reduce(0.0) { acc, g in
            acc + model.fx.toBaseTry(g.priceChange!.to - g.priceChange!.from, g.currency)
        }
        let names = rises.map { "\($0.name) +%\($0.priceChange!.pct.rounded().safeInt)" }.joined(separator: ", ")
        return AnyView(
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Son 3 ayda \(rises.count) aboneliğe zam geldi — aylık +\(Fmt.whole(extra))")
                        .font(.subheadline.weight(.semibold))
                    Text(names).font(.caption).foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "arrow.up.forward.circle.fill").foregroundStyle(Theme.warning)
            }
        )
    }

    private var history: some View {
        let months = Subscriptions.subscriptionMonthlyHistory(model.transactions, months: 12, fx: model.fx)
        let avg = months.isEmpty ? 0 : Money.sum(months) { $0.totalTry } / Double(months.count)
        return VStack(alignment: .leading, spacing: 8) {
            Chart(months, id: \.month) { m in
                BarMark(x: .value("Ay", String(m.month.suffix(2))), y: .value("Tutar", m.totalTry), width: .ratio(0.6))
                    .foregroundStyle(Theme.accent.gradient)
                    .cornerRadius(3)
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { v in
                    AxisGridLine()
                    if !Fmt.amountsHidden, let d = v.as(Double.self) { AxisValueLabel { Text(TrendChart.compact(d)) } }
                }
            }
            .chartXAxis {
                AxisMarks { v in
                    AxisValueLabel {
                        if let s = v.as(String.self), let m = Int(s) {
                            Text(DateUtil.calendar.shortMonthSymbols[m - 1].prefix(3))
                        }
                    }
                }
            }
            .frame(height: 140)
            .accessibilityLabel("Son 12 ayın abonelik harcaması, aylık ortalama \(Fmt.whole(avg))")
            Text("Aylık ortalama \(Fmt.whole(avg))").font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// NavigationLink değeri (String başka yerde kullanılıyor)
struct SubscriptionKey: Hashable { let key: String }

enum SubscriptionSort: String, CaseIterable {
    case cost = "Tutar", next = "Yenileme", last = "Son ödeme"
}

/// Abonelik ikonu: işlem satırındaki sırayla aynı — marka → addaki bilinen marka →
/// ödemenin alıcısı. Logo gelmezse (ya da "Çevrimiçi logolar" kapalıysa) baş harf.
struct SubscriptionIcon: View {
    @Environment(AppModel.self) private var model
    let group: SubscriptionGroup
    var size: CGFloat = 36

    var body: some View {
        LogoTile(domain: domain, size: size) {
            MonogramTile(name: group.name, color: group.brand.map { Color(hex: $0.colorHex) } ?? Color(.systemGray),
                         size: size, filled: true)
        }
        .accessibilityHidden(true)
    }

    private var domain: String? {
        if let b = group.brand { return Logos.subscriptionDomains[b.key] }
        if let d = Logos.brandDomain(group.name) { return d }
        guard let id = group.txs.first(where: { $0.recipientId != nil })?.recipientId,
              let p = model.person(id) else { return nil }
        return Logos.personDomain(name: p.name, url: p.url)
    }
}

/// Ay ızgarası: yenileme / ödeme olan günlerde abonelik ikonu, dokununca o gün
private struct SubscriptionMonthGrid: View {
    let month: String
    let today: String
    let items: [SubscriptionCalendarItem]
    let groups: [String: SubscriptionGroup]
    @Binding var selected: String?
    var onStep: (Int) -> Void

    private static let weekdays = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]

    /// Pazartesi başlar; baştaki boşluklar nil
    private var cells: [String?] {
        guard let first = DateUtil.parseDay(month + "-01"),
              let days = DateUtil.calendar.range(of: .day, in: .month, for: first)?.count else { return [] }
        let lead = (DateUtil.calendar.component(.weekday, from: first) + 5) % 7
        return Array(repeating: nil, count: lead) + (1...days).map { month + String(format: "-%02d", $0) }
    }

    var body: some View {
        let byDay = Dictionary(grouping: items, by: \.date)
        let grid = cells
        VStack(spacing: 8) {
            HStack {
                step("chevron.left", "Önceki ay", -1)
                Spacer()
                Text(DateUtil.display(month + "-01", "LLLL yyyy").capitalized(with: Locale(identifier: "tr_TR")))
                    .font(.headline)
                Spacer()
                step("chevron.right", "Sonraki ay", 1)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 4) {
                ForEach(Self.weekdays, id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                ForEach(grid.indices, id: \.self) { i in
                    if let d = grid[i] { cell(d, byDay[d] ?? []) } else { Color.clear.frame(height: 48) }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func step(_ symbol: String, _ label: String, _ n: Int) -> some View {
        Button { onStep(n) } label: { Image(systemName: symbol).frame(width: 44, height: 36).contentShape(Rectangle()) }
            .buttonStyle(.borderless)
            .accessibilityLabel(label)
    }

    private func cell(_ d: String, _ list: [SubscriptionCalendarItem]) -> some View {
        let isToday = d == today
        return Button { selected = selected == d ? nil : d } label: {
            VStack(spacing: 3) {
                Text(String(Int(d.suffix(2)) ?? 0))
                    .font(.caption.monospacedDigit().weight(isToday || !list.isEmpty ? .semibold : .regular))
                    .foregroundStyle(isToday ? Theme.onAccent : list.isEmpty ? Color.secondary : Color.primary)
                    .frame(minWidth: 20, minHeight: 18)
                    .background { if isToday { Capsule().fill(Theme.accent) } }
                HStack(spacing: 2) {
                    if let first = list.first, let g = groups[first.groupKey] { SubscriptionIcon(group: g, size: 18) }
                    if list.count > 1 { Text("+\(list.count - 1)").font(.caption).foregroundStyle(.secondary) }
                }
                .frame(height: 18)
                .opacity(list.allSatisfy { $0.kind == .paid } ? 0.5 : 1)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(list.isEmpty ? Color.clear : Theme.muted, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay {
                if selected == d { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.accent, lineWidth: 2) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(list.isEmpty)
        .accessibilityLabel(DateUtil.display(d, "d MMMM") + (list.isEmpty ? "" : ": " + list.map(\.name).joined(separator: ", ")))
    }
}

private struct RenewalRow: View {
    let item: SubscriptionCalendarItem
    let group: SubscriptionGroup?
    let today: String

    var body: some View {
        HStack(spacing: 12) {
            if let group { SubscriptionIcon(group: group, size: 30) }
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name).font(.subheadline).lineLimit(1)
                Text(DateUtil.display(item.date, "d MMMM EEEE") + " · "
                     + (item.kind == .paid ? "ödendi" : SubscriptionRenewals.untilLabel(item.date, today: today)))
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(Fmt.currency(item.amount, item.currency)).font(.subheadline.monospacedDigit().weight(.medium))
        }
        .opacity(item.kind == .paid ? 0.6 : 1)
        .accessibilityElement(children: .combine)
    }
}

struct SubscriptionRow: View {
    let group: SubscriptionGroup
    let next: SubscriptionCalendarItem?
    let today: String

    var body: some View {
        HStack(spacing: 12) {
            SubscriptionIcon(group: group)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(group.name).lineLimit(1)
                    if let p = group.priceChange {
                        Text("Zam +%\(p.pct.rounded().safeInt)")
                            .font(.caption.bold())
                            .padding(.horizontal, 6).padding(.vertical, 1)
                            .foregroundStyle(Theme.warning)
                            .background(Theme.warning.opacity(0.15), in: Capsule())
                    }
                }
                Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                RollingText(value: group.latestAmount, format: { Fmt.currency($0, group.currency) })
                    .font(.body.monospacedDigit().weight(.semibold))
                Text("son ödeme").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var subtitle: String {
        guard let next else { return "Yenileme beklenmiyor · son \(DateUtil.display(group.lastDate, "d MMM"))" }
        return "Yenileme \(DateUtil.display(next.date, "d MMM")) · \(SubscriptionRenewals.untilLabel(next.date, today: today))"
    }
}

struct SubscriptionDetailView: View {
    @Environment(AppModel.self) private var model
    let key: String
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?

    var body: some View {
        if let g = Subscriptions.findSubscriptionGroup(model.transactions, key: key, fx: model.fx) {
            let today = DateUtil.today()
            let next = SubscriptionRenewals.next([g], recurring: model.recurring, today: today, fx: model.fx)[g.key]
            TransactionList(transactions: g.txs, editing: $editing, pendingDelete: $pendingDelete)
                .safeAreaInset(edge: .top) {
                    HStack(spacing: 14) {
                        SubscriptionIcon(group: g, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            RollingText(value: g.latestAmount, format: { Fmt.currency($0, g.currency) })
                                .font(.title2.bold().monospacedDigit())
                            Text("Aylık tahmini \(Fmt.whole(g.monthlyEstimateTry)) · toplam \(Fmt.whole(g.totalTry)) · \(g.count) ödeme")
                                .font(.caption).foregroundStyle(.secondary)
                            if let next {
                                Text("Yenileme \(DateUtil.display(next.date, "d MMMM")) · \(SubscriptionRenewals.untilLabel(next.date, today: today))")
                                    .font(.caption)
                            }
                        }
                        Spacer()
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .background(.bar)
                }
                .navigationTitle(g.name)
                .navigationBarTitleDisplayMode(.inline)
                .sheet(item: $editing) { TransactionFormView(editing: $0) }
                .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
        } else {
            ContentUnavailableView("Abonelik bulunamadı", systemImage: "questionmark.circle")
        }
    }
}
