import SwiftUI
import CoreTransferable
import UniformTypeIdentifiers
import FinTrackCore
import FinTrackData

/// İşlem listesi süzgeci: dönem, tür, hesap, kategori, kişi, etiket.
struct TxFilter: Hashable {
    var type: TransactionType?
    var accountId: String?
    /// Kategori (alt kategorileriyle birlikte)
    var categoryIds: Set<String>?
    var categoryName: String?
    var pendingOnly = false
    /// Etiket anahtarı (Tags.key)
    var tagKey: String?
    /// Kişi (aile üyesi ya da alıcı)
    var personId: String?

    /// Dönem dışındaki süzgeçlerden biri açık mı
    var isActive: Bool { type != nil || accountId != nil || categoryIds != nil || pendingOnly || tagKey != nil || personId != nil }

    func matches(_ t: Transaction) -> Bool {
        if let type, Calc.listType(t) != type { return false }
        if let a = accountId, !Calc.touchesAccount(t, a) { return false }
        if pendingOnly && !Calc.awaitsApproval(t) { return false }
        if let k = tagKey, !Tags.has(t, key: k) { return false }
        if let p = personId, t.familyMemberId != p && t.recipientId != p { return false }
        if let ids = categoryIds {
            if let splits = t.categorySplits, !splits.isEmpty {
                if !splits.contains(where: { ids.contains($0.categoryId) }) { return false }
            } else if !ids.contains(t.categoryId ?? "") { return false }
        }
        return true
    }
}

struct TransactionsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var query = ""
    @State private var filter = TxFilter()
    /// Web İşlemler: dönem sekmeleri, varsayılan tüm zamanlar
    @State private var period = DatePeriod(.all)
    @AppStorage("fintrack.showPlanned") private var showPlanned = true
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?
    @State private var showTags = false
    @State private var bulkEditing = false
    /// Süzülmüş liste önbelleği: veri, arama ve süzgeç değişmedikçe aynı dizi döner.
    /// Her çizimde 1.700+ satırı süzüp yeni dizi üretmek ve SwiftUI'nin onu eskisiyle
    /// satır satır karşılaştırması sekme geçişlerini donduruyordu.
    @State private var cache = ListCache()

    final class ListCache {
        var key: Int?
        var list: [Transaction] = []
        var exportKey: Int?
        var export: [Transaction] = []
    }

    private func cacheKey(planned: Bool) -> Int {
        var h = Hasher()
        h.combine(model.dataVersion)
        h.combine(model.activeWorkspaceId)
        h.combine(query)
        h.combine(filter)
        h.combine(period)
        h.combine(planned && showPlanned)
        h.combine(DateUtil.today())
        return h.finalize()
    }

    var body: some View {
        let list = cachedFiltered
        Group {
            TransactionList(transactions: list, editing: $editing, pendingDelete: $pendingDelete,
                            header: AnyView(summaryHeader(list)))
                .overlay {
                    if list.isEmpty {
                        if !query.isEmpty {
                            ContentUnavailableView.search(text: query)
                        } else if filter.isActive || period.kind != .all {
                            ContentUnavailableView {
                                Label("Eşleşen işlem yok", systemImage: "line.3.horizontal.decrease.circle")
                            } actions: {
                                Button("Süzgeci temizle") { filter = TxFilter(); period = DatePeriod(.all) }
                            }
                        } else {
                            ContentUnavailableView("Henüz işlem yok", systemImage: "list.bullet.rectangle",
                                                   description: Text("Sağ üstteki + ile ilk işlemi ekle."))
                        }
                    }
                }
                .searchable(text: $query, prompt: "Açıklama, kategori, hesap, kişi, tutar")
                .refreshable { await model.refresh() }
                .orbitBackdrop()
                .navigationTitle("İşlemler")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { filterMenu }
                }
                .transactionEditor($editing)
                .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
                .navigationDestination(isPresented: $showTags) { TagsView() }
                .sheet(isPresented: $bulkEditing) { BulkEditSheet(transactions: cachedExport) }
                // Kişi ve etiket alana özgü: alan değişince süzgeçte asılı kalmasın
                .onChange(of: model.activeWorkspaceId) { filter.personId = nil; filter.tagKey = nil }
                // Menü aramasından ya da Ana Sayfa "Dikkat"ten gelen süzgeç
                .onChange(of: router.transactionQuery, initial: true) { _, q in
                    if let q { query = q; router.transactionQuery = nil }
                }
                .onChange(of: router.transactionPendingOnly, initial: true) { _, on in
                    if on { filter = TxFilter(); filter.pendingOnly = true; router.transactionPendingOnly = false }
                }
                .onAppear {
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if args.contains("-tags") { showTags = true }
                    if args.contains("-bulk") { bulkEditing = true }
                    // `-edit <açıklama>`: o işlemin düzenleyicisini aç
                    if editing == nil, let i = args.firstIndex(of: "-edit"), i + 1 < args.count {
                        editing = model.transactions.first { $0.description == args[i + 1] }
                    }
                    // `-search <metin>` (simülatör ekran doğrulaması)
                    if query.isEmpty, let i = args.firstIndex(of: "-search"), i + 1 < args.count { query = args[i + 1] }
                    #endif
                }
        }
    }

    private var cachedFiltered: [Transaction] {
        let key = cacheKey(planned: true)
        if cache.key != key {
            cache.list = filtered
            cache.key = key
        }
        return cache.list
    }

    private var cachedExport: [Transaction] {
        let key = cacheKey(planned: false)
        if cache.exportKey != key {
            cache.export = exportList
            cache.exportKey = key
        }
        return cache.export
    }

    private var filtered: [Transaction] {
        let match = TxSearch.matcher(query, categories: model.categories, accounts: model.accounts, people: model.people)
        let range = period.range()
        func inPeriod(_ t: Transaction) -> Bool { range.map { DateUtil.isInRange(t.date, $0.from, $0.to) } ?? true }
        let base = model.transactions.filter { inPeriod($0) && filter.matches($0) && match($0) }
        let extra = planned.filter { inPeriod($0) && filter.matches($0) && match($0) }
        guard !extra.isEmpty else { return base }
        return Self.mergeByDate(extra, base)
    }

    private var planned: [Transaction] { showPlanned ? model.plannedRecurringRows() : [] }

    /// İki tarih ↓ sıralı listeyi birleştir (tam sıralama yerine doğrusal)
    static func mergeByDate(_ a: [Transaction], _ b: [Transaction]) -> [Transaction] {
        func before(_ x: Transaction, _ y: Transaction) -> Bool {
            let dx = x.date.prefix(10), dy = y.date.prefix(10)
            return dx != dy ? dx > dy : x.createdAt > y.createdAt
        }
        let a = a.sorted(by: before)   // planlı satırlar az
        var out: [Transaction] = []
        out.reserveCapacity(a.count + b.count)
        var i = 0, j = 0
        while i < a.count && j < b.count {
            if before(b[j], a[i]) { out.append(b[j]); j += 1 } else { out.append(a[i]); i += 1 }
        }
        out.append(contentsOf: a[i...]); out.append(contentsOf: b[j...])
        return out
    }

    /// Menü açılınca hesaplanır; planlı satırlar dışarıda
    private var exportList: [Transaction] {
        let match = TxSearch.matcher(query, categories: model.categories, accounts: model.accounts, people: model.people)
        let range = period.range()
        return model.transactions.filter { t in
            (range.map { r in DateUtil.isInRange(t.date, r.from, r.to) } ?? true) && filter.matches(t) && match(t)
        }
    }

    private var filterMenu: some View {
        Menu {
            Picker("Tür", selection: $filter.type) {
                Text("Tüm türler").tag(TransactionType?.none)
                ForEach(TransactionType.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
            }
            Menu {
                Button("Tüm kategoriler") { filter.categoryIds = nil; filter.categoryName = nil }
                ForEach(model.categories.filter { $0.parentId == nil && !$0.isArchived }) { c in
                    Button(c.name) {
                        let kids = model.categories.filter { $0.parentId == c.id }.map(\.id)
                        filter.categoryIds = Set([c.id] + kids)
                        filter.categoryName = c.name
                    }
                }
            } label: {
                Label(filter.categoryName ?? "Kategori", systemImage: "square.grid.2x2")
            }
            Menu {
                Picker("Hesap", selection: $filter.accountId) {
                    Text("Tüm hesaplar").tag(String?.none)
                    ForEach(model.activeAccounts) { Text($0.name).tag(Optional($0.id)) }
                }
            } label: {
                Label(model.account(filter.accountId)?.name ?? "Hesap", systemImage: "building.columns")
            }
            let tags = model.knownTags
            if !tags.isEmpty {
                Menu {
                    Picker("Etiket", selection: $filter.tagKey) {
                        Text("Tüm etiketler").tag(String?.none)
                        ForEach(tags.prefix(40)) { Text("#\($0.tag)").tag(Optional($0.key)) }
                    }
                } label: {
                    Label(filter.tagKey.flatMap { k in tags.first { $0.key == k }.map { "#\($0.tag)" } } ?? "Etiket",
                          systemImage: "number")
                }
            }
            let people = model.people.filter { !$0.isArchived }
            if !people.isEmpty {
                Menu {
                    Picker("Kişi", selection: $filter.personId) {
                        Text("Tüm kişiler").tag(String?.none)
                        ForEach(people) { p in
                            Text(p.role == .familyMember ? "\(p.name) · aile" : p.name).tag(Optional(p.id))
                        }
                    }
                } label: {
                    Label(model.person(filter.personId)?.name ?? "Kişi", systemImage: "person")
                }
            }
            Toggle("Yalnız onay bekleyenler", isOn: $filter.pendingOnly)
            Toggle("Tekrarlayanların gelecek dönemleri", isOn: $showPlanned)
            if filter.isActive {
                Divider()
                Button("Süzgeci temizle", role: .destructive) { filter = TxFilter() }
            }
            Divider()
            Button { bulkEditing = true } label: { Label("Görünenleri toplu düzenle", systemImage: "checklist") }
            Button { showTags = true } label: { Label("Etiketler", systemImage: "tag") }
            ShareLink(item: CSVFile(transactions: cachedExport, categories: model.categories,
                                    accounts: model.accounts, name: csvName),
                      preview: SharePreview("FinTrack işlemleri")) {
                Label("CSV olarak paylaş", systemImage: "square.and.arrow.up")
            }
        } label: {
            Image(systemName: filter.isActive ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
        .accessibilityLabel(filter.isActive ? "Süzgeç açık" : "Süz")
    }

    private var csvName: String {
        "fintrack-islemler-\(DateUtil.today())"
    }

    /// Liste başı (web İşlemler özeti): dönem sekmeleri + Gelir / Gider / Transfer.
    private func summaryHeader(_ list: [Transaction]) -> some View {
        VStack(spacing: 14) {
            PeriodBar(period: $period)
            FlowSummary(transactions: list)
        }
        .padding(.vertical, 4)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
        .listRowBackground(Color.clear)
    }
}

/// Günlere bölünmüş işlem listesi; satırı kaydırarak düzenle / sil.
struct TransactionList: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    let transactions: [Transaction]
    var perspectiveAccountId: String?
    @Binding var editing: Transaction?
    @Binding var pendingDelete: Transaction?
    /// Listenin üstünde ayrı bölüm (ör. arama/süzgeç toplamı)
    var header: AnyView? = nil
    /// Sayfalama: çok büyük listede SwiftUI tüm satır kimliklerini hesaplıyor
    /// (20 bin satırda saniyeler). Önce son `pageSize`, istenirse fazlası.
    @State private var limit = TransactionList.firstPage
    @State private var refunding: Transaction?
    /// İlk açılışta kurulan satır sayısı (400'de ilk açılış ~0,5 sn bekletiyordu);
    /// sona yaklaşınca sıradaki parça kendiliğinden eklenir
    static let pageSize = 150
    /// İlk çizimde yalnız ekranı dolduracak kadar satır: sekmeye ilk geçiş hafif olsun;
    /// sona yaklaşınca sıradaki parça kendiliğinden eklenir
    static let firstPage = 40

    /// Gelecek/onay bekleyen satırlar en üstte ayrı bölümde. Kimlik gün anahtarı
    /// ("yyyy-MM-dd"): sırasız girdide aynı gün iki kez gelse de bölümler birleşir.
    private var sections: [(id: String, title: String, items: [Transaction])] {
        let today = DateUtil.today()
        let transactions = Array(self.transactions.prefix(limit))
        let upcoming = transactions.filter { !Calc.isPosted($0, asOf: today) }
        var out: [(String, String, [Transaction])] = []
        if !upcoming.isEmpty { out.append(("upcoming", "Planlı ve onay bekleyen", upcoming.reversed())) }
        var order: [String] = []
        var byDay: [String: [Transaction]] = [:]
        for t in transactions where Calc.isPosted(t, asOf: today) {
            let d = String(t.date.prefix(10))
            if byDay[d] == nil { order.append(d) }
            byDay[d, default: []].append(t)
        }
        for d in order.sorted(by: >) { out.append((d, DateUtil.sectionTitle(d, today: today), byDay[d] ?? [])) }
        return out
    }

    var body: some View {
        List {
            if let header { Section { header } }
            ForEach(sections, id: \.id) { section in
                Section {
                    ForEach(section.items) { t in
                        Button { editing = t } label: {
                            TransactionRow(t: t, perspectiveAccountId: perspectiveAccountId)
                        }
                        .buttonStyle(.plain)
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if t.canDeleteOnIOS {
                                Button(role: .destructive) { pendingDelete = t } label: {
                                    Label("Sil", systemImage: "trash")
                                }
                            }
                            Button { editing = t } label: {
                                Label(t.isLinked ? "Görüntüle" : "Düzenle", systemImage: t.isLinked ? "eye" : "pencil")
                            }
                            .tint(Theme.planned)
                        }
                        .swipeActions(edge: .leading) {
                            if Calc.awaitsApproval(t) {
                                Button { approve(t) } label: { Label("Onayla", systemImage: "checkmark") }
                                    .tint(Theme.income)
                            }
                            if !t.isLinked {
                                Button { router.duplicate(t) } label: {
                                    Label("Kopyala", systemImage: "plus.square.on.square")
                                }
                                .tint(Theme.income)
                            }
                        }
                        .contextMenu {
                            if Calc.awaitsApproval(t) {
                                Button { approve(t) } label: { Label("Onayla", systemImage: "checkmark") }
                            }
                            Button { editing = t } label: {
                                Label(t.isLinked ? "Görüntüle" : "Düzenle", systemImage: t.isLinked ? "eye" : "pencil")
                            }
                            if !t.isLinked {
                                Button { router.duplicate(t) } label: {
                                    Label("Kopyasını ekle", systemImage: "plus.square.on.square")
                                }
                            }
                            if Refund.canRefund(t) {
                                Button { refunding = t } label: { Label("İade işle", systemImage: "arrow.uturn.backward.circle") }
                            }
                            if t.canDeleteOnIOS {
                                Button(role: .destructive) { pendingDelete = t } label: {
                                    Label("Sil", systemImage: "trash")
                                }
                            }
                        }
                    }
                } header: {
                    // Tarih başlıkları: 12 pt, orta kalınlık, soluk, büyük harfsiz
                    Text(section.title)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                        .textCase(nil)
                }
            }
            loadMore
        }
        .homeList()
        .textCase(nil)
        .sheet(item: $refunding) { RefundSheet(original: $0) }
    }

    @ViewBuilder private var loadMore: some View {
        let rest = transactions.count - limit
        if rest > 0 {
            Section {
                Button {
                    limit += TransactionList.pageSize * 2
                } label: {
                    Label("Daha eski işlemleri göster (\(rest) kaldı)", systemImage: "chevron.down.circle")
                        .frame(maxWidth: .infinity)
                }
                // Liste sonuna gelince kendiliğinden devam et
                .onAppear { limit += TransactionList.pageSize }
            }
        }
    }

    private func approve(_ t: Transaction) {
        Task {
            do {
                try await model.approve(t)
                Haptics.success()
            } catch {
                Haptics.warning()
            }
        }
    }
}

extension View {
    /// Silme onayı + hata uyarısı (işlem tombstone'lanır; web'de geri alınabilir değil).
    func deleteConfirmation(_ item: Binding<Transaction?>, errorMessage: Binding<String?>) -> some View {
        modifier(DeleteConfirmation(item: item, errorMessage: errorMessage))
    }
}

private struct DeleteConfirmation: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var item: Transaction?
    @Binding var errorMessage: String?

    func body(content: Content) -> some View {
        content
            .confirmationDialog("İşlem silinsin mi?", isPresented: Binding(
                get: { item != nil }, set: { if !$0 { item = nil } }
            ), titleVisibility: .visible, presenting: item) { t in
                Button("Sil", role: .destructive) {
                    Task {
                        do {
                            try await model.delete(t)
                            Haptics.success()
                        } catch {
                            errorMessage = error.localizedDescription
                        }
                    }
                }
            } message: { t in
                Text("\(t.description.isEmpty ? t.type.label : t.description) · \(Fmt.currency(t.amount, t.currency))"
                     + (t.isPlainDebtPayment ? "\nBorcun ödenen tutarından da düşülür." : "")
                     + (t.isPlainInstallment ? "\nTüm taksitler (\(t.installTotal ?? 0)) silinir." : ""))
            }
            .alert("Silinemedi", isPresented: Binding(
                get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } }
            )) {
                Button("Tamam", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
    }
}

/// Paylaşılacak CSV dosyası (UTF-8 BOM: Excel Türkçe karakterleri doğru açar).
/// Metin yalnız paylaşım anında üretilir (menü her çizildiğinde değil).
/// Geçici dosyalar açılışta ve çıkışta silinir (finans verisi diskte kalmasın).
struct CSVFile: Transferable {
    static func cleanUp() {
        let tmp = FileManager.default.temporaryDirectory
        let files = (try? FileManager.default.contentsOfDirectory(at: tmp, includingPropertiesForKeys: nil)) ?? []
        for f in files where f.lastPathComponent.hasPrefix("fintrack-") && f.pathExtension == "csv" {
            try? FileManager.default.removeItem(at: f)
        }
    }

    let transactions: [Transaction]
    let categories: [FinTrackCore.Category]
    let accounts: [Account]
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { file in
            let text = CSVExport.transactions(file.transactions, categories: file.categories, accounts: file.accounts)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(file.name).csv")
            try (Data([0xEF, 0xBB, 0xBF]) + Data(text.utf8)).write(to: url, options: [.atomic, .completeFileProtection])
            return SentTransferredFile(url)
        }
    }
}

extension AppModel {
    /// Tekrarlayanların önümüzdeki `days` gündeki dönemleri (yazılmaz; web "Gelecek
    /// işlemler"). Bugünkiler Özet'teki onay kartında. `accountId` verilirse o
    /// hesabı etkileyenler (kaynak ya da hedef).
    func plannedRecurringRows(accountId: String? = nil, days: Int = 60) -> [Transaction] {
        let templates = accountId.map { id in settledRecurring.filter { $0.accountId == id || $0.toAccountId == id } } ?? settledRecurring
        guard !templates.isEmpty,
              let t = DateUtil.parseDay(DateUtil.today()),
              let tomorrow = DateUtil.calendar.date(byAdding: .day, value: 1, to: t),
              let h = DateUtil.calendar.date(byAdding: .day, value: days, to: t) else { return [] }
        // Yalnız şablonların deterministik kimlikleri aranır (20 bin kimlik kümesi kurmadan)
        let candidates = Set(templates.flatMap { r in
            Recurrence.occurrences(r, asOf: DateUtil.day(h)).map { Recurrence.transactionId(templateId: r.id, date: $0) }
        })
        let existing = Set(transactions.lazy.map(\.id).filter { candidates.contains($0) })
        return Recurrence.plannedTransactions(templates, today: DateUtil.day(tomorrow), horizon: DateUtil.day(h),
                                              existingIds: existing, fx: fx)
    }
}

extension View {
    /// İşlem düzenleme sayfası; planlı (tekrarlayandan türetilmiş) satırda şablon detayı.
    func transactionEditor(_ item: Binding<Transaction?>) -> some View {
        modifier(TransactionEditorSheet(item: item))
    }
}

private struct TransactionEditorSheet: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var item: Transaction?

    func body(content: Content) -> some View {
        content.sheet(item: $item) { t in
            if let rid = t.plannedRecurringId, let r = model.recurring.first(where: { $0.id == rid }) {
                NavigationStack { RecurringDetailView(template: r) }
            } else {
                TransactionFormView(editing: t)
            }
        }
    }
}
