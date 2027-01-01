import SwiftUI
import FinTrackCore
import FinTrackData

/// Seyahat detayı. Hedef kökte kayıtlı.
struct TripRoute: Hashable { var id: String }

extension Trips.SkipReason {
    var label: String {
        switch self {
        case .debt: "Borç ödemesi"
        case .subscription: "Abonelik"
        case .regular: "Düzenli ödeme"
        case .manual: "Sen çıkardın"
        }
    }
}

private enum TripText {
    /// "3 – 9 Ağu 2026" · "28 Tem – 4 Ağu 2026" · "30 Ara 2026 – 2 Oca 2027"
    static func dates(_ t: Trip) -> String {
        if t.startDate == t.endDate { return DateUtil.display(t.startDate) }
        let start = t.startDate.prefix(7) == t.endDate.prefix(7) ? "d" : t.startDate.prefix(4) == t.endDate.prefix(4) ? "d MMM" : "d MMM yyyy"
        return "\(DateUtil.display(t.startDate, start)) – \(DateUtil.display(t.endDate))"
    }

    /// "7 gün" · süren seyahatte "3. gün / 7 gün"
    static func length(_ s: Trips.Summary) -> String {
        s.status == .active ? "\(s.elapsed). gün / \(s.days) gün" : "\(s.days) gün"
    }
}

private struct TripStatusPill: View {
    let status: Trips.Status

    var body: some View {
        switch status {
        case .active: Pill(text: "Sürüyor", color: Theme.income)
        case .upcoming: Pill(text: "Yaklaşıyor", color: Theme.planned)
        case .past: EmptyView()
        }
    }
}

// MARK: - Liste

/// Menü → Seyahatler (web /trips): adı ve tarihleri olan dönemler; o günlerdeki
/// harcamalar kendiliğinden bağlanır (kurallar Trips.swift).
struct TripsPage: View {
    @Environment(AppModel.self) private var model
    @State private var newTrip = false
    @State private var summaries: [String: Trips.Summary] = [:]

    var body: some View {
        List {
            Section {
                ForEach(Trips.sorted(model.trips)) { t in
                    NavigationLink(value: TripRoute(id: t.id)) { row(t, summaries[t.id]) }
                }
            }
        }
        .homeList()
        .overlay {
            if model.trips.isEmpty {
                ContentUnavailableView {
                    Label("Henüz seyahat yok", systemImage: "airplane")
                } description: {
                    Text("Adını ve tarihlerini yaz; o günlerdeki harcamaların kendiliğinden bağlansın. Geçmiş bir tatil de ekleyebilirsin.")
                }
            }
        }
        .refreshable { await model.refresh() }
        .orbitBackdrop()
        .navigationTitle("Seyahatler")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !model.isAllWorkspaces {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { newTrip = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("Seyahat ekle")
                }
            }
        }
        .sheet(isPresented: $newTrip) { TripFormView(editing: nil) }
        .task(id: "\(model.dataVersion)|\(DateUtil.today())") {
            let work = model.trips.map { ($0, model.tripInput($0)) }
            let out = await Task.detached(priority: .userInitiated) {
                Dictionary(work.map { ($0.0.id, Trips.summary($0.0, $0.1)) }, uniquingKeysWith: { a, _ in a })
            }.value
            if !Task.isCancelled { summaries = out }
        }
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-newtrip") { newTrip = true }
            #endif
        }
    }

    private func row(_ t: Trip, _ s: Trips.Summary?) -> some View {
        AmountRow {
            IconBadge(symbol: "airplane", color: Theme.planned)
        } title: {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(t.name).font(.subheadline.weight(.medium)).lineLimit(1)
                    TripStatusPill(status: Trips.status(t))
                }
                Text(TripText.dates(t)).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                if let d = s?.daily, d > 0 {
                    Text("Günde \(Fmt.currency(d))").font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
        } trailing: {
            Text(s.map { Fmt.currency($0.total) } ?? "…")
                .font(.subheadline.monospacedDigit().weight(.semibold))
                .lineLimit(1).layoutPriority(1)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Detay

struct TripDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let route: TripRoute
    @State private var summary: Trips.Summary?
    @State private var editingTrip = false
    @State private var picking = false
    @State private var editing: Transaction?
    @State private var saving = false
    @State private var errorMessage: String?

    private var trip: Trip? { model.trips.first { $0.id == route.id } }

    var body: some View {
        List {
            if let trip, let s = summary { content(trip, s) }
        }
        .homeList()
        .overlay {
            if trip == nil {
                ContentUnavailableView("Seyahat bulunamadı", systemImage: "airplane",
                                       description: Text("Silinmiş ya da başka bir alanda olabilir."))
            } else if summary == nil {
                ProgressView()
            }
        }
        .orbitBackdrop()
        .navigationTitle(trip?.name ?? "Seyahat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if trip != nil, !model.isAllWorkspaces {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { editingTrip = true } label: { Image(systemName: "pencil") }
                        .accessibilityLabel("Seyahati düzenle")
                }
            }
        }
        .sheet(isPresented: $editingTrip) { TripFormView(editing: trip) }
        .sheet(isPresented: $picking) { if let trip { TripPickerSheet(trip: trip) } }
        .transactionEditor($editing)
        .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("Tamam", role: .cancel) {}
        } message: { Text(errorMessage ?? "") }
        .task(id: "\(model.dataVersion)|\(DateUtil.today())") {
            guard let trip else { return }
            let input = model.tripInput(trip)
            let s = await Task.detached(priority: .userInitiated) { Trips.summary(trip, input) }.value
            guard !Task.isCancelled else { return }
            summary = s
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-trippick") { picking = true }
            #endif
        }
        // Düzenleme penceresinden silinince listeye dönülür
        .onChange(of: trip == nil) { _, gone in if gone { dismiss() } }
    }

    @ViewBuilder private func content(_ trip: Trip, _ s: Trips.Summary) -> some View {
        Section {
            AdaptiveStack(spacing: 12) {
                kpi("Toplam harcama", Fmt.currency(s.total), "\(s.items.count) harcama")
                kpi("Günlük ortalama", s.daily.map { Fmt.currency($0) } ?? "—",
                    s.status == .upcoming ? "Seyahat başlayınca hesaplanır" : "\(s.elapsed) günün ortalaması")
            }
            AdaptiveStack(spacing: 12) {
                kpi("En çok harcadığın", s.categories.first.map { name($0.categoryId) } ?? "—",
                    s.categories.first.map { "\(Fmt.currency($0.amount)) · %\($0.share.rounded().safeInt)" })
                kpi("Başka günlerde ödenen", Fmt.currency(s.outside),
                    s.outside == 0 ? "Bileti ya da oteli önceden aldıysan ekle" : "Günlük ortalamaya girmez")
            }
        } header: {
            HStack(spacing: 6) {
                Text("\(TripText.dates(trip)) · \(TripText.length(s))")
                TripStatusPill(status: s.status)
            }
            .textCase(nil)
        }

        if !s.categories.isEmpty {
            Section("Neye harcadın") {
                ForEach(s.categories) { c in
                    AmountRow(spacing: 10) {
                        categoryIcon(c.categoryId)
                    } title: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name(c.categoryId)).lineLimit(1)
                            Text("%\(c.share.rounded().safeInt)").font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    } trailing: {
                        amount(c.amount)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }

        if !s.skipped.isEmpty {
            Section("Bu günlerde olup sayılmayanlar") {
                ForEach(s.skipped) { k in
                    AmountRow(spacing: 10) {
                        categoryIcon(k.tx.categoryId)
                    } title: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(k.tx.description).lineLimit(1)
                            Text("\(DateUtil.display(k.tx.date, "d MMM")) · \(k.reason.label)")
                                .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                        }
                    } trailing: {
                        HStack(spacing: 10) {
                            amount(model.fx.baseAmount(k.tx))
                            if !model.isAllWorkspaces {
                                Button("Ekle") { add(k.tx, to: trip) }
                                    .buttonStyle(.bordered).controlSize(.small).disabled(saving)
                                    .accessibilityLabel("\(k.tx.description) harcamasını seyahate ekle")
                            }
                        }
                        .layoutPriority(1)   // yer daralınca başlık kısalır, tutar kesilmez
                    }
                }
            }
        }

        if !model.isAllWorkspaces {
            Section {
                Button { picking = true } label: { Label("Harcamaları seç", systemImage: "checklist") }
            } footer: {
                if s.items.isEmpty {
                    Text(s.status == .upcoming ? "Seyahat başlayınca harcamaların burada görünür." : "Bu tarihlerde seyahate sayılan harcama yok.")
                }
            }
        }

        ForEach(byDay(s.items), id: \.day) { d in
            Section(DateUtil.sectionTitle(d.day)) {
                ForEach(d.items) { t in
                    // Toplanmış taksit satırı yerine defterdeki ilk taksit açılır
                    Button { editing = model.transactions.first { $0.id == t.id } ?? t } label: { TransactionRow(t: t) }
                        .buttonStyle(.plain)
                }
            }
        }
    }

    private func byDay(_ items: [Transaction]) -> [(day: String, items: [Transaction])] {
        Dictionary(grouping: items) { String($0.date.prefix(10)) }
            .map { (day: $0.key, items: $0.value) }
            .sorted { $0.day > $1.day }
    }

    private func add(_ tx: Transaction, to trip: Trip) {
        saving = true
        let input = model.tripInput(trip)
        Task {
            do {
                let out = await Task.detached(priority: .userInitiated) { Trips.setMember(trip, tx, true, input) }.value
                try await model.saveTrip(out)
                Haptics.success()
            } catch {
                errorMessage = error.localizedDescription
            }
            saving = false
        }
    }

    private func kpi(_ title: String, _ value: String, _ note: String?) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.footnote).foregroundStyle(.secondary)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.75)
            if let note { Text(note).font(.footnote.monospacedDigit()).foregroundStyle(.secondary).padding(.top, 2) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }

    private func amount(_ v: Double) -> some View {
        Text(Fmt.currency(v)).font(.subheadline.monospacedDigit().weight(.semibold)).lineLimit(1)
    }

    private func name(_ id: String?) -> String { model.category(id)?.name ?? "Kategorisiz" }

    @ViewBuilder private func categoryIcon(_ id: String?) -> some View {
        if let c = model.category(id) {
            let i = Icons.category(c.icon)
            IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color), size: 32)
        } else {
            IconBadge(symbol: "tag", color: .gray, size: 32)
        }
    }
}

// MARK: - Harcamaları seç

/// Seyahate harcama ekleme / çıkarma: önce seyahatin günleri, sonra en yakın günler.
/// İşaretler "Kaydet"e basınca tek seferde yazılır.
private struct TripPickerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let trip: Trip

    private struct Row: Identifiable, Sendable {
        let tx: Transaction
        let text: String
        let reason: Trips.SkipReason?
        let counted: Bool
        let near: Bool
        var id: String { tx.id }
    }

    @State private var rows: [Row]?
    @State private var changes: [String: Bool] = [:]
    @State private var query = ""
    @State private var busy = false
    @State private var errorMessage: String?

    private static let othersShown = 40

    var body: some View {
        NavigationStack {
            List {
                if let rows {
                    let q = BankRules.foldText(query)
                    let found = q.isEmpty ? rows : rows.filter { $0.text.contains(q) }
                    let near = found.filter(\.near), others = found.filter { !$0.near }
                    if !near.isEmpty { Section("Bu seyahatin günleri") { ForEach(near) { row($0) } } }
                    if !others.isEmpty {
                        Section {
                            ForEach(others.prefix(Self.othersShown)) { row($0) }
                        } header: {
                            Text("Diğer günler")
                        } footer: {
                            if others.count > Self.othersShown {
                                Text("Seyahate en yakın \(Self.othersShown) harcama gösteriliyor. Kalanlar için ara.")
                            }
                        }
                    }
                }
            }
            .overlay {
                if let rows {
                    if rows.isEmpty { ContentUnavailableView("Henüz harcama yok", systemImage: "tray") }
                } else {
                    ProgressView()
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Ad, tutar ya da tarih ara")
            .disabled(busy)
            .navigationTitle("Harcamaları seç")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else { Button("Kaydet", action: save).bold().disabled(changes.isEmpty) }
                }
            }
            .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
        }
        .interactiveDismissDisabled(!changes.isEmpty)
        .task { await load() }
    }

    private func row(_ r: Row) -> some View {
        let checked = changes[r.id] ?? r.counted
        return Button {
            changes[r.id] = checked == r.counted ? !r.counted : nil
        } label: {
            AmountRow(spacing: 12) {
                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(checked ? Theme.accent : Color.secondary)
            } title: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.tx.description).font(.subheadline).lineLimit(1)
                    // Sayılmama nedeni varsa hesap adının yerine geçer (ikisi yan yana sığmıyor)
                    Text([DateUtil.display(r.tx.date), (checked ? nil : r.reason?.label) ?? model.account(r.tx.accountId)?.name]
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            } trailing: {
                Text(Fmt.currency(r.tx.amount, r.tx.currency)).font(.subheadline.monospacedDigit().weight(.medium)).lineLimit(1).layoutPriority(1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(checked ? .isSelected : [])
    }

    private func load() async {
        let t = self.trip, input = model.tripInput(t)
        let accounts = Dictionary(model.accounts.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let out = await Task.detached(priority: .userInitiated) { () -> [Row] in
            let s = Trips.summary(t, input)
            let counted = Set(s.items.map(\.id))
            let reasons = Dictionary(s.skipped.map { ($0.tx.id, $0.reason) }, uniquingKeysWith: { a, _ in a })
            let start = DateUtil.parseDay(t.startDate) ?? Date.distantPast, end = DateUtil.parseDay(t.endDate) ?? Date.distantFuture
            func gap(_ x: Transaction) -> TimeInterval {
                guard let d = DateUtil.parseDay(x.date) else { return .greatestFiniteMagnitude }
                return d < start ? start.timeIntervalSince(d) : max(0, d.timeIntervalSince(end))
            }
            let all = input.transactions
                .filter { $0.type == .expense && ($0.icon ?? "").isEmpty && Calc.isFlow($0, asOf: input.asOf) }
                .map { x -> (row: Row, gap: TimeInterval) in
                    let near = counted.contains(x.id) || reasons[x.id] != nil
                    let text = BankRules.foldText([x.description, x.merchant ?? "", accounts[x.accountId] ?? "",
                                                   Fmt.amountInput(x.amount), DateUtil.display(x.date)].joined(separator: " "))
                    return (Row(tx: x, text: text, reason: reasons[x.id], counted: counted.contains(x.id), near: near), gap(x))
                }
            let near = all.filter(\.row.near).map(\.row).sorted { $0.tx.date > $1.tx.date }
            return near + all.filter { !$0.row.near }.sorted { $0.gap < $1.gap }.map(\.row)
        }.value
        if !Task.isCancelled { rows = out }
    }

    private func save() {
        guard let rows else { return }
        let picked = rows.compactMap { r in changes[r.id].map { (r.tx, $0) } }
        let base = model.trips.first { $0.id == trip.id } ?? trip
        let input = model.tripInput(base)
        busy = true
        Task {
            do {
                let out = await Task.detached(priority: .userInitiated) {
                    picked.reduce(base) { Trips.setMember($0, $1.0, $1.1, input) }
                }.value
                try await model.saveTrip(out)
                Haptics.success()
                dismiss()
            } catch {
                errorMessage = error.localizedDescription
            }
            busy = false
        }
    }
}

// MARK: - Form

struct TripFormView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let editing: Trip?

    @State private var name = ""
    @State private var start = Date()
    @State private var end = Calendar.current.date(byAdding: .day, value: 6, to: Date()) ?? Date()
    @State private var preview: String?
    @State private var busy = false
    @State private var errorMessage: String?
    @State private var confirmDelete = false
    @State private var newId = UUID().uuidString.lowercased()

    private var draft: Trip {
        var t = editing ?? Trip(raw: ["id": .string(newId), "deleted_at": .null])
        t.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        t.startDate = DateUtil.day(start)
        t.endDate = DateUtil.day(max(start, end))
        return t
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Seyahatin adı (ör. Kapadokya)", text: $name)
                    DatePicker("Başlangıç", selection: $start, displayedComponents: .date)
                    DatePicker("Bitiş", selection: $end, in: start..., displayedComponents: .date)
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if let preview { Text(preview).monospacedDigit() }
                        Text("Kira gibi düzenli ödemeler, abonelikler ve borç ödemeleri sayılmaz.")
                    }
                }
                .environment(\.locale, Locale(identifier: "tr_TR"))
                if editing != nil {
                    Section {
                        Button("Seyahati sil", role: .destructive) { confirmDelete = true }
                    } footer: {
                        Text("Harcamaların silinmez; yalnız bu seyahat kalkar.")
                    }
                }
            }
            .disabled(busy)
            .navigationTitle(editing == nil ? "Yeni seyahat" : "Seyahati düzenle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Kaydet") { run { try await model.saveTrip(draft) } }.bold().disabled(draft.name.isEmpty)
                    }
                }
            }
            .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
            .confirmationDialog("Seyahat silinsin mi?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Sil", role: .destructive) {
                    if let t = editing { run { try await model.deleteTrip(t) } }
                }
            }
        }
        .onAppear {
            guard let t = editing else { return }
            name = t.name
            start = DateUtil.parseDay(t.startDate) ?? start
            end = DateUtil.parseDay(t.endDate) ?? end
        }
        // Başlangıç bitişi geçerse bitiş de kayar
        .onChange(of: start) { _, s in if end < s { end = s } }
        .task(id: "\(DateUtil.day(start))|\(DateUtil.day(end))") {
            let t = draft, input = model.tripInput(t)
            let s = await Task.detached(priority: .userInitiated) { Trips.summary(t, input) }.value
            guard !Task.isCancelled else { return }
            preview = !s.items.isEmpty ? "\(s.items.count) harcama bağlanacak: \(Fmt.currency(s.total))"
                : s.status == .past ? "Bu tarihlerde seyahate sayılacak harcama yok."
                : "O günlerde girdiğin harcamalar kendiliğinden bağlanacak."
        }
    }

    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        busy = true
        Task {
            do {
                try await work()
                Haptics.success()
                dismiss()
            } catch {
                errorMessage = error.localizedDescription
            }
            busy = false
        }
    }
}
