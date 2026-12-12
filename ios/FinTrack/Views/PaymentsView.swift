import SwiftUI
import FinTrackCore
import FinTrackData

/// Ödemeler sekmesi (web /payments liste görünümü + telefon hafta şeridi): kart
/// ekstreleri ve kredi taksitleri ay ay. "Öde" web payRow: ödeme işlemi + ayın kaydı "ödendi".
/// Satıra basılı tutun / kaydırın: düzenle, atla, ödendiyi geri al, sıfırla.
struct PaymentsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var month = String(DateUtil.today().prefix(7))
    @State private var paying: PaymentRow?
    @State private var editingRow: PaymentRow?
    @State private var settingsTarget: TargetBox?
    @State private var unpaying: PaymentRow?
    @State private var showTracking = false
    @State private var errorMessage: String?

    struct TargetBox: Identifiable { var target: PaymentTarget; var id: String { target.key } }
    @State private var cached: (key: String, board: (targets: [PaymentTarget], monthRows: [PaymentRow], carryRows: [PaymentRow]))?

    /// Takvim (kart ödemesi tanıma dahil) ay ve veri değişmedikçe yeniden kurulmaz
    private var board: (targets: [PaymentTarget], monthRows: [PaymentRow], carryRows: [PaymentRow]) {
        if let c = cached, c.key == cacheKey { return c.board }
        return model.paymentBoard(month: month)
    }
    private var cacheKey: String { "\(month)|\(model.derivedStamp)|\(model.transactions.count)|\(model.paymentOccurrences.count)" }

    var body: some View {
        let board = self.board
        let summary = PaymentSchedule.summarizeRows(board.monthRows, fx: model.fx)
        let setup = board.targets.filter { $0.isActive && $0.needsSetup }
        List {
            Section {
                VStack(spacing: 12) {
                    WeekStrip(days: model.derived?.paymentDays ?? [:])
                    monthSwitcher
                    summaryView(summary, carry: board.carryRows)
                }
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                .listRowBackground(Color.clear)
            }
            if !setup.isEmpty {
                Section {
                    ForEach(setup, id: \.key) { t in
                        Button { settingsTarget = TargetBox(target: t) } label: {
                            Label("\(t.name): son ödeme günü girilmedi — girmek için dokun",
                                  systemImage: "exclamationmark.circle")
                                .font(.footnote)
                        }
                    }
                }
            }
            section("Önceki aylardan gecikmiş", board.carryRows, showMonth: true)
            section("Gecikmiş", board.monthRows.filter { $0.isActionable && $0.timing == .overdue })
            section("Bugün ve önümüzdeki 7 gün", board.monthRows.filter { $0.isActionable && ($0.timing == .today || $0.timing == .soon) })
            section("Ayın geri kalanı", board.monthRows.filter { $0.isActionable && ($0.timing == .later || $0.timing == .done) })
            section("Ödenenler", board.monthRows.filter { $0.state == .paid || $0.state == .clear }, done: true)
            section("Atlananlar", board.monthRows.filter { $0.state == .skipped }, done: true)
            if !board.targets.isEmpty {
                Section {
                    Button { showTracking = true } label: {
                        Label("Takip edilen kartlar ve borçlar", systemImage: "slider.horizontal.3")
                    }
                }
            }
        }
        .homeList()
        .overlay {
            if board.targets.filter(\.isActive).isEmpty {
                ContentUnavailableView("Takip edilen ödeme yok", systemImage: "calendar.badge.checkmark",
                                       description: Text("Kredi kartları ve 'borçluyum' borçlar burada ay ay izlenir."))
            }
        }
        .refreshable { await model.refresh() }
        .orbitBackdrop()
        .navigationTitle("Ödemeler")
        .sheet(item: $paying) { PayRowSheet(row: $0) }
        .sheet(item: $editingRow) { PaymentEditSheet(row: $0) }
        .sheet(item: $settingsTarget) { PlanSettingsSheet(target: $0.target) }
        .sheet(isPresented: $showTracking) { TrackingListSheet(month: month) }
        .confirmationDialog("Ödendi işareti kaldırılsın mı?", isPresented: Binding(get: { unpaying != nil },
                                                                                set: { if !$0 { unpaying = nil } }),
                            titleVisibility: .visible) {
            if let r = unpaying {
                if r.occurrence?.transactionId != nil {
                    Button("İşaret ve ödeme işlemi silinsin", role: .destructive) { run { try await model.unpayRow(r, deleteTransaction: true) } }
                }
                Button("Yalnız işaret kalksın") { run { try await model.unpayRow(r, deleteTransaction: false) } }
            }
        } message: {
            Text("Ödeme işlemi silinirse bakiye (ve borçta ödenen tutar) geri alınır.")
        }
        .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("Tamam", role: .cancel) {}
        } message: { Text(errorMessage ?? "") }
        .task(id: cacheKey) {
            // Sekmeye her dönüşte değil, yalnız anahtar değişince
            guard cached?.0 != cacheKey else { return }
            cached = (cacheKey, model.paymentBoard(month: month))
        }
    }

    private var monthSwitcher: some View {
        HStack {
            Button { month = PaymentSchedule.shiftMonth(month, -1) } label: {
                Image(systemName: "chevron.left").frame(width: 44, height: 32)
            }
            .accessibilityLabel("Önceki ay")
            Spacer()
            Text(title(month)).font(.headline)
            Spacer()
            Button { month = PaymentSchedule.shiftMonth(month, 1) } label: {
                Image(systemName: "chevron.right").frame(width: 44, height: 32)
            }
            .accessibilityLabel("Sonraki ay")
        }
        .buttonStyle(.borderless)
    }

    private func title(_ m: String) -> String {
        let p = m.split(separator: "-").compactMap { Int($0) }
        return p.count == 2 ? DateUtil.monthTitle(MonthYear(month: p[1], year: p[0])) : m
    }

    /// Seçilen ayın Toplam / Ödenen / Kalan kutuları ve altında kısa notlar
    private func summaryView(_ s: PaymentSummary, carry: [PaymentRow]) -> some View {
        let carryOverdue = carry.count
        let carryTry = Money.sum(carry) { model.fx.toBaseTry($0.remaining, $0.target.currency) }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                StatBox(label: "Toplam", value: Fmt.currency(s.totalTry), raw: s.totalTry)
                StatBox(label: "Ödenen", value: Fmt.currency(s.paidTry), color: Theme.income, raw: s.paidTry)
                StatBox(label: "Kalan", value: Fmt.currency(s.remainingTry), raw: s.remainingTry)
            }
            VStack(alignment: .leading, spacing: 6) {
                if s.overdueCount + carryOverdue > 0 {
                    note("exclamationmark.circle.fill",
                         "Gecikmiş \(s.overdueCount + carryOverdue) · \(Fmt.currency(Money.add(s.overdueTry, carryTry)))",
                         Theme.expense)
                }
                if s.unknownCount > 0 {
                    note("questionmark.circle.fill",
                         "\(s.unknownCount) ödemenin tutarı girilmedi. Satıra basılı tutup Düzenle'ye dokun.",
                         Theme.warning)
                }
                if let next = s.next {
                    note("calendar", "Sıradaki: \(next.target.name) · \(DateUtil.display(next.dueDate, "d MMM"))\(next.amount.map { " · " + Fmt.currency($0, next.target.currency) } ?? "")",
                         Theme.planned)
                }
            }
        }
    }

    /// Özetin altındaki kısa not: ikon + yazı, rengin soluk zemininde (eşitleme bandıyla aynı dil)
    private func note(_ icon: String, _ text: String, _ color: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon).foregroundStyle(color)
            Text(text).foregroundStyle(.primary)
            Spacer(minLength: 0)
        }
        .font(.caption.monospacedDigit())
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(color.opacity(0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func section(_ title: String, _ rows: [PaymentRow], showMonth: Bool = false, done: Bool = false) -> some View {
        if !rows.isEmpty {
            Section {
                ForEach(rows) { r in
                    PaymentRowView(row: r, showMonth: showMonth) { pay(r) }
                        .contentShape(Rectangle())
                        .onTapGesture { editingRow = r }
                        .contextMenu { rowActions(r) }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if r.state == .paid && r.occurrence?.status == "paid" {
                                Button("Geri al") { unpaying = r }.tint(.orange)
                            } else if r.state == .skipped {
                                Button("Atlamayı kaldır") { run { try await model.setRowSkipped(r, false) } }.tint(Theme.income)
                            } else if r.isActionable {
                                Button("Atla") { run { try await model.setRowSkipped(r, true) } }.tint(.gray)
                            }
                            Button("Düzenle") { editingRow = r }.tint(Theme.planned)
                        }
                }
            } header: {
                HStack {
                    Text(title)
                    Spacer()
                    let sum = done ? Money.sum(rows) { model.fx.toBaseTry($0.paidAmount, $0.target.currency) }
                                   : Money.sum(rows) { model.fx.toBaseTry($0.remaining, $0.target.currency) }
                    Text(sum > 0 ? "\(rows.count) · \(Fmt.whole(sum))\(done ? " ödendi" : "")" : "\(rows.count) ödeme")
                        .monospacedDigit()
                }
            }
        }
    }

    private func pay(_ r: PaymentRow) { paying = r }

    @ViewBuilder private func rowActions(_ r: PaymentRow) -> some View {
        if r.isActionable { Button { pay(r) } label: { Label("Öde", systemImage: "checkmark.circle") } }
        Button { editingRow = r } label: { Label("Düzenle", systemImage: "pencil") }
        if r.state == .skipped {
            Button { run { try await model.setRowSkipped(r, false) } } label: { Label("Atlamayı kaldır", systemImage: "arrow.uturn.backward") }
        } else if r.isActionable {
            Button { run { try await model.setRowSkipped(r, true) } } label: { Label("Bu ayı atla", systemImage: "forward") }
        }
        if r.occurrence?.status == "paid" {
            Button { unpaying = r } label: { Label("Ödendi işaretini kaldır", systemImage: "arrow.uturn.backward.circle") }
        }
        if r.custom.amount || r.custom.dueDate || r.custom.fromAccount {
            Button { run { try await model.resetRowOverrides(r) } } label: { Label("Bu ayın özel değerlerini sıfırla", systemImage: "eraser") }
        }
        Button { settingsTarget = TargetBox(target: r.target) } label: { Label("\(r.target.name) ayarları", systemImage: "gearshape") }
    }

    private func run(_ op: @escaping () async throws -> Void) {
        Task {
            do { try await op(); Haptics.success() }
            catch { errorMessage = error.localizedDescription }
        }
    }
}

/// Takip edilen kartlar ve borçlar (web TrackingManagerModal): aç / kapat, ayarlar.
struct TrackingListSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let month: String
    @State private var settings: PaymentsView.TargetBox?

    /// Güncel hedefler (aç/kapat anında yansısın)
    private var targets: [PaymentTarget] { model.paymentBoard(month: month).targets }
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            List {
                ForEach(targets, id: \.key) { t in
                    HStack {
                        IconBadge(symbol: t.kind == .card ? "creditcard" : "building.columns", color: Color(hex: t.color), size: 30)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.name)
                            Text(t.needsSetup ? "Ödeme günü girilmedi" : t.dayOfMonth.map { "Her ayın \($0)'i" } ?? "")
                                .font(.caption).foregroundStyle(t.needsSetup ? Theme.warning : .secondary)
                        }
                        Spacer()
                        Toggle("", isOn: Binding(get: { t.isActive }, set: { on in
                            Task {
                                do { try await model.setTracking(t, on) } catch { errorMessage = error.localizedDescription }
                            }
                        }))
                        .labelsHidden()
                    }
                    .contentShape(Rectangle())
                    .onTapGesture { settings = PaymentsView.TargetBox(target: t) }
                }
            }
            .navigationTitle("Takip edilenler")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Bitti") { dismiss() } } }
            .sheet(item: $settings) { PlanSettingsSheet(target: $0.target) }
            .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
        }
    }
}

struct PaymentRowView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    let row: PaymentRow
    var showMonth = false
    var onPay: () -> Void

    var body: some View {
        if typeSize.isAccessibilitySize {
            // Büyük yazıda tutar ve "Öde" alta iner (sıkışıp kesilmesin)
            VStack(alignment: .leading, spacing: 6) {
                Text(row.target.name)
                pill
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
                if let note = amountNote { Text(note).font(.caption).foregroundStyle(.secondary) }
                HStack {
                    Text(amountText).font(.subheadline.monospacedDigit().weight(.semibold))
                    Spacer()
                    if row.isActionable {
                        Button("Öde", action: onPay)
                            .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(Theme.onAccent)
                    }
                }
            }
            .padding(.vertical, 2)
        } else {
            compactBody
        }
    }

    private var compactBody: some View {
        HStack(alignment: .top, spacing: 12) {
            IconBadge(symbol: row.target.kind == .card ? "creditcard" : "building.columns",
                      color: Color(hex: row.target.color), size: 36)
            VStack(alignment: .leading, spacing: 3) {
                Text(row.target.name).lineLimit(1)
                pill
                Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                if let note = amountNote {
                    Text(note).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 6) {
                Text(amountText)
                    .font(.subheadline.monospacedDigit().weight(.semibold))
                    .foregroundStyle(row.amount == nil && row.paidAmount == 0 ? Color.secondary : Color.primary)
                    .lineLimit(1)
                if row.isActionable {
                    Button("Öde", action: onPay)
                        .font(.caption.bold())
                        .buttonStyle(.borderedProminent)
                        .tint(Theme.accent)
                        .foregroundStyle(Theme.onAccent)
                        .controlSize(.small)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
    }

    private var subtitle: String {
        var parts: [String] = []
        let kind = row.target.kind == .card ? "Kredi kartı" : (row.target.debt?.counterparty.flatMap { $0.isEmpty ? nil : $0 } ?? "Borç")
        parts.append(kind)
        parts.append((showMonth ? DateUtil.display(row.dueDate, "d MMM yyyy") : DateUtil.display(row.dueDate, "d MMM EEE")) + " · " + dueLabel)
        if let from = model.account(row.fromAccountId) { parts.append(from.name) }
        return parts.joined(separator: " · ")
    }

    /// web dueLabel
    private var dueLabel: String {
        switch row.state {
        case .paid: return row.paidDate.map { "\(DateUtil.display($0, "d MMM")) ödendi" } ?? "Ödendi"
        case .skipped: return "Bu ay atlandı"
        case .clear: return "Ödenecek tutar yok"
        default: break
        }
        if row.timing == .done { return "Takip başlangıcından önce" }
        let d = row.daysLeft
        if d < 0 { return "\(-d) gün gecikti" }
        if d == 0 { return "Son gün bugün" }
        if d == 1 { return "Yarın" }
        return "\(d) gün kaldı"
    }

    private var amountText: String {
        let cur = row.target.currency
        if let a = row.amount { return Fmt.currency(a, cur) }
        if row.paidAmount > 0 { return Fmt.currency(row.paidAmount, cur) }
        return "Tutar girilmedi"
    }

    /// web amountNote
    private var amountNote: String? {
        let cur = row.target.currency
        switch row.state {
        case .partial:
            return "\(Fmt.currency(row.paidAmount, cur)) ödendi · kalan \(Fmt.currency(row.remaining, cur))"
        case .paid where row.amount != nil && row.paidAmount != row.amount:
            return "\(Fmt.currency(row.paidAmount, cur)) ödendi"
        case .paid, .skipped, .clear:
            return nil
        default:
            if row.amountSource == .custom { return "bu aya özel" }
            if row.amountSource == .derived { return "aylık taksit" }
            if row.target.kind == .card && row.amount == nil && row.isActionable { return "ekstre tutarını web'de gir" }
            return nil
        }
    }

    /// web durum etiketi
    private var pill: some View {
        let (text, color): (String, Color) = {
            let oto = row.paidVia == .detected ? " · oto" : ""
            switch row.state {
            case .paid: return ("Ödendi" + oto, Theme.income)
            case .partial: return ((row.timing == .overdue ? "Kısmi · gecikti" : "Kısmi") + oto, Theme.warning)
            case .skipped: return ("Atlandı", .secondary)
            case .clear: return ("Borç yok", .secondary)
            case .open:
                switch row.timing {
                case .overdue: return ("Gecikti", Theme.expense)
                case .today: return ("Bugün", Theme.warning)
                case .soon: return ("Yaklaşıyor", Theme.planned)
                case .later: return ("Bekliyor", .secondary)
                case .done: return ("Takip dışı", .secondary)
                }
            }
        }()
        return Text(text).font(.caption.bold())
            .padding(.horizontal, 6).padding(.vertical, 2)
            .foregroundStyle(color)
            .background(color.opacity(0.14), in: Capsule())
            .fixedSize()
    }
}

/// Bugünden başlayan 7 gün (web `WeekStrip.tsx`): bugün koyu zeminli; altta nokta —
/// ödenecek varsa turuncu, yalnız ödenmiş varsa yeşil. Gelecek ayın günleri de sayılır.
struct WeekStrip: View {
    let days: [String: Derived.PaymentDay]

    private static let names = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cts"]

    var body: some View {
        let cal = DateUtil.calendar
        let start = cal.startOfDay(for: Date())
        let dates = (0..<7).compactMap { cal.date(byAdding: .day, value: $0, to: start) }
        HStack(spacing: 6) {
            ForEach(Array(dates.enumerated()), id: \.offset) { i, d in
                let e = days[DateUtil.day(d)]
                let today = i == 0
                VStack(spacing: 2) {
                    Text(Self.names[cal.component(.weekday, from: d) - 1])
                        .font(.caption)
                        .foregroundStyle(today ? Color(.systemBackground).opacity(0.8) : .secondary)
                    Text("\(cal.component(.day, from: d))")
                        .font(.body.bold().monospacedDigit())
                        .foregroundStyle(today ? Color(.systemBackground) : .primary)
                    Circle()
                        .fill((e?.open ?? 0) > 0 ? Theme.warning : (e?.paid ?? 0) > 0 ? Theme.income : .clear)
                        .frame(width: 6, height: 6)
                        .padding(.top, 2)
                }
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .background(today ? Color.primary : Color(.tertiarySystemFill),
                            in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label(d, e))
            }
        }
    }

    private func label(_ d: Date, _ e: Derived.PaymentDay?) -> String {
        var s = DateUtil.display(DateUtil.day(d), "d MMMM EEEE")
        if let e, e.open > 0 { s += ": \(e.open) ödeme" } else if let e, e.paid > 0 { s += ": ödendi" }
        return s
    }
}
