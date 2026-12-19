import SwiftUI
import FinTrackCore
import FinTrackData

struct CategoryReportRoute: Hashable {}

struct CategoryTxRoute: Hashable {
    var title: String
    var categoryIds: Set<String>
    /// Kategorisiz satırlar (categoryId boş)
    var uncategorized: Bool
    var from: String
    var to: String
    var type: TransactionType
}

/// Kategori raporu: üst kategoriler (alt kategorileriyle), tutar, pay ve
/// geçen aya göre değişim. Web raporlarıyla aynı kural: taksitli alım satın alma
/// ayına tam tutarla, mutabakat ve anapara hareketleri hariç.
struct CategoryReportView: View {
    @Environment(AppModel.self) private var model
    @State private var period = ReportPeriod(.thisMonth)
    @State private var type: TransactionType = .expense
    @State private var expanded: Set<String> = []

    struct Node: Identifiable {
        var id: String
        var category: FinTrackCore.Category?
        var amount: Double
        var previous: Double
        var children: [Node]
        /// Bu düğümün kapsadığı kategori kimlikleri (kendisi + alt ağaç)
        var ids: Set<String>
    }

    var body: some View {
        let (nodes, total, prevTotal) = report()
        VStack(spacing: 0) {
            ReportPeriodBar(period: $period)
                .padding(.horizontal, 16)
                .padding(.top, 8)
            List {
                Section {
                    Picker("Tür", selection: $type) {
                        Text("Gider").tag(TransactionType.expense)
                        Text("Gelir").tag(TransactionType.income)
                    }
                    .pickerStyle(.segmented)
                    VStack(alignment: .leading, spacing: 4) {
                        RollingText(value: total, format: { Fmt.currency($0) }, alignment: .leading)
                            .font(.system(size: 30, weight: .bold).monospacedDigit())
                            .contentTransition(.numericText())
                        if prevTotal > 0 {
                            change(total, prevTotal, suffix: "önceki döneme göre")
                        }
                    }
                    .padding(.vertical, 2)
                }
                if nodes.isEmpty {
                    Section { Text("Bu dönemde \(type == .expense ? "gider" : "gelir") yok.").foregroundStyle(.secondary) }
                } else {
                    Section {
                        ForEach(nodes) { node in
                            if node.children.count > 1 {
                                DisclosureGroup(isExpanded: binding(node.id)) {
                                    ForEach(node.children) { child in
                                        link(child, total: total, parent: node)
                                    }
                                } label: {
                                    row(node, total: total)
                                }
                            } else {
                                link(node, total: total, parent: nil)
                            }
                        }
                    } footer: {
                        Text("Taksitli alımlar satın alma ayına tam tutarla yazılır; mutabakat ve yatırım anaparası hariç.")
                    }
                }
            }
            .homeList()
        }
        .background(Theme.background.ignoresSafeArea())
        .onAppear {
            #if DEBUG
            // `-catperiod allTime|threeMonths|…`: ekran görüntüsü için dönem seç
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-catperiod"), i + 1 < args.count,
               let p = ReportPeriod.Preset(rawValue: args[i + 1]) {
                period = ReportPeriod(p)
            }
            #endif
        }
        .navigationTitle("Kategori raporu")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func link(_ node: Node, total: Double, parent: Node?) -> some View {
        NavigationLink(value: CategoryTxRoute(
            title: node.category?.name ?? (parent?.category.map { "\($0.name) (genel)" } ?? "Kategorisiz"),
            categoryIds: node.ids, uncategorized: node.category == nil && parent == nil,
            from: range.from, to: range.to, type: type)) {
            row(node, total: total, indent: parent != nil)
        }
    }

    private func row(_ node: Node, total: Double, indent: Bool = false) -> some View {
        let share = total > 0 ? node.amount / total : 0
        let color = node.category.map { Color(hex: $0.color) } ?? .gray
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                if let c = node.category {
                    let i = Icons.category(c.icon)
                    IconBadge(symbol: i.symbol, emoji: i.emoji, color: color, size: indent ? 26 : 32)
                } else {
                    IconBadge(symbol: "questionmark", color: .gray, size: indent ? 26 : 32)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(node.category?.name ?? (indent ? "Genel" : "Kategorisiz")).lineLimit(1)
                    // "Tümü"de öncesi yok; her satıra "yeni" yazılmasın
                    if comparable, node.previous > 0 || node.amount > 0 {
                        change(node.amount, node.previous, suffix: nil).font(.caption)
                    }
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 1) {
                    RollingText(value: node.amount, format: { Fmt.currency($0) }).font(.subheadline.monospacedDigit().weight(.semibold))
                    Text("%\((share * 100).rounded().safeInt)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            ProgressView(value: share).tint(color)
        }
        .padding(.leading, indent ? 12 : 0)
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    /// Önceki döneme göre değişim; giderde artış kırmızı, gelirde yeşil.
    @ViewBuilder private func change(_ now: Double, _ before: Double, suffix: String?) -> some View {
        if before <= 0 {
            Text("yeni").font(.caption).foregroundStyle(.secondary)
        } else {
            let pct = (now - before) / before * 100
            let up = pct >= 0
            if abs(pct) < 0.5 {
                Text("değişmedi").font(.caption).foregroundStyle(.secondary)
            } else {
                let good = type == .expense ? !up : up
                HStack(spacing: 3) {
                    Image(systemName: up ? "arrow.up.right" : "arrow.down.right")
                    Text("%\(abs(pct).rounded().safeInt)")
                    if let suffix { Text(suffix).foregroundStyle(.secondary) }
                }
                .font(.caption.monospacedDigit())
                .foregroundStyle(good ? Theme.income : Theme.expense)
            }
        }
    }

    private func binding(_ id: String) -> Binding<Bool> {
        Binding(get: { expanded.contains(id) }, set: { v in
            if v { expanded.insert(id) } else { expanded.remove(id) }
        })
    }

    // MARK: Hesap

    /// "Tümü" dışındaki dönemlerin bir öncekiyle kıyası var
    private var comparable: Bool { period.range() != nil }

    /// Seçili dönemin tarih aralığı ("Tümü" için tüm zamanlar)
    private var range: (from: String, to: String) {
        period.range() ?? (from: "0000-01-01", to: "9999-12-31")
    }

    private func amounts(from: String, to: String) -> [String: Double] {
        let inRange = model.reportTransactions.filter { Calc.isFlow($0) && DateUtil.isInRange($0.date, from, to) }
        return Calc.amountByCategory(inRange, type: type, fx: model.fx)
    }

    /// Üst kategoriler → doğrudan alt kategoriler (alt ağaçlarıyla); tutara göre ↓.
    private func report() -> ([Node], Double, Double) {
        let r = range
        let now = amounts(from: r.from, to: r.to)
        // "Tümü"nün öncesi yok; süren dönem önceki dönemin aynı kesitiyle kıyaslanır
        var prev: [String: Double] = [:]
        if comparable {
            let p = PeriodCompare.previous(r, asOf: DateUtil.today())
            prev = amounts(from: p.from, to: p.to)
        }
        let cats = model.categories
        let byId = Dictionary(cats.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var children: [String: [String]] = [:]
        for c in cats { if let p = c.parentId, byId[p] != nil { children[p, default: []].append(c.id) } }
        func subtree(_ id: String) -> Set<String> {
            var out: Set<String> = [id]
            for ch in children[id] ?? [] { out.formUnion(subtree(ch)) }
            return out
        }
        func sum(_ ids: Set<String>, _ m: [String: Double]) -> Double { Money.sum(ids.compactMap { m[$0] }) }

        var nodes: [Node] = []
        let roots = cats.filter { $0.parentId.map { byId[$0] == nil } ?? true }
        for root in roots {
            let ids = subtree(root.id)
            let amount = sum(ids, now), previous = sum(ids, prev)
            guard amount > 0 || previous > 0 else { continue }
            var kids: [Node] = []
            let own = now[root.id] ?? 0, ownPrev = prev[root.id] ?? 0
            if own > 0 || ownPrev > 0 {
                kids.append(Node(id: root.id + ":own", category: nil, amount: own, previous: ownPrev, children: [], ids: [root.id]))
            }
            for ch in children[root.id] ?? [] {
                let cids = subtree(ch)
                let a = sum(cids, now), p = sum(cids, prev)
                if a > 0 || p > 0 { kids.append(Node(id: ch, category: byId[ch], amount: a, previous: p, children: [], ids: cids)) }
            }
            kids.sort { $0.amount > $1.amount }
            nodes.append(Node(id: root.id, category: root, amount: amount, previous: previous, children: kids, ids: ids))
        }
        // Kategorisiz ya da silinmiş kategoriye ait tutarlar
        let known = Set(cats.map(\.id))
        let orphanNow = Money.sum(now.filter { !known.contains($0.key) }.map(\.value))
        let orphanPrev = Money.sum(prev.filter { !known.contains($0.key) }.map(\.value))
        if orphanNow > 0 || orphanPrev > 0 {
            nodes.append(Node(id: "__none", category: nil, amount: orphanNow, previous: orphanPrev, children: [],
                              ids: Set(now.keys.filter { !known.contains($0) })))
        }
        nodes = nodes.filter { $0.amount > 0 }.sorted { $0.amount > $1.amount }
        // web report-data: toplam yalnız pozitif kategorilerden — yalnız iadesi olan
        // kategori toplamı düşürüp payları %100'ün üstüne çıkarmasın
        return (nodes, Money.sum(now.map(\.value).filter { $0 > 0 }), Money.sum(prev.map(\.value).filter { $0 > 0 }))
    }
}

/// Bir kategorinin (alt ağacıyla) o aydaki işlemleri.
struct CategoryTransactionsView: View {
    @Environment(AppModel.self) private var model
    let route: CategoryTxRoute
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?

    private var txs: [Transaction] {
        return model.reportTransactions.filter { t in
            // Tutar kuralıyla aynı (amountByCategory): yatırım bağlı satırlar hariç
            t.type == route.type && t.icon == nil && Calc.isFlow(t) && DateUtil.isInRange(t.date, route.from, route.to)
                && Calc.categorySlices(t).contains { s in
                    if let c = s.categoryId, !c.isEmpty { return route.categoryIds.contains(c) }
                    return route.uncategorized
                }
        }
    }

    var body: some View {
        let list = txs
        TransactionList(transactions: list, editing: $editing, pendingDelete: $pendingDelete,
                        header: list.isEmpty ? nil : AnyView(summary(list)))
            .overlay { if list.isEmpty { ContentUnavailableView("İşlem yok", systemImage: "tray") } }
            .navigationTitle(route.title)
            .navigationBarTitleDisplayMode(.inline)
            .sheet(item: $editing) { TransactionFormView(editing: $0) }
            .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
    }

    /// İşlem · Ortalama · En büyük (web rapor kategori penceresi, 19 Ara 2026)
    private func summary(_ list: [Transaction]) -> some View {
        let s = CategoryDrilldown.summary(list, fx: model.fx) { c in
            if let c { return route.categoryIds.contains(c) }
            return route.uncategorized
        }
        return HStack(alignment: .top, spacing: 8) {
            tile("İşlem", "\(s.count)", nil)
            tile("Ortalama", Fmt.currency(s.average), nil)
            tile("En büyük", s.largest.map { Fmt.currency($0.amount) } ?? "—", s.largest?.description)
        }
        .accessibilityElement(children: .combine)
    }

    private func tile(_ label: String, _ value: String, _ sub: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.7)
            if let sub, !sub.isEmpty {
                Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
