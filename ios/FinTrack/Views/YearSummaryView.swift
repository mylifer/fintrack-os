import SwiftUI
import FinTrackCore
import FinTrackData

/// Yıl Özeti (web /reports/yearly): ne kazandın, ne harcadın, ne kadar biriktirdin;
/// ay ay gelir-gider, kategoriler, yerler, bankalara ödenen, en büyük giderler. Yalnız okur.
struct YearSummaryView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("fintrack.includeFundGain") private var includeFundGain = true
    @State private var year = YearSummary.defaultYear()
    @State private var cached: (year: Int, value: YearSummary, fees: BankFees.Summary)?

    /// derivedStamp her veri değişikliğinden sonraki türetimde artar
    private var key: String { "\(year)|\(model.derivedStamp)|\(DateUtil.today())|\(includeFundGain)" }
    private var thisYear: Int { Int(DateUtil.today().prefix(4)) ?? year }

    var body: some View {
        List {
            Section {
                HStack {
                    Button { year -= 1 } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Önceki yıl")
                    Spacer()
                    Text(String(year)).font(.headline)
                    Spacer()
                    Button { year += 1 } label: { Image(systemName: "chevron.right") }
                        .accessibilityLabel("Sonraki yıl")
                        .disabled(year >= thisYear)
                }
                .buttonStyle(.borderless)
                if let c = current, c.value.partial {
                    Label("Yıl sürüyor · kıyas: 1 Oca – \(DateUtil.display(DateUtil.today(), "d MMM"))",
                          systemImage: "calendar.badge.clock")
                        .font(.caption).foregroundStyle(Theme.warning)
                }
            }
            if let c = current {
                if c.value.txCount == 0 {
                    ContentUnavailableView("\(String(year)) yılında kayıt yok", systemImage: "calendar",
                                           description: Text("Başka bir yıl seç ya da işlem ekle."))
                } else {
                    content(c.value, c.fees)
                }
            } else {
                Section { ProgressView().frame(maxWidth: .infinity) }
            }
        }
        .homeList()
        .navigationTitle("Yıl özeti")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let c = current, c.value.txCount > 0 {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: shareText(c.value, c.fees)) { Image(systemName: "square.and.arrow.up") }
                        .accessibilityLabel("Özeti paylaş")
                        .disabled(Fmt.amountsHidden)
                }
            }
        }
        .task(id: key) {
            // Yıl okları art arda basılınca hesaplar yığılmasın
            if cached != nil { try? await Task.sleep(for: .milliseconds(150)) }
            guard !Task.isCancelled else { return }
            let report = model.reportTransactions, raw = model.transactions, fx = model.fx, y = year
            let people = model.people, categories = model.categories, accounts = model.accounts, pnl = includeFundGain
            let (value, fees) = await Task.detached(priority: .userInitiated) {
                (YearSummary.build(report, year: y, people: people, fx: fx, includeRealizedPnl: pnl),
                 BankFees.build(raw, year: y, categories: categories, accounts: accounts, fx: fx))
            }.value
            guard !Task.isCancelled else { return }
            cached = (y, value, fees)
        }
    }

    /// Başka yılın sonucu gösterilmez; aynı yılınki yeniden hesaplanırken ekranda kalır.
    private var current: (value: YearSummary, fees: BankFees.Summary)? {
        guard let c = cached, c.year == year else { return nil }
        return (c.value, c.fees)
    }

    // MARK: İçerik

    @ViewBuilder private func content(_ s: YearSummary, _ fees: BankFees.Summary) -> some View {
        let cur = s.current, prev = s.previous
        Section {
            AdaptiveStack(spacing: 12) {
                kpi("Kazandığın", Fmt.currency(cur.income), Theme.income) {
                    delta(cur.income, prev?.income, goodWhenUp: true)
                }
                kpi("Harcadığın", Fmt.currency(cur.expense), Theme.expense) {
                    delta(cur.expense, prev?.expense, goodWhenUp: false)
                }
            }
            AdaptiveStack(spacing: 12) {
                kpi(cur.net < 0 ? "Fazla harcadığın" : "Biriktirdiğin", Fmt.currency(abs(cur.net)),
                    cur.net < 0 ? Theme.expense : .primary) {
                    if let r = cur.savingsRate {
                        Text(cur.net < 0 ? "Gelirinden fazla harcadın" : "Gelirinin %\(r.rounded().safeInt) kadarı")
                    } else {
                        Text("Gelir kaydı yok")
                    }
                    if let prev { Text("Geçen yıl \(Fmt.currency(prev.net))") }
                }
                kpi("En çok harcadığın ay", s.topMonth.map { monthName($0.month) } ?? "—", .primary) {
                    if let t = s.topMonth { Text(Fmt.currency(t.expense)) }
                    Text("Aylık ortalama \(Fmt.whole(s.avgExpense))")
                }
            }
        } footer: {
            Text("\(s.txCount) işlem")
        }

        Section {
            let shown = s.months.filter { !$0.future }
            let top = shown.map { max($0.income, $0.expense) }.max() ?? 0
            ForEach(shown) { m in
                AdaptiveStack(spacing: 12) {
                    Text(monthName(m.month)).font(.subheadline).foregroundStyle(.secondary)
                        .frame(minWidth: 66, alignment: .leading)
                    VStack(spacing: 5) {
                        bar(m.income, of: top, Theme.income)
                        bar(m.expense, of: top, Theme.expense)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 5)
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(Fmt.whole(m.income)).foregroundStyle(Theme.income)
                        Text(Fmt.whole(m.expense)).foregroundStyle(Theme.expense)
                    }
                    .font(.footnote.monospacedDigit())
                    .lineLimit(1)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(monthName(m.month)): gelir \(Fmt.whole(m.income)), gider \(Fmt.whole(m.expense))")
            }
        } header: {
            Text("Ay ay gelir ve gider")
        } footer: {
            if let b = s.bestMonth { Text("En çok biriktirdiğin ay \(monthName(b.month)): \(Fmt.currency(b.net))") }
        }

        if !s.categories.isEmpty {
            Section("En çok harcadığın kategoriler") {
                ForEach(s.categories.prefix(8)) { c in
                    NavigationLink(value: CategoryTxRoute(title: name(c.categoryId),
                                                          categoryIds: c.categoryId.map { [$0] } ?? [],
                                                          uncategorized: c.categoryId == nil,
                                                          from: "\(s.year)-01-01", to: "\(s.year)-12-31",
                                                          type: .expense)) {
                        categoryRow(c)
                    }
                }
            }
        }

        if !s.places.isEmpty {
            Section("En çok harcadığın yerler") {
                ForEach(s.places) { p in
                    AmountRow {
                        IconBadge(symbol: "storefront", color: .gray, size: 32)
                    } title: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).lineLimit(1)
                            Text("\(p.count) harcama").font(.footnote).foregroundStyle(.secondary)
                        }
                    } trailing: {
                        amount(p.amount)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }

        if fees.total > 0 {
            Section {
                ForEach(fees.kinds) { k in
                    LabeledContent(k.kind.label) {
                        Text(Fmt.currency(k.amount)).monospacedDigit()
                    }
                }
                LabeledContent("Toplam") {
                    Text(Fmt.currency(fees.total)).monospacedDigit().fontWeight(.semibold).foregroundStyle(.primary)
                }
            } header: {
                Text("Bankalara ödediğin")
            }
        }

        if !s.largest.isEmpty {
            Section("En büyük giderler") {
                ForEach(s.largest) { t in
                    let cat = model.category(t.categoryId)
                    AmountRow {
                        categoryIcon(cat, size: 36)
                    } title: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.description.isEmpty ? (cat?.name ?? "Gider") : t.description).lineLimit(1)
                            Text(DateUtil.display(t.date, "d MMMM") + (cat.map { " · \($0.name)" } ?? ""))
                                .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                        }
                    } trailing: {
                        amount(model.fx.baseAmount(t))
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    // MARK: Parçalar

    private func categoryRow(_ c: YearSummary.CategoryRow) -> some View {
        AmountRow(spacing: 10) {
            categoryIcon(model.category(c.categoryId), size: 32)
        } title: {
            VStack(alignment: .leading, spacing: 2) {
                Text(name(c.categoryId)).lineLimit(1)
                HStack(spacing: 4) {
                    Text("%\(c.share.rounded().safeInt)").foregroundStyle(.secondary)
                    if let change = c.change?.rounded().safeInt, change != 0 {
                        Text("\(change > 0 ? "▲" : "▼") %\(abs(change))")
                            .foregroundStyle(change > 0 ? Theme.expense : Theme.income)
                    }
                }
                .font(.footnote.monospacedDigit())
            }
        } trailing: {
            amount(c.amount)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func categoryIcon(_ c: FinTrackCore.Category?, size: CGFloat) -> some View {
        if let c {
            let i = Icons.category(c.icon)
            IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color), size: size)
        } else {
            IconBadge(symbol: "tag", color: .gray, size: size)
        }
    }

    private func amount(_ v: Double) -> some View {
        RollingText(value: v, format: { Fmt.currency($0) })
            .font(.subheadline.monospacedDigit().weight(.semibold))
            .lineLimit(1)
    }

    private func bar(_ v: Double, of top: Double, _ color: Color) -> some View {
        GeometryReader { g in
            Capsule().fill(color).frame(width: top > 0 ? max(0, v / top) * g.size.width : 0)
        }
        .frame(height: 6)
    }

    private func kpi<Extra: View>(_ title: String, _ value: String, _ color: Color,
                                  @ViewBuilder extra: () -> Extra) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.footnote).foregroundStyle(.secondary)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.75)
            VStack(alignment: .leading, spacing: 1) { extra() }
                .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                .padding(.top, 2)
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }

    /// Geçen yıla göre % değişim; gelir için artış iyi, gider için kötü.
    @ViewBuilder private func delta(_ current: Double, _ prev: Double?, goodWhenUp: Bool) -> some View {
        if let prev, let pct = MonthlySummary.pctChange(current, prev) {
            let r = pct.rounded().safeInt
            if r == 0 {
                Text("Geçen yılla aynı")
            } else {
                (Text("Geçen yıl: ")
                 + Text("\(r > 0 ? "▲" : "▼") %\(abs(r))").fontWeight(.semibold)
                    .foregroundStyle((r > 0) == goodWhenUp ? Theme.income : Theme.expense))
            }
        } else {
            Text("Geçen yıl kayıt yok")
        }
    }

    private func name(_ id: String?) -> String { model.category(id)?.name ?? "Kategorisiz" }
    private func monthName(_ m: String) -> String { DateUtil.display("\(m)-01", "LLLL") }

    private func shareText(_ s: YearSummary, _ fees: BankFees.Summary) -> String {
        var lines = ["FinTrack · \(s.year) özeti" + (s.partial ? " (\(DateUtil.display(DateUtil.today(), "d MMMM")) tarihine kadar)" : ""),
                     "Kazandığın: \(Fmt.currency(s.current.income))",
                     "Harcadığın: \(Fmt.currency(s.current.expense))",
                     "\(s.current.net < 0 ? "Fazla harcadığın" : "Biriktirdiğin"): \(Fmt.currency(abs(s.current.net)))"]
        if let t = s.topMonth { lines.append("En çok harcadığın ay: \(monthName(t.month)) (\(Fmt.currency(t.expense)))") }
        if fees.total > 0 { lines.append("Bankalara ödediğin: \(Fmt.currency(fees.total))") }
        if !s.categories.isEmpty {
            lines.append("")
            lines.append("Kategoriler:")
            lines += s.categories.prefix(8).map { "• \(name($0.categoryId)): \(Fmt.currency($0.amount))" }
        }
        return lines.joined(separator: "\n")
    }
}
