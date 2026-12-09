import SwiftUI
import FinTrackCore
import FinTrackData

/* ── Ana sayfa görünümleri (kullanıcı seçimi, 8 Ara 2026) ─────────────────────
   Üç yön de beğenildi; Ayarlar → Görünüm'den seçilir (tasarım örnekleri:
   docs/design/ios-anasayfa-demolar.html). Üstteki kart şeridi üçünde ortak.
     A · Ferah     — açık, havadar; renk ışıması, hızlı işlem düğmeleri,
                     ay harcaması kutusu, günlere ayrılmış işlemler, yatay Dikkat
     B · Widget    — kartların altında 2×2 kutucuk (bütçe, harcama, yatırım, Dikkat)
     C · Katmanlı  — koyu; üstte büyük net varlık, işlemler alttan gelen yaprakta
   ─────────────────────────────────────────────────────────────────────────── */

enum HomeStyle: String, CaseIterable, Identifiable {
    case airy, widgets, layered

    static let key = "fintrack.homeStyle"
    var id: String { rawValue }

    var label: String {
        switch self {
        case .airy: "Ferah"
        case .widgets: "Widget"
        case .layered: "Katmanlı"
        }
    }

    var summary: String {
        switch self {
        case .airy: "Açık ve havadar; hızlı işlem düğmeleri ve ay harcaması."
        case .widgets: "Bütçe, harcama, yatırım ve Dikkat kutucukları."
        case .layered: "Koyu; üstte büyük net varlık, işlemler alttan gelen yaprakta."
        }
    }

    /// `-homestyle widgets`: ekran görüntüsü için (yalnız DEBUG)
    static var debugOverride: HomeStyle? {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-homestyle"), i + 1 < args.count { return HomeStyle(rawValue: args[i + 1]) }
        #endif
        return nil
    }
}

// MARK: - Basınca küçülen düğme

/// Basılınca hafifçe küçülür ve hafif titreşir (Revolut benzeri dokunuş hissi).
struct PressStyle: ButtonStyle {
    var scale: CGFloat = 0.96

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(.spring(response: 0.28, dampingFraction: 0.7), value: configuration.isPressed)
            .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

// MARK: - Ortak yüzey ve hareketler

extension EnvironmentValues {
    /// Koyu yaprakta (Katmanlı) kartlar yarı saydam cam yüzey olur
    @Entry var homeGlass = false
}

private struct HomeCard: ViewModifier {
    var radius: CGFloat
    @Environment(\.homeGlass) private var glass

    func body(content: Content) -> some View {
        content.background {
            let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
            if glass { shape.fill(.white.opacity(0.06)) } else { shape.fill(Theme.card) }
        }
    }
}

/// Kaydırıp ekrana gelince aşağıdan yaylanarak belirir; sayfaya her dönüşte yeniden.
///
/// Görünüm kimliği (`.id`) burada DEĞİŞTİRİLMEZ. Eskiden `replay` için `.id(görünür)`
/// vardı: geri dönüşte kart, geçiş animasyonunun ortasında yıkılıp yeniden kuruluyor,
/// yeni kartın kendi açılış hareketleri aynı düzen turunda yine durum yazıyordu. Bu
/// iç içe güncellemeler telefonun 1 MB'lık ana yığınını taşırıp uygulamayı kayıt
/// bırakmadan kapatıyordu (Bütçe → Yemek → geri). Durum yazımları da düzen turunun
/// dışına (sonraki ana akış turuna) ertelenir.
private struct RevealOnScroll: ViewModifier {
    @State private var visible = false
    @State private var inView = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let shown = visible || reduceMotion
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 36)
            .scaleEffect(shown ? 1 : 0.96, anchor: .top)
            .onGeometryChange(for: Bool.self) { proxy in
                guard let visibleRect = proxy.bounds(of: .scrollView) else { return true }
                return visibleRect.maxY > min(24, proxy.size.height * 0.2)
            } action: { v in
                guard v != inView else { return }
                inView = v
                if v { Task { show() } }
            }
            .onAppear { Task { show() } }
            .onDisappear { visible = false }
    }

    private func show() {
        guard inView, !visible else { return }
        withAnimation(.spring(response: 0.6, dampingFraction: 0.82)) { visible = true }
    }
}

#if DEBUG
/// Karşılaştırma denemesi (`-oldcode`): düzeltmeden önceki hali (`.id` ile yeniden kurma)
struct OldRevealOnScroll: ViewModifier {
    var replay: Bool
    @State private var visible = false
    @State private var inView = false

    func body(content: Content) -> some View {
        let shown = visible
        content
            .id(replay ? shown : true)
            .opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 36)
            .scaleEffect(shown ? 1 : 0.96, anchor: .top)
            .onGeometryChange(for: Bool.self) { proxy in
                guard let visibleRect = proxy.bounds(of: .scrollView) else { return true }
                return visibleRect.maxY > min(24, proxy.size.height * 0.2)
            } action: { v in
                inView = v
                show()
            }
            .onAppear { show() }
            .onDisappear { visible = false }
    }

    private func show() {
        guard inView, !visible else { return }
        withAnimation(.spring(response: 0.6, dampingFraction: 0.82)) { visible = true }
    }
}

enum DebugFlags {
    static let oldCode = ProcessInfo.processInfo.arguments.contains("-oldcode")
    static func has(_ f: String) -> Bool { ProcessInfo.processInfo.arguments.contains(f) }
}
#endif

extension View {
    /// Simülatör karşılaştırma denemesi: `flag` verilmişse değişiklik uygulanmaz (yayında hep uygulanır)
    @ViewBuilder func unlessFlag<V: View>(_ flag: String, _ f: (Self) -> V) -> some View {
        #if DEBUG
        if DebugFlags.has(flag) { self } else { f(self) }
        #else
        f(self)
        #endif
    }
}

extension View {
    /// Ana sayfa kartı: dolgu, çerçevesiz, büyük yuvarlak köşe
    func homeCard(radius: CGFloat = 24) -> some View { modifier(HomeCard(radius: radius)) }

    /// Kaydırıp ekrana gelince yaylanarak belirir
    func revealOnScroll() -> some View { modifier(RevealOnScroll()) }

    /// Kaydırırken üst kenardan çıkan satır solar ve hafifçe küçülür
    func scrollFx(scale: CGFloat = 0.06) -> some View {
        scrollTransition(topLeading: .interactive, bottomTrailing: .interactive) { content, phase in
            content
                .opacity(phase.isIdentity ? 1 : 1 - abs(phase.value) * 0.7)
                .scaleEffect(phase.isIdentity ? 1 : 1 - abs(phase.value) * scale)
        }
    }

    /// Büyük başlık bloğu kaydırınca yavaşça kayar ve solar (paralaks)
    func parallaxHeader() -> some View {
        scrollTransition(topLeading: .interactive, bottomTrailing: .identity) { content, phase in
            content
                .opacity(1 - abs(phase.value) * 0.9)
                .scaleEffect(1 - abs(phase.value) * 0.08, anchor: .bottom)
                .offset(y: abs(phase.value) * 30)
        }
    }
}

/// Bölüm başlığı: kalın başlık, sağda ok işaretli bağlantı
struct HomeSectionHeader<Trailing: View>: View {
    let title: String
    var action: (() -> Void)?
    var actionTitle = "Tümü"
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(title).font(.title3.bold()).lineLimit(1)
            Spacer(minLength: 4)
            trailing()
            if let action {
                Button(action: action) {
                    HStack(spacing: 3) {
                        Text(actionTitle)
                        Image(systemName: "chevron.right").font(.caption.weight(.bold))
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.planned)
                }
                .buttonStyle(PressStyle(scale: 0.9))
            }
        }
    }
}

extension HomeSectionHeader where Trailing == EmptyView {
    init(title: String, action: (() -> Void)? = nil, actionTitle: String = "Tümü") {
        self.init(title: title, action: action, actionTitle: actionTitle) { EmptyView() }
    }
}

// MARK: - Hızlı işlemler

/// Yuvarlak hızlı işlem düğmeleri: Ekle, Transfer, Öde, Daha fazla.
struct HomeQuickActions: View {
    @Environment(Router.self) private var router
    /// Koyu zeminde yarı saydam (Katmanlı)
    var glass = false

    var body: some View {
        HStack(alignment: .top) {
            QuickActionButton(title: "Ekle", symbol: "plus", glass: glass, index: 0) { router.quickAdd = true }
            QuickActionButton(title: "Transfer", symbol: "arrow.left.arrow.right", glass: glass, index: 1) {
                router.quickAddType = .transfer
                router.quickAdd = true
            }
            QuickActionButton(title: "Öde", symbol: "turkishlirasign", glass: glass, index: 2) { router.openPage(.payments) }
            QuickActionButton(title: "Daha fazla", symbol: "ellipsis", glass: glass, index: 3) { router.menuOpen = true }
        }
        .padding(.horizontal, 16)
    }
}

/// Tek hızlı işlem düğmesi: sırayla büyüyerek gelir, dokununca simge zıplar
private struct QuickActionButton: View {
    let title: String
    let symbol: String
    var glass: Bool
    var index: Int
    let action: () -> Void
    @State private var taps = 0
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            taps += 1
            action()
        } label: {
            VStack(spacing: 7) {
                Image(systemName: symbol)
                    .font(.system(size: 19, weight: .semibold))
                    .symbolEffect(.bounce, value: taps)
                    .frame(width: 54, height: 54)
                    .background {
                        if glass {
                            Circle().fill(.white.opacity(0.14))
                                .overlay(Circle().strokeBorder(.white.opacity(0.12), lineWidth: 1))
                        } else {
                            Circle().fill(Theme.card).shadow(color: .black.opacity(0.07), radius: 12, y: 5)
                        }
                    }
                    .scaleEffect(shown || reduceMotion ? 1 : 0.4)
                    .opacity(shown || reduceMotion ? 1 : 0)
                Text(title).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundStyle(.primary)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(PressStyle(scale: 0.88))
        .accessibilityLabel(title)
        .onAppear {
            guard !shown else { return }
            withAnimation(.spring(response: 0.5, dampingFraction: 0.6).delay(0.15 + Double(index) * 0.06)) { shown = true }
        }
    }
}

// MARK: - Son işlemler (günlere ayrılmış)

/// Son eklenen işlemler; günlere ayrılmış, çizgisiz. Gelecek tarihliler kutuyla açılır.
struct RecentSection: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var editing: Transaction?
    @AppStorage("fintrack.recentShowFuture") private var showFuture = false
    var count = 6
    /// Kendi kartı içinde (Ferah, Widget); Katmanlı yaprakta kartsız
    var boxed = true

    var body: some View {
        let groups = grouped(recent)
        VStack(alignment: .leading, spacing: 12) {
            HomeSectionHeader(title: "Son işlemler", action: { router.select(.transactions) }) {
                futureToggle
            }
            VStack(alignment: .leading, spacing: 0) {
                if groups.isEmpty {
                    Text("Henüz işlem yok. Sağ üstteki + ile ilk işlemini ekle.")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 14)
                }
                ForEach(groups, id: \.day) { g in
                    Text(Self.dayLabel(g.day))
                        .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        .padding(.top, 12).padding(.bottom, 2)
                        .transition(.opacity)
                    ForEach(g.items) { t in
                        Button { editing = t } label: {
                            TransactionRow(t: t)
                                .padding(.vertical, 9)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle(scale: 0.97))
                        .scrollFx()
                        .transition(.asymmetric(insertion: .move(edge: .top).combined(with: .opacity),
                                                removal: .opacity.combined(with: .scale(scale: 0.95))))
                    }
                }
            }
            .padding(.horizontal, boxed ? 16 : 0)
            .padding(.bottom, boxed ? 8 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(OptionalCard(on: boxed))
            .environment(\.roundIcons, true)
        }
    }

    /// "Gelecek" düğmesi: planlı (gelecek tarihli) işlemleri listeye katar
    private var futureToggle: some View {
        Button {
            withAnimation(.spring(response: 0.45, dampingFraction: 0.8)) { showFuture.toggle() }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: showFuture ? "checkmark.circle.fill" : "circle")
                    .contentTransition(.symbolEffect(.replace))
                Text("Gelecek")
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(showFuture ? Theme.planned : .secondary)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background((showFuture ? Theme.planned : Color.secondary).opacity(showFuture ? 0.15 : 0.1), in: Capsule())
        }
        .buttonStyle(PressStyle(scale: 0.9))
        .accessibilityLabel("Gelecek işlemler")
        .accessibilityValue(showFuture ? "Açık" : "Kapalı")
    }

    /// Ekleme zamanına göre son kayıtlar (web RecentList); gelecek tarihliler kutu işaretlenmedikçe atlanır.
    private var recent: [Transaction] {
        var top: [Transaction] = []
        let today = DateUtil.today()
        for t in model.transactions where (showFuture || String(t.date.prefix(10)) <= today)
            && (top.count < count || t.createdAt > (top.last?.createdAt ?? "")) {
            let i = top.firstIndex { t.createdAt > $0.createdAt } ?? top.count
            top.insert(t, at: i)
            if top.count > count { top.removeLast() }
        }
        return top
    }

    private func grouped(_ txs: [Transaction]) -> [(day: String, items: [Transaction])] {
        let sorted = txs.sorted { a, b in
            let da = a.date.prefix(10), db = b.date.prefix(10)
            return da != db ? da > db : a.createdAt > b.createdAt
        }
        var out: [(day: String, items: [Transaction])] = []
        for t in sorted {
            let d = String(t.date.prefix(10))
            if out.last?.day == d { out[out.count - 1].items.append(t) } else { out.append((d, [t])) }
        }
        return out
    }

    static func dayLabel(_ day: String) -> String {
        let today = DateUtil.today()
        if day == today { return "Bugün" }
        if let t = DateUtil.parseDay(today), let y = DateUtil.calendar.date(byAdding: .day, value: -1, to: t),
           DateUtil.day(y) == day { return "Dün" }
        if day > today { return DateUtil.display(day, "d MMMM EEEE") + " · planlı" }
        return DateUtil.display(day, "d MMMM EEEE")
    }
}

private struct OptionalCard: ViewModifier {
    var on: Bool
    func body(content: Content) -> some View {
        if on { content.homeCard() } else { content }
    }
}

/// Büyük tutar: sayfa her göründüğünde sıfırdan yuvarlanarak gelir (RollingText)
struct RollingAmount: View {
    let value: Double
    var font: Font

    var body: some View {
        RollingText(value: value, alignment: .leading).font(font.monospacedDigit())
    }
}

// MARK: - Arka plan ışıması

/// Yavaşça kayan yumuşak renk lekeleri (Ferah, Katmanlı). Hareket azaltılmışsa durur.
struct AmbientGlow: View {
    var colors: [Color]
    var opacity: Double = 1
    @State private var active = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Bulanıklık filtresi yerine yumuşak renk geçişi (çok daha ucuz); saniyede 30 kare,
        // sayfa görünmezken durur.
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion || !active)) { ctx in
            let t = reduceMotion ? 0 : ctx.date.timeIntervalSinceReferenceDate
            let p = (sin(t * 2 * .pi / 18) + 1) / 2
            ZStack {
                blob(colors[0], size: 440)
                    .offset(x: -110 + 60 * p, y: -40 + 60 * p)
                blob(colors[1], size: 400)
                    .offset(x: 70 + 50 * p, y: 30 - 60 * p)
            }
        }
        .opacity(opacity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { active = true }
        .onDisappear { active = false }
    }

    private func blob(_ c: Color, size: CGFloat) -> some View {
        Circle()
            .fill(RadialGradient(colors: [c, c.opacity(0.5), c.opacity(0)], center: .center,
                                 startRadius: 0, endRadius: size / 2))
            .frame(width: size, height: size)
    }
}

// MARK: - Küçük grafikler

/// Yükselerek gelen çubuklar; son çubuk vurgulu (bu ay)
struct MiniBars: View {
    let values: [Double]
    var height: CGFloat = 56
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let top = max(values.max() ?? 0, 1)
        HStack(alignment: .bottom, spacing: 5) {
            ForEach(values.indices, id: \.self) { i in
                Capsule()
                    .fill(i == values.count - 1 ? Color.primary : Color(.systemGray4).opacity(0.7))
                    .frame(width: 10, height: max(8, height * values[i] / top))
                    .scaleEffect(y: shown || reduceMotion ? 1 : 0.01, anchor: .bottom)
                    .animation(.spring(response: 0.6, dampingFraction: 0.75).delay(0.25 + Double(i) * 0.05), value: shown)
            }
        }
        .frame(height: height, alignment: .bottom)
        .onAppear { shown = true }
        .accessibilityHidden(true)
    }
}

/// Kendini çizen çizgi (birikimli harcama)
struct Sparkline: View {
    let values: [Double]
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { g in
            let top = max(values.max() ?? 0, 1)
            let n = max(values.count - 1, 1)
            Path { p in
                for (i, v) in values.enumerated() {
                    let pt = CGPoint(x: g.size.width * CGFloat(i) / CGFloat(n),
                                     y: g.size.height * (1 - CGFloat(v / top)) * 0.9 + 2)
                    if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
                }
            }
            .trim(from: 0, to: drawn || reduceMotion ? 1 : 0)
            .stroke(Color.primary, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
            .animation(.easeOut(duration: 1.2).delay(0.3), value: drawn)
        }
        .onAppear { drawn = true }
        .accessibilityHidden(true)
    }
}

/// Bu ayın aylık akışı ve son 6 ayın gideri — ağır hesap, işlemler değişince bir kez.
@MainActor
enum HomeNumbers {
    /// Veri değişti mi: sekmeye her dönüşte yeniden hesaplanmasın
    static func key(_ model: AppModel) -> Int {
        var h = Hasher()
        h.combine(model.reportTransactions.count)
        h.combine(model.derivedStamp)
        h.combine(DateUtil.today())
        return h.finalize()
    }

    static func lastMonthsExpense(_ model: AppModel, count: Int = 6) -> [Double] {
        var months: [MonthYear] = [MonthYear.current()]
        while months.count < count { months.insert(months[0].previous, at: 0) }
        return months.map { Calc.monthlyFlow(model.reportTransactions, $0, fx: model.fx).expense }
    }

    /// Ay başından bugüne gün gün birikimli gider
    static func cumulativeExpense(_ model: AppModel) -> [Double] {
        let today = DateUtil.today()
        let from = DateUtil.monthRange(MonthYear.current()).from
        var byDay: [String: Double] = [:]
        let flowTxs = model.reportTransactions.filter {
            let d = String($0.date.prefix(10))
            return d >= from && d <= today && $0.type == .expense
        }
        var days: [String] = []
        var d = DateUtil.parseDay(from)
        while let cur = d, DateUtil.day(cur) <= today {
            days.append(DateUtil.day(cur))
            d = DateUtil.calendar.date(byAdding: .day, value: 1, to: cur)
        }
        for day in days {
            byDay[day] = Calc.periodFlow(flowTxs, from: day, to: day, fx: model.fx).expense
        }
        var sum = 0.0
        return days.map { sum += byDay[$0] ?? 0; return sum }
    }
}

// MARK: - A · Ferah

struct AiryHome: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.colorScheme) private var scheme
    @Binding var editing: Transaction?
    @State private var bars: [Double] = []
    @State private var barsKey: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SyncErrorBanner().padding(.horizontal, 16)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(Self.greeting()) · \(DateUtil.display(DateUtil.today(), "d MMMM EEEE"))")
                    .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                Text("Ana Sayfa").font(.largeTitle.bold())
            }
            .padding(.horizontal, 20).padding(.bottom, 14)
            .reveal()
            .parallaxHeader()
            CardStrip().reveal(delay: 0.05)
            HomeQuickActions().padding(.top, 22)
            monthCard.padding(.horizontal, 16).padding(.top, 22).reveal(delay: 0.2).scrollFx(scale: 0.04)
            RecentSection(editing: $editing).padding(.horizontal, 16).padding(.top, 30).revealOnScroll()
            AttentionList(chips: true).padding(.horizontal, 16).padding(.top, 30).revealOnScroll()
            HomeCharts().padding(.horizontal, 16).padding(.top, 30).id("charts")
        }
        .padding(.bottom, 24)
        .background(alignment: .top) {
            AmbientGlow(colors: [Color(hex: "#7EE2B0"), Color(hex: "#A9A9FF")],
                        opacity: scheme == .dark ? 0.22 : 0.45)
                .frame(height: 420).offset(y: -170)
        }
        .task(id: HomeNumbers.key(model)) {
            let key = HomeNumbers.key(model)
            guard key != barsKey else { return }
            bars = HomeNumbers.lastMonthsExpense(model)
            barsKey = key
        }
    }

    private var monthCard: some View {
        let my = MonthYear.current()
        let flow = model.derived?.monthFlow ?? Calc.monthlyFlow(model.reportTransactions, my, fx: model.fx)
        let budgets = model.budgetStates(my)
        let left = Money.sum(budgets) { max(0, $0.remaining) }
        return Button { router.openPage(.monthly) } label: {
            HStack(alignment: .bottom, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(DateUtil.display(DateUtil.today(), "MMMM")) harcaması")
                        .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    RollingAmount(value: flow.expense, font: .title.bold())
                        .lineLimit(1).minimumScaleFactor(0.6)
                    Text(budgets.isEmpty ? "Gelir \(Fmt.currency(flow.income))" : "Bütçede \(Fmt.currency(left)) kaldı")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 8)
                if bars.count > 1 { MiniBars(values: bars) }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .homeCard()
            .foregroundStyle(.primary)
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityHint("Aylık özeti açar")
    }

    static func greeting(_ now: Date = Date()) -> String {
        switch DateUtil.calendar.component(.hour, from: now) {
        case 5..<12: "Günaydın"
        case 12..<18: "İyi günler"
        case 18..<23: "İyi akşamlar"
        default: "İyi geceler"
        }
    }
}

// MARK: - B · Widget ızgarası

struct WidgetHome: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var editing: Transaction?
    @State private var spark: [Double] = []
    @State private var sparkKey: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SyncErrorBanner().padding(.horizontal, 16)
            CardStrip().reveal()
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                budgetTile.reveal(delay: 0.08)
                spendTile.reveal(delay: 0.14)
                investTile.reveal(delay: 0.2)
                attentionTile.reveal(delay: 0.26)
            }
            .padding(.horizontal, 16).padding(.top, 20)
            RecentSection(editing: $editing).padding(.horizontal, 16).padding(.top, 30).revealOnScroll()
            HomeCharts().padding(.horizontal, 16).padding(.top, 30).id("charts")
        }
        .padding(.bottom, 24)
        .task(id: HomeNumbers.key(model)) {
            let key = HomeNumbers.key(model)
            guard key != sparkKey else { return }
            spark = HomeNumbers.cumulativeExpense(model)
            sparkKey = key
        }
    }

    private func tile<C: View>(_ title: String, _ symbol: String, action: @escaping () -> Void,
                               @ViewBuilder _ content: () -> C) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: symbol).font(.caption.weight(.bold))
                    Text(title).font(.caption.weight(.semibold))
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
                }
                .foregroundStyle(.secondary)
                Spacer(minLength: 0)
                content()
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 150, alignment: .topLeading)
            .homeCard(radius: 22)
            .foregroundStyle(.primary)
        }
        .buttonStyle(PressStyle(scale: 0.95))
        .scrollFx(scale: 0.05)
    }

    private var budgetTile: some View {
        let budgets = model.budgetStates(MonthYear.current())
        let spent = Money.sum(budgets) { $0.spent }
        let limit = Money.sum(budgets) { $0.limit }
        let left = Money.sum(budgets) { max(0, $0.remaining) }
        let pct = limit > 0 ? min(1, spent / limit) : 0
        return tile("Bütçe", "chart.pie.fill", action: { router.select(.budgets) }) {
            if budgets.isEmpty {
                Text("Bütçe yok").font(.headline)
                Text("Bütçe sekmesinden ekle").font(.caption).foregroundStyle(.secondary)
            } else {
                Ring(fraction: pct, color: pct >= 1 ? Theme.expense : .primary)
                    .frame(width: 64, height: 64)
                Text("\(Fmt.currency(left)) kaldı").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    .lineLimit(1).minimumScaleFactor(0.7)
            }
        }
    }

    private var spendTile: some View {
        let flow = model.derived?.monthFlow ?? Calc.monthlyFlow(model.reportTransactions, MonthYear.current(), fx: model.fx)
        return tile("Bu ay harcama", "creditcard.fill", action: { router.openPage(.monthly) }) {
            RollingText(value: flow.expense, alignment: .leading)
                .font(.title3.bold().monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6)
            if spark.count > 1 { Sparkline(values: spark).frame(height: 40) }
        }
    }

    private var investTile: some View {
        let day = Money.sum(model.holdings) { $0.hasPrice ? ($0.dayChange ?? 0) : 0 }
        return tile("Yatırımlar", "chart.line.uptrend.xyaxis", action: { router.select(.investments) }) {
            if model.holdings.isEmpty {
                Text("Portföy boş").font(.headline)
                Text("Yatırımlar'dan ekle").font(.caption).foregroundStyle(.secondary)
            } else {
                RollingText(value: model.investValue, alignment: .leading)
                    .font(.title3.bold().monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6)
                Text("\(Fmt.signed(day)) bugün").font(.caption.monospacedDigit())
                    .foregroundStyle(day >= 0 ? Theme.income : Theme.expense)
            }
        }
    }

    private var attentionTile: some View {
        let items = AttentionList.build(model)
        let urgent = items.filter { $0.tone == .danger }.count
        return tile("Dikkat", "bell.badge.fill", action: { if let first = items.first { AttentionList.open(first.action, router: router) } }) {
            if items.isEmpty {
                Label("Her şey yolunda", systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.income)
            } else {
                HStack(spacing: 8) {
                    PulseDot(color: urgent > 0 ? Theme.expense : Theme.warning)
                    Text(urgent > 0 ? "\(urgent) acil konu" : "\(items.count) konu")
                        .font(.subheadline.weight(.semibold)).lineLimit(1)
                }
                Text(items.prefix(2).map(\.title).joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
        }
    }
}

/// Dolum halkası; ilk görünüşte dönerek dolar
struct Ring: View {
    let fraction: Double
    var color: Color = .primary
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(Color(.systemGray5), lineWidth: 8)
            Circle()
                .trim(from: 0, to: shown || reduceMotion ? fraction : 0)
                .stroke(color, style: StrokeStyle(lineWidth: 8, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.spring(response: 1, dampingFraction: 0.8).delay(0.2), value: shown)
            Text("%\((fraction * 100).rounded().safeInt)")
                .font(.caption.weight(.bold).monospacedDigit())
        }
        .onAppear { shown = true }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Bütçenin yüzde \((fraction * 100).rounded().safeInt) kullanıldı")
    }
}

/// Yanıp sönen uyarı noktası
struct PulseDot: View {
    let color: Color
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Circle().fill(color).frame(width: 10, height: 10)
            .background(Circle().fill(color.opacity(0.4)).scaleEffect(pulse ? 2.4 : 1).opacity(pulse ? 0 : 1))
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
            }
            .accessibilityHidden(true)
    }
}

// MARK: - C · Koyu, katmanlı

struct LayeredHome: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Binding var editing: Transaction?
    @State private var sheetIn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let base = Color(hex: "#0C0C10")
    static let sheet = Color(hex: "#16161C")

    var body: some View {
        let flow = model.derived?.monthFlow ?? Calc.monthlyFlow(model.reportTransactions, MonthYear.current(), fx: model.fx)
        VStack(spacing: 0) {
            SyncErrorBanner().padding(.horizontal, 16)
            Button { router.openPage(.accounts) } label: {
                VStack(spacing: 6) {
                    Text("Net varlık").font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.7))
                    RollingAmount(value: model.netWorth, font: .system(size: 44, weight: .bold))
                        .lineLimit(1).minimumScaleFactor(0.5)
                    Label("Bu ay \(Fmt.signed(flow.net))", systemImage: flow.net >= 0 ? "arrow.up.right" : "arrow.down.right")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .background(.white.opacity(0.14), in: Capsule())
                        .padding(.top, 6)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 16)
            }
            .buttonStyle(PressStyle(scale: 0.97))
            .padding(.top, 8)
            .reveal()
            .parallaxHeader()

            HomeQuickActions(glass: true).padding(.top, 24)
            CardStrip(includeTotal: false).padding(.top, 24).reveal(delay: 0.14)

            VStack(alignment: .leading, spacing: 0) {
                Capsule().fill(.white.opacity(0.2)).frame(width: 38, height: 5)
                    .frame(maxWidth: .infinity).padding(.bottom, 8)
                RecentSection(editing: $editing, boxed: false)
                monthGlass(flow).padding(.top, 18).revealOnScroll()
                AttentionList().padding(.top, 28).revealOnScroll()
                HomeCharts().padding(.top, 28).id("charts")
            }
            .environment(\.homeGlass, true)
            .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 32)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Self.sheet, in: UnevenRoundedRectangle(topLeadingRadius: 30, topTrailingRadius: 30, style: .continuous))
            .padding(.top, 22)
            .offset(y: sheetIn || reduceMotion ? 0 : 120)
            .opacity(sheetIn || reduceMotion ? 1 : 0.3)
            .onAppear { withAnimation(.spring(response: 0.7, dampingFraction: 0.85).delay(0.2)) { sheetIn = true } }
        }
        .background(alignment: .top) {
            ZStack(alignment: .top) {
                Self.base
                AmbientGlow(colors: [Color(hex: "#3B3BB0"), Color(hex: "#0F8A5A")], opacity: 0.8)
                    .frame(height: 460).offset(y: -60)
            }
            .frame(height: 900)
            .offset(y: -400)
            .padding(.bottom, -400)
        }
        .environment(\.colorScheme, .dark)
    }

    private func monthGlass(_ flow: Calc.Flow) -> some View {
        let budgets = model.budgetStates(MonthYear.current())
        let left = Money.sum(budgets) { max(0, $0.remaining) }
        return Button { router.openPage(.monthly) } label: {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(DateUtil.display(DateUtil.today(), "MMMM")) harcaması")
                        .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(Fmt.currency(flow.expense)).font(.headline.monospacedDigit())
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 3) {
                    Text(budgets.isEmpty ? "Gelir" : "Bütçede kalan")
                        .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(Fmt.currency(budgets.isEmpty ? flow.income : left)).font(.headline.monospacedDigit())
                }
            }
            .padding(16)
            .homeCard(radius: 20)
            .foregroundStyle(.primary)
        }
        .buttonStyle(PressStyle(scale: 0.98))
    }
}
