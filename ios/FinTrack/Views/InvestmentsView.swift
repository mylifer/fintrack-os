import SwiftUI
import FinTrackCore
import FinTrackData

/// Portföy (web InvestmentBoard): özet, dönem sekmeleri, getiri (gerçekleşen /
/// gerçekleşmemiş K/Z, XIRR), dağılım, sıralanabilir varlıklar, kapanan
/// pozisyonlar ve işlem geçmişi. Alım/satım buradan da yapılır.
struct InvestmentsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var trade: TradeRoute?
    @State private var period = DatePeriod(.all)
    @AppStorage("fintrack.investSort") private var sortRaw = HoldingSort.value.rawValue
    @State private var showAllTx = false
    /// Dönem başı/sonu fiyatları için geçmiş seriler (web usePeriodStats)
    @State private var periodHistories: [String: [PricePoint]] = [:]

    enum HoldingSort: String, CaseIterable {
        case value, pnl, pnlPct, day, cost, name
        var label: String {
            switch self {
            case .value: "Değer"
            case .pnl: "Kâr/Zarar"
            case .pnlPct: "Kâr/Zarar %"
            case .day: "Bugün"
            case .cost: "Maliyet"
            case .name: "Ad"
            }
        }
    }

    private var sort: HoldingSort { HoldingSort(rawValue: sortRaw) ?? .value }

    /// Fiyatı olan varlıklar (web: toplamlar yalnız fiyatlı satırlardan)
    private var priced: [Holding] { model.holdings.filter(\.hasPrice) }

    private var groups: [(kind: AssetKind, items: [Holding], value: Double)] {
        AssetKind.allCases.compactMap { k in
            let items = sorted(model.holdings.filter { $0.kind == k })
            return items.isEmpty ? nil : (k, items, Money.sum(items) { $0.currentValue })
        }
        .sorted { $0.value > $1.value }
    }

    /// web shared.ts dayPct: (fiyat − önceki) / önceki
    private func dayPct(_ h: Holding) -> Double? {
        guard let prev = model.prices.prevPrice(h.asset), prev > 0, h.currentPrice > 0 else { return nil }
        return (h.currentPrice - prev) / prev * 100
    }

    private func sorted(_ hs: [Holding]) -> [Holding] {
        switch sort {
        case .value: hs.sorted { $0.currentValue > $1.currentValue }
        case .pnl: hs.sorted { $0.pnl > $1.pnl }
        case .pnlPct: hs.sorted { $0.pnlPercent > $1.pnlPercent }
        case .day: hs.sorted { (dayPct($0) ?? -.infinity) > (dayPct($1) ?? -.infinity) }   // web: yüzdeye göre
        case .cost: hs.sorted { $0.totalCost > $1.totalCost }
        case .name: hs.sorted { Asset.label($0.asset).localizedCompare(Asset.label($1.asset)) == .orderedAscending }
        }
    }

    /// Seçili dönemin K/Z'si (web usePeriodStats): dönem başı değer, dönem içi
    /// alım/satım akışları, Modified Dietz yüzdesi. Tüm zamanlarda nil.
    private var periodTotals: PeriodTotals? {
        guard let r = period.range() else { return nil }
        return InvestmentPeriod.totals(model.investments, from: r.from, to: r.to, today: DateUtil.today(),
                                       prices: model.prices, histories: periodHistories,
                                       liveDaily: period.kind == .daily && period.offset == 0)
    }

    private func loadPeriodHistories() async {
        guard let r = period.range() else { periodHistories = [:]; return }
        let today = DateUtil.today()
        let lead = TRHolidays.addDaysIso(r.from, -InvestmentPeriod.leadDays)
        var dates = [lead, InvestmentPeriod.dayBefore(r.from)]
        if r.to < today { dates.append(r.to) }
        let assets = Set(model.investments.filter { $0.isLive && String($0.date.prefix(10)) <= r.to }.map(\.asset))
        let h = await PriceHistoryService.fetch(assets: assets, dates: dates, today: today)
        guard !Task.isCancelled else { return }
        periodHistories = h
    }

    private var periodTxs: [InvestmentTransaction] {
        let r = period.range()
        return model.investments
            .filter { t in r.map { DateUtil.isInRange(t.date, $0.from, $0.to) } ?? true }
            .sorted { $0.date != $1.date ? $0.date > $1.date : $0.createdAt > $1.createdAt }
    }

    var body: some View {
        let closed = InvestmentReturns.closedPositions(model.investments).filter { c in
            period.range().map { DateUtil.isInRange(c.lastSell, $0.from, $0.to) } ?? true
        }
        ScrollViewReader { proxy in
        List {
            if !model.investments.isEmpty {
                Section { summary } footer: { pricesFooter }
                Section {
                    PeriodBar(period: $period)
                        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                        .listRowBackground(Color.clear)
                }
                Section { returnsCard } header: {
                    Text(period.kind == .all ? "Getiri" : "Getiri · \(period.title())")
                }
                if groups.count > 1 && period.kind == .all {
                    Section("Dağılım") {
                        CategoryDonut(slices: groups.map {
                            CategorySlice(id: $0.kind.rawValue, name: $0.kind.label, amount: $0.value, color: $0.kind.color)
                        }, total: model.investValue)
                        .padding(.vertical, 4)
                    }
                }
                if sort == .value {
                    ForEach(groups, id: \.kind) { g in
                        Section {
                            // Birden çok türde ilk satır tüm grubun sayfasını açar (kullanıcı seçimi A;
                            // başlıktaki bağlantı fark edilmiyordu)
                            if g.items.count > 1 {
                                NavigationLink(value: InvestmentGroupRoute(kind: g.kind)) { GroupTotalRow(kind: g.kind, items: g.items) }
                                    .id("group-\(g.kind.rawValue)")
                            }
                            ForEach(g.items, id: \.asset) { h in
                                NavigationLink(value: InvestmentAssetRoute(asset: h.asset)) { HoldingRow(h: h, weight: weight(h)) }
                            }
                        } header: {
                            HStack {
                                Text(g.kind.label)
                                Spacer()
                                RollingText(value: g.value, format: { Fmt.currency($0) }).monospacedDigit()
                            }
                        }
                    }
                } else if !model.holdings.isEmpty {
                    // Değer dışı sıralamada gruplar ayrı bölümde (tüm altın vb. her zaman bulunsun)
                    let multi = groups.filter { $0.items.count > 1 }
                    if !multi.isEmpty {
                        Section("Gruplar") {
                            ForEach(multi, id: \.kind) { g in
                                NavigationLink(value: InvestmentGroupRoute(kind: g.kind)) { GroupTotalRow(kind: g.kind, items: g.items) }
                            }
                        }
                    }
                    Section("Varlıklar · \(sort.label)") {
                        ForEach(sorted(model.holdings), id: \.asset) { h in
                            NavigationLink(value: InvestmentAssetRoute(asset: h.asset)) { HoldingRow(h: h, weight: weight(h)) }
                        }
                    }
                }
                if !closed.isEmpty {
                    // Her kapanan pozisyon kendi kartında (sıkıştırılmış satır yerine)
                    ForEach(closed) { c in
                        Section {
                            NavigationLink(value: InvestmentAssetRoute(asset: c.asset)) { ClosedPositionRow(c: c) }
                                .id(c.id == closed.first?.id ? "closed" : c.id)
                        } header: {
                            if c.id == closed.first?.id {
                                HStack {
                                    Text("Kapanan pozisyonlar")
                                    Spacer()
                                    let total = Money.sum(closed) { $0.realized }
                                    RollingText(value: total, format: { Fmt.signed($0) }).monospacedDigit()
                                        .foregroundStyle(total >= 0 ? Theme.income : Theme.expense)
                                }
                            }
                        }
                    }
                }
                let txs = periodTxs
                if !txs.isEmpty {
                    Section {
                        ForEach(showAllTx ? txs : Array(txs.prefix(10))) { t in
                            NavigationLink(value: InvestmentAssetRoute(asset: t.asset)) { InvestmentTxRow(t: t) }
                        }
                        if txs.count > 10 && !showAllTx {
                            Button("Tümünü göster (\(txs.count))") { withAnimation { showAllTx = true } }
                        }
                    } header: {
                        Text("İşlem geçmişi")
                    }
                }
            }
        }
        .onAppear {
            #if DEBUG
            // `-investscroll closed`: ekran görüntüsü için kapanan pozisyonlara kaydır
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-investscroll"), i + 1 < args.count {
                let target = args[i + 1]
                Task { try? await Task.sleep(for: .seconds(3)); proxy.scrollTo(target, anchor: .top) }
            }
            // `-investasset GOLD_QUARTER`: ekran görüntüsü için varlık detayını aç
            if let i = args.firstIndex(of: "-investasset"), i + 1 < args.count, router.depth == 0 {
                let a = args[i + 1]
                Task { try? await Task.sleep(for: .seconds(2)); router.push(InvestmentAssetRoute(asset: a)) }
            }
            // `-investgroup gold`: ekran görüntüsü için grup sayfasını aç
            if let i = args.firstIndex(of: "-investgroup"), i + 1 < args.count, router.depth == 0,
               let k = AssetKind(rawValue: args[i + 1]) {
                Task { try? await Task.sleep(for: .seconds(2)); router.push(InvestmentGroupRoute(kind: k)) }
            }
            #endif
        }
        }
        .homeList()
        .animation(.smooth, value: period)
        .animation(.smooth, value: sortRaw)
        .overlay {
            if model.investments.isEmpty {
                ContentUnavailableView {
                    Label("Yatırım yok", systemImage: "chart.line.uptrend.xyaxis")
                } description: {
                    Text("Altın, döviz, fon, hisse ya da kripto alımı ekle.")
                } actions: {
                    Button("Alım ekle") { trade = TradeRoute(type: "buy") }.buttonStyle(.borderedProminent).foregroundStyle(Theme.onAccent)
                }
            }
        }
        .refreshable { await model.refresh() }
        .orbitBackdrop()
        .navigationTitle("Yatırımlar")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    Picker("Sırala", selection: $sortRaw) {
                        ForEach(HoldingSort.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
                    }
                } label: { Image(systemName: "arrow.up.arrow.down") }
                .accessibilityLabel("Sırala")
                Menu {
                    Button { trade = TradeRoute(type: "buy") } label: { Label("Alım", systemImage: "plus.circle") }
                    if !model.holdings.isEmpty {
                        Button { trade = TradeRoute(type: "sell") } label: { Label("Satış", systemImage: "minus.circle") }
                    }
                    NavigationLink { FundTaxSettingsView() } label: { Label("Fon stopajı", systemImage: "percent") }
                } label: { Image(systemName: "plus") }
                .accessibilityLabel("Alım / satım")
            }
        }
        .sheet(item: $trade) { r in InvestmentTradeView(initialType: r.type, initialAsset: r.asset) }
        .task(id: period) { await loadPeriodHistories() }
        .onAppear {
            #if DEBUG
            let args = ProcessInfo.processInfo.arguments
            if args.contains("-trade") { trade = TradeRoute(type: "sell") }
            if args.contains("-investyear") { period = DatePeriod(.yearly) }
            #endif
        }
    }

    private func weight(_ h: Holding) -> Double? {
        let total = model.investValue
        return total > 0 && h.hasPrice ? h.currentValue / total * 100 : nil
    }

    private var summary: some View {
        // web InvestmentBoard: dönemde toplamlar dönem hesabından (dönem içinde
        // tamamen satılanların kârı da K/Z'ye girer)
        let pt = periodTotals
        let cost = pt?.cost ?? Money.sum(priced) { $0.totalCost }
        let value = pt?.value ?? Money.sum(priced) { $0.currentValue }
        let pnl = pt?.pnl ?? Money.sub(value, cost)
        let pnlNote = pt.map { $0.pnlPct.map { p in String(format: "%@%%%.1f", p < 0 ? "−" : "+", abs(p)).replacingOccurrences(of: ".", with: ",") } } ?? percentText(pnl, of: cost)
        let withPrev = priced.filter { $0.dayChange != nil }
        let day = withPrev.isEmpty ? nil : Money.sum(withPrev) { $0.dayChange ?? 0 }
        let dayBase = Money.sum(withPrev) { $0.currentValue - ($0.dayChange ?? 0) }
        let missing = pt?.missing ?? model.holdings.filter { !$0.hasPrice }.count
        return VStack(alignment: .leading, spacing: 0) {
            // Baş değer: portföyün bugünkü değeri ve günlük değişim
            KeyFigure(label: "Portföy değeri", value: value,
                      delta: day.map { MetricDelta(amount: $0, percent: percentText($0, of: dayBase), context: "bugün") })
            Divider().padding(.vertical, 14)
            // Ara değerler: neye mal oldu, ne kazandırdı (üstten hizalı, aynı boyda)
            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 0) {
                GridRow {
                    MetricCell(label: "Maliyet", value: Fmt.currency(cost))
                    MetricCell(label: pt == nil ? "Kâr/Zarar" : "Dönem K/Z", value: Fmt.signed(pnl),
                               color: MetricTone.of(pnl), note: pnlNote)
                }
            }
            if missing > 0 {
                Label("\(missing) varlığın fiyatı alınamadı; toplamlara katılmadı.", systemImage: "exclamationmark.triangle")
                    .font(.footnote).foregroundStyle(Theme.warning)
                    .padding(.top, 12)
            }
        }
        .padding(.vertical, 6)
    }

    /// Getiri kartı (web ReturnsPanel). Tümü: gerçekleşen, bu yıl, gerçekleşmemiş, toplam,
    /// XIRR. Dönemde: dönemdeki satışların kârı, alım ve satış tutarları.
    @ViewBuilder private var returnsCard: some View {
        let sales = InvestmentReturns.realizedSales(model.investments)
        let r = period.range()
        let inPeriod = r.map { r in sales.filter { DateUtil.isInRange($0.date, r.from, r.to) } } ?? sales
        let realized = Money.sum(inPeriod) { $0.gain }
        let hasSales = !inPeriod.isEmpty
        let allPriced = model.holdings.allSatisfy(\.hasPrice)
        let xirr = allPriced ? InvestmentReturns.investmentXirr(model.investments, currentValue: model.investValue) : nil
        if period.kind == .all {
            let year = String(DateUtil.today().prefix(4))
            let realizedYear = Money.sum(sales.filter { $0.date.hasPrefix(year) }) { $0.gain }
            let unrealized = Money.sum(priced) { $0.pnl }
            let total = Money.add(realized, unrealized)
            // Baş değer toplam K/Z; altında onu oluşturan iki kalem. Bu yılın payı ancak
            // tüm satışlardan farklıysa yazılır (aynıysa tekrar olur)
            let yearNote = hasSales && Money.toMinor(realizedYear) != Money.toMinor(realized)
                ? " · \(year): \(Fmt.signed(realizedYear))" : ""
            returnsLayout(headline: "Toplam K/Z", total: total, xirr: xirr, xirrLabel: "Yıllık") {
                LedgerRow(label: "Gerçekleşen", detail: hasSales ? "satışlardan" + yearNote : "Henüz satış yok",
                          value: hasSales ? Fmt.signed(realized) : "—", color: tone(hasSales ? realized : nil))
                LedgerRow(label: "Gerçekleşmemiş", detail: "eldeki varlıklar",
                          value: Fmt.signed(unrealized), color: tone(unrealized))
            }
        } else {
            // web ReturnsPanel dönem görünümü: fiyat etkisi = dönem K/Z − dönemdeki satış kârı
            let periodPnl = periodTotals?.pnl ?? 0
            let priceEffect = Money.sub(periodPnl, realized)
            returnsLayout(headline: "Dönem K/Z", total: periodPnl, xirr: xirr, xirrLabel: "Yıllık (tümü)") {
                LedgerRow(label: "Gerçekleşen", detail: hasSales ? "\(inPeriod.count) satış" : "Bu dönemde satış yok",
                          value: hasSales ? Fmt.signed(realized) : "—", color: tone(hasSales ? realized : nil))
                LedgerRow(label: "Fiyat etkisi", detail: "eldeki varlıkların değer değişimi",
                          value: Fmt.signed(priceEffect), color: tone(priceEffect))
            }
        }
    }

    /// Getiri kartı düzeni: üstte baş değer ve yıllık getiri rozeti, çizginin altında döküm
    private func returnsLayout<Rows: View>(headline: String, total: Double, xirr: Double?, xirrLabel: String,
                                           @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(headline).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    Text(Fmt.signed(total))
                        .font(.title.weight(.bold).monospacedDigit())
                        .foregroundStyle(tone(total))
                        .lineLimit(1).minimumScaleFactor(0.6)
                }
                Spacer(minLength: 8)
                if xirr != nil {
                    MetricChip(label: xirrLabel, value: rateText(xirr), color: tone(xirr))
                        .accessibilityLabel("\(xirrLabel) getiri (XIRR) \(rateText(xirr))")
                }
            }
            Divider().padding(.vertical, 12)
            VStack(alignment: .leading, spacing: 14) { rows() }
            if xirr == nil {
                Text("Yıllık getiri için 30 günden uzun geçmiş ve tüm fiyatlar gerekli.")
                    .font(.footnote).foregroundStyle(.secondary)
                    .padding(.top, 12)
            }
        }
        .padding(.vertical, 6)
    }

    private func tone(_ v: Double?) -> Color {
        guard let v else { return .secondary }
        return v > 0 ? Theme.income : v < 0 ? Theme.expense : .primary
    }

    @ViewBuilder private var pricesFooter: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let at = model.prices.updatedAt {
                Text("Fiyatlar \(at.formatted(.relative(presentation: .named).locale(Locale(identifier: "tr_TR")))) güncellendi. Değerler stopaj öncesi (brüt).")
            } else {
                Text("Fiyatlar henüz alınamadı.")
            }
            // Kaynak ve buluttan fiyat gelmeyince son işlem fiyatı kullanılır (web #245)
            if let note = model.tradePriceNote {
                Label(note, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
            }
        }
    }
}

/// "+%12,4" biçiminde yüzde; taban yoksa nil
func percentText(_ part: Double, of whole: Double) -> String? {
    guard whole > 0 else { return nil }
    let p = part / whole * 100
    return String(format: "%@%%%.1f", p < 0 ? "−" : "+", abs(p)).replacingOccurrences(of: ".", with: ",")
}

/// XIRR oranı: 0.123 → "%12,3"
func rateText(_ r: Double?) -> String {
    guard let r else { return "—" }
    return String(format: "%@%%%.1f", r < 0 ? "−" : "", abs(r * 100)).replacingOccurrences(of: ".", with: ",")
}

/// Kapanan pozisyon kartı: başta varlık (logo, kod, fonun tam adı), ortada
/// gerçekleşen K/Z (ana değer), altta alış/satış ve elde tutma süresi.
/// Hiçbir şey tek satıra sıkıştırılmaz; uzun ad iki satıra iner.
struct ClosedPositionRow: View {
    @Environment(AppModel.self) private var model
    let c: ClosedPosition

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                AssetBadge(asset: c.asset, size: 44)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(Asset.label(c.asset)).font(.headline).lineLimit(1)
                        Pill(text: "satıldı", color: .secondary)
                    }
                    if let name = assetQuoteName(model, c.asset) {
                        Text(fundTitleCase(name))
                            .font(.footnote).foregroundStyle(.secondary)
                            .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            Text("Gerçekleşen K/Z").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                .padding(.top, 16)
            RollingText(value: c.realized, format: { Fmt.signed($0) }, alignment: .leading)
                .font(.title.weight(.bold).monospacedDigit())
                .foregroundStyle(MetricTone.of(c.realized))
                .minimumScaleFactor(0.6).lineLimit(1)
            let chips: [(String, String, Color)] = [c.realizedPct.map { ("Getiri", pct($0), MetricTone.of($0)) },
                         c.xirr.map { ("Yıllık", rateText($0), MetricTone.of($0)) }].compactMap { $0 }
            if !chips.isEmpty {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { ForEach(chips, id: \.0) { MetricChip(label: $0.0, value: $0.1, color: $0.2) } }
                    VStack(alignment: .leading, spacing: 6) { ForEach(chips, id: \.0) { MetricChip(label: $0.0, value: $0.1, color: $0.2) } }
                }
                .padding(.top, 8)
            }
            Divider().padding(.vertical, 14)
            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 0) {
                GridRow {
                    MetricCell(label: "Alış", value: Fmt.currency(c.bought))
                    MetricCell(label: "Satış", value: Fmt.currency(c.sold))
                }
            }
            Text("\(DateUtil.display(c.firstBuy, "d MMM yyyy")) – \(DateUtil.display(c.lastSell, "d MMM yyyy")) · \(c.daysHeld) gün")
                .font(.footnote).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 10)
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }

    private func pct(_ p: Double) -> String {
        String(format: "%@%%%.1f", p < 0 ? "−" : "+", abs(p)).replacingOccurrences(of: ".", with: ",")
    }
}

/// Portföy işlem geçmişi satırı (web TransactionTable)
struct InvestmentTxRow: View {
    let t: InvestmentTransaction
    var body: some View {
        HStack(spacing: 12) {
            AssetBadge(asset: t.asset, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(Asset.label(t.asset)).font(.subheadline.weight(.medium)).lineLimit(1)
                    Pill(text: t.type == "buy" ? "Alım" : "Satış", color: t.type == "buy" ? Theme.planned : Theme.income)
                }
                Text("\(DateUtil.display(t.date, "d MMM yyyy")) · \(formatQuantity(t.quantity)) × \(Fmt.currency(t.pricePerUnit))")
                    .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
            RollingText(value: t.quantity * t.pricePerUnit, format: { Fmt.currency($0) })
                .font(.subheadline.monospacedDigit())
        }
    }
}

func percent(_ part: Double, of whole: Double) -> String {
    guard whole > 0 else { return "" }
    let p = part / whole * 100
    return String(format: "(%@%%%.1f)", p < 0 ? "−" : "+", abs(p)).replacingOccurrences(of: ".", with: ",")
}

/// Miktar: tam sayıysa binlik ayraçlı, değilse en çok 4 hane (web fmtQty).
func formatQuantity(_ q: Double) -> String {
    let f = NumberFormatter()
    f.locale = Locale(identifier: "tr_TR")
    f.numberStyle = .decimal
    f.maximumFractionDigits = q.truncatingRemainder(dividingBy: 1) == 0 ? 0 : 4
    return f.string(from: NSNumber(value: q)) ?? "\(q)"
}

extension AssetKind {
    var color: Color {
        switch self {
        case .gold: Color(hex: "#D4A017")
        case .currency: Color(hex: "#3B82F6")
        case .fund: Color(hex: "#8B5CF6")
        case .stock: Color(hex: "#EF4444")
        case .crypto: Color(hex: "#F59E0B")
        }
    }
}

/// Varlık logosu: fon/hisse/kriptoda gerçek logo (fon → portföy şirketi,
/// bkz. AssetLogos), dövizde bayrak, altında uygulamanın kendi altın çizimi.
/// Logo yoksa ya da "Çevrimiçi logolar" kapalıysa sınıf renginde kısaltma.
struct AssetBadge: View {
    @Environment(AppModel.self) private var model
    let asset: String
    var size: CGFloat = 36

    private var kind: AssetKind { Asset.kind(asset) }
    private var radius: CGFloat { size * 0.24 }

    var body: some View {
        Group {
            switch kind {
            case .gold: gold
            case .currency: flag
            default:
                LogoTile(domain: AssetLogos.domain(asset, name: assetQuoteName(model, asset)), size: size) { monogram }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private var monogram: some View {
        let code = Asset.code(asset)
        let text = kind == .crypto ? String(code.prefix(1)) : String(code.prefix(size >= 40 ? 3 : 2))
        return ZStack {
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(kind.color.opacity(0.16))
            Text(text)
                .font(.system(size: size * (text.count > 2 ? 0.3 : 0.36), weight: .bold, design: .rounded))
                .foregroundStyle(kind.color)
                .minimumScaleFactor(0.6).lineLimit(1)
                .padding(.horizontal, 3)
        }
    }

    private var flag: some View {
        ZStack {
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(kind.color.opacity(0.12))
            Text(AssetLogos.currencyFlags[asset] ?? "¤").font(.system(size: size * 0.56))
        }
    }

    /// Altın: sıcak altın geçişli kutu ve "Au"; ziynetlerde kesir.
    private var gold: some View {
        let mark: String = switch asset {
        case "GOLD_QUARTER": "¼"
        case "GOLD_HALF": "½"
        default: "Au"
        }
        return ZStack {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(LinearGradient(colors: [Color(hex: "#F9E08B"), Color(hex: "#E2B43F"), Color(hex: "#B8862A")],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(.white.opacity(0.35), lineWidth: 1)
            Text(mark)
                .font(.system(size: size * 0.38, weight: .heavy, design: .rounded))
                .foregroundStyle(Color(hex: "#5C3F06"))
        }
    }
}

/// TEFAS adları tamamı büyük harf gelir; okunur olsun diye baş harfler büyük
/// yazılır. Kısaltmalar (TL, BIST, ABD, BES, QNB…) büyük kalır, "ve/ile" küçük.
private let fundAcronyms: Set<String> = ["TL", "BIST", "ABD", "BES", "QNB", "TEB", "ING", "HSBC", "ETF", "USD", "EUR",
                                         "KKM", "OKS", "ICBC", "GSYF", "GYF", "BYF"]

func fundTitleCase(_ s: String) -> String {
    let tr = Locale(identifier: "tr_TR")
    guard s == s.uppercased(with: tr) else { return s }
    return s.split(separator: " ").map { w -> String in
        let word = String(w)
        let letters = word.filter(\.isLetter)
        if ["VE", "İLE"].contains(letters) { return word.lowercased(with: tr) }
        if fundAcronyms.contains(letters) || word.contains(where: \.isNumber) { return word }
        let low = word.lowercased(with: tr)
        guard let i = low.firstIndex(where: \.isLetter) else { return low }
        return String(low[..<i]) + String(low[i]).uppercased(with: tr) + String(low[low.index(after: i)...])
    }.joined(separator: " ")
}

/// TEFAS / piyasa adı (ör. "TERA PORTFÖY PARA PİYASASI FONU")
@MainActor func assetQuoteName(_ model: AppModel, _ asset: String) -> String? {
    switch Asset.kind(asset) {
    case .fund: model.prices.quotes[Asset.code(asset)]?.name
    case .stock, .crypto: model.prices.quotes[asset]?.name
    default: nil
    }
}

/// Grubun toplam satırı ("Tüm altın · 2 tür"): grup sayfasını açar
struct GroupTotalRow: View {
    let kind: AssetKind
    let items: [Holding]

    var body: some View {
        let priced = items.filter(\.hasPrice)
        let value = Money.sum(priced) { $0.currentValue }
        let cost = Money.sum(priced) { $0.totalCost }
        let pnl = Money.sub(value, cost)
        let grams = InvestmentGroup.goldGrams(items)
        HStack(spacing: 12) {
            Image(systemName: "chart.bar.xaxis.ascending")
                .font(.body.weight(.semibold))
                .foregroundStyle(kind.color)
                .frame(width: 36, height: 36)
                .background(kind.color.opacity(0.15), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Tüm \(kind.label.lowercased(with: Locale(identifier: "tr_TR")))").font(.body.weight(.semibold))
                Text(["\(items.count) tür",
                      grams.map { "\($0.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: "tr_TR")))) gr" }]
                        .compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(Fmt.currency(value)).font(.body.monospacedDigit().weight(.semibold))
                if cost > 0 {
                    Text("\(Fmt.signed(pnl)) \(percent(pnl, of: cost))")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(pnl >= 0 ? Theme.income : Theme.expense)
                }
            }
        }
    }
}

struct HoldingRow: View {
    @Environment(AppModel.self) private var model
    let h: Holding
    /// Portföydeki ağırlık (%)
    var weight: Double? = nil

    var body: some View {
        HStack(spacing: 12) {
            AssetBadge(asset: h.asset)
            VStack(alignment: .leading, spacing: 2) {
                Text(Asset.label(h.asset)).lineLimit(1)
                Text([ "\(formatQuantity(h.quantity)) \(Asset.unit(h.asset))",
                       weight.map { String(format: "%%%.1f", $0).replacingOccurrences(of: ".", with: ",") } ]
                        .compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
                if weight != nil {
                    GeometryReader { g in
                        Capsule().fill(h.kind.color.opacity(0.7))
                            .frame(width: max(2, g.size.width * min(1, (weight ?? 0) / 100)))
                    }
                    .frame(width: 64, height: 3)
                    .accessibilityHidden(true)
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(h.hasPrice ? Fmt.currency(h.currentValue) : "Fiyat yok")
                    .font(.body.monospacedDigit().weight(.semibold))
                    .foregroundStyle(h.hasPrice ? Color.primary : Color.secondary)
                if h.hasPrice {
                    Text("\(Fmt.signed(h.pnl)) \(percent(h.pnl, of: h.totalCost))")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(h.pnl >= 0 ? Theme.income : Theme.expense)
                }
                if let d = h.dayChange, h.hasPrice {
                    Text("bugün \(Fmt.signed(d))")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(d >= 0 ? Theme.income : Theme.expense)
                }
            }
        }
    }
}

/// Alım/satım sayfasını açan seçim
struct TradeRoute: Identifiable, Hashable {
    var type: String
    var asset: String? = nil
    var id: String { "\(type):\(asset ?? "")" }
}

struct InvestmentDetailView: View {
    @Environment(AppModel.self) private var model
    let asset: String
    @State private var trade: TradeRoute?
    @State private var editing: InvestmentTransaction?
    @State private var pendingDelete: InvestmentTransaction?
    @State private var errorMessage: String?

    private var holding: Holding? { model.holdings.first { $0.asset == asset } }
    private var txs: [InvestmentTransaction] {
        model.investments.filter { $0.asset == asset }
            .sorted { $0.date != $1.date ? $0.date > $1.date : $0.createdAt > $1.createdAt }
    }
    private var closed: ClosedPosition? {
        InvestmentReturns.closedPositions(model.investments).first { $0.asset == asset }
    }
    private var quoteName: String? { assetQuoteName(model, asset) }

    var body: some View {
        List {
            // Baş: büyük logo, kod ve tam ad (ad kesilmez)
            Section {
                HStack(alignment: .center, spacing: 14) {
                    AssetBadge(asset: asset, size: 56)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(Asset.label(asset)).font(.title2.weight(.bold))
                        Text(quoteName.map(fundTitleCase) ?? Asset.kind(asset).label)
                            .font(.subheadline).foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 4)
            }
            // Geçmiş grafiği (net varlık grafiği gibi); kapanan pozisyonda fiyatla açılır
            Section { InvestmentHistoryCard(assets: [asset], allowPrice: true, startInPrice: holding == nil) }
            if let h = holding {
                Section {
                    row("Miktar", "\(formatQuantity(h.quantity)) \(Asset.unit(asset))")
                    row("Güncel fiyat", h.hasPrice ? Fmt.currency(h.currentPrice) : "—")
                    if let prev = model.prices.prevPrice(asset), h.hasPrice {
                        let ch = h.currentPrice - prev
                        row("Günlük", "\(Fmt.signed(ch)) \(percent(ch, of: prev))", ch >= 0 ? Theme.income : Theme.expense)
                    }
                    row("Ortalama maliyet", Fmt.currency(h.avgCostPerUnit))
                    row("Toplam maliyet", Fmt.currency(h.totalCost))
                    row("Güncel değer", h.hasPrice ? Fmt.currency(h.currentValue) : "—")
                    if h.hasPrice {
                        row("Kâr/Zarar", "\(Fmt.signed(h.pnl)) \(percent(h.pnl, of: h.totalCost))",
                            h.pnl >= 0 ? Theme.income : Theme.expense)
                    }
                }
            }
            if holding == nil, let c = closed {
                // Tamamı satılmış varlık: aktif pozisyon özetinin karşılığı (web ClosedPositions)
                Section {
                    row("Dönem", "\(DateUtil.display(c.firstBuy, "d MMM yyyy")) – \(DateUtil.display(c.lastSell, "d MMM yyyy"))")
                    row("Elde tutma", "\(c.daysHeld) gün")
                    row("Toplam alış", Fmt.currency(c.bought))
                    row("Toplam satış", Fmt.currency(c.sold))
                    row("Satılanın maliyeti", Fmt.currency(c.soldCost))
                    row("Gerçekleşen K/Z", "\(Fmt.signed(c.realized)) \(percent(c.realized, of: c.soldCost))",
                        c.realized >= 0 ? Theme.income : Theme.expense)
                    row("Son satış fiyatı", Fmt.currency(c.lastSellPrice))
                    let price = model.prices.price(asset)
                    if price > 0, c.lastSellPrice > 0 {
                        row("Güncel fiyat", Fmt.currency(price))
                        let ch = price - c.lastSellPrice
                        row("Satıştan beri", percent(ch, of: c.lastSellPrice).trimmingCharacters(in: CharacterSet(charactersIn: "()")),
                            ch >= 0 ? Theme.income : Theme.expense)
                    }
                    row("İşlem sayısı", "\(c.txCount)")
                } header: {
                    HStack(spacing: 6) {
                        Text("Kapanan pozisyon")
                    }
                    .textCase(nil)
                }
            }
            Section("Getiri") {
                let sales = InvestmentReturns.realizedSales(model.investments).filter { $0.asset == asset }
                let realized = Money.sum(sales) { $0.gain }
                let unrealized = holding.map { $0.hasPrice ? $0.pnl : 0 } ?? 0
                row("Gerçekleşen K/Z", sales.isEmpty ? "—" : Fmt.signed(realized),
                    sales.isEmpty ? .secondary : realized >= 0 ? Theme.income : Theme.expense)
                if holding != nil {
                    row("Gerçekleşmemiş K/Z", Fmt.signed(unrealized), unrealized >= 0 ? Theme.income : Theme.expense)
                }
                let total = Money.add(realized, unrealized)
                row("Toplam K/Z", Fmt.signed(total), total >= 0 ? Theme.income : Theme.expense)
                // web ReturnsPanel: elde tutulup fiyatı olmayan varlıkta getiri hesaplanmaz
                let xirr = holding.map { !$0.hasPrice } == true ? nil
                    : InvestmentReturns.investmentXirr(txs, currentValue: holding?.currentValue ?? 0)
                row("Yıllık getiri (XIRR)", rateText(xirr), xirr == nil ? .secondary : (xirr ?? 0) >= 0 ? Theme.income : Theme.expense)
            }
            Section {
                HStack(spacing: 12) {
                    Button { trade = TradeRoute(type: "buy", asset: asset) } label: {
                        Label("Al", systemImage: "plus.circle.fill").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(Theme.onAccent)
                    if (holding?.quantity ?? 0) > 0.000001 {
                        Button { trade = TradeRoute(type: "sell", asset: asset) } label: {
                            Label("Sat", systemImage: "minus.circle.fill").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            Section("İşlemler") {
                ForEach(txs) { t in
                    Button { editing = t } label: { tradeRow(t) }
                        .buttonStyle(.plain)
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            Button(role: .destructive) { pendingDelete = t } label: { Label("Sil", systemImage: "trash") }
                        }
                }
            }
        }
        .homeList()
        .navigationTitle(Asset.label(asset))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $trade) { r in InvestmentTradeView(initialType: r.type, initialAsset: r.asset) }
        .sheet(item: $editing) { InvestmentTradeView(editing: $0) }
        .confirmationDialog("İşlem silinsin mi?", isPresented: Binding(get: { pendingDelete != nil },
                                                                     set: { if !$0 { pendingDelete = nil } }),
                            titleVisibility: .visible) {
            Button("Sil", role: .destructive) {
                guard let t = pendingDelete else { return }
                Task {
                    do { try await model.deleteInvestment(t); Haptics.success() }
                    catch { errorMessage = error.localizedDescription }
                }
            }
        } message: { Text("Hesaba yazılan bağlı satırlar da silinir.") }
        .alert("Silinemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("Tamam", role: .cancel) {}
        } message: { Text(errorMessage ?? "") }
    }

    private func tradeRow(_ t: InvestmentTransaction) -> some View {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.type == "buy" ? "Alım" : "Satış")
                                .foregroundStyle(t.type == "buy" ? Color.primary : Theme.income)
                            Text(DateUtil.display(t.date)).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        VStack(alignment: .trailing, spacing: 2) {
                            Text("\(formatQuantity(t.quantity)) × \(Fmt.currency(t.pricePerUnit))")
                                .font(.subheadline.monospacedDigit())
                            RollingText(value: t.quantity * t.pricePerUnit, format: { Fmt.currency($0) })
                                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                    .contentShape(Rectangle())
    }

    private func row(_ label: String, _ value: String, _ color: Color = .primary) -> some View {
        LabeledContent(label) {
            Text(value).monospacedDigit().foregroundStyle(color)
        }
    }
}
