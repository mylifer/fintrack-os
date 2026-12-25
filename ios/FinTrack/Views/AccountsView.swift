import SwiftUI
import FinTrackCore
import FinTrackData

/// Hesaplar ve borçlar (Menü → Hesaplar). Gezinme kabı Menü'nün yığını.
struct AccountsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var showArchived = false
    @State private var showSettled = false
    @State private var addingAccount = false
    @State private var addingDebt = false
    @State private var cardCalendar = false
    @State private var debugOpened = false

    private var openOwe: [Debt] { model.debts.filter { $0.owe && !$0.isSettled }.sorted { $0.remaining > $1.remaining } }
    private var openOwed: [Debt] { model.debts.filter { !$0.owe && !$0.isSettled }.sorted { $0.remaining > $1.remaining } }
    private var settled: [Debt] { model.debts.filter(\.isSettled) }

    private var groups: [(type: AccountType, items: [Account])] {
        let list = model.accounts.filter { showArchived || !$0.isArchived }
        return AccountType.allCases.compactMap { type in
            let items = list.filter { $0.type == type }
            return items.isEmpty ? nil : (type, items)
        }
    }

    var body: some View {
        List {
            Section {
                NetWorthBreakdown()
            }

            Section {
                NavigationLink(value: ForecastRoute()) {
                    HStack(spacing: 12) {
                        IconBadge(symbol: "chart.line.uptrend.xyaxis", color: Theme.tint, size: 36)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Nakit akışı tahmini")
                            Text("Önümüzdeki aylarda bakiye").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }

            ForEach(groups, id: \.type) { g in
                Section(g.type.label) {
                    ForEach(g.items) { a in
                        NavigationLink(value: a) { AccountRow(account: a) }
                    }
                }
            }
            if !openOwe.isEmpty {
                Section {
                    ForEach(openOwe) { d in NavigationLink(value: d) { DebtRow(debt: d) } }
                } header: {
                    sectionHeader("Borçlarım", Fmt.currency(Calc.debtBurden(model.debts)))
                }
            }
            if !openOwed.isEmpty {
                Section {
                    ForEach(openOwed) { d in NavigationLink(value: d) { DebtRow(debt: d) } }
                } header: {
                    sectionHeader("Alacaklarım", Fmt.currency(Money.sum(openOwed) { $0.remaining }))
                }
            }
            if !settled.isEmpty {
                Section {
                    DisclosureGroup("Kapanan borçlar (\(settled.count))", isExpanded: $showSettled) {
                        ForEach(settled) { d in NavigationLink(value: d) { DebtRow(debt: d) } }
                    }
                }
            }
        }
        .homeList()
        .overlay {
            if model.accounts.isEmpty {
                ContentUnavailableView {
                    Label("Hesap yok", systemImage: "building.columns")
                } description: {
                    Text("Nakit, banka ya da kredi kartı hesabı ekle.")
                } actions: {
                    Button("Hesap ekle") { addingAccount = true }.buttonStyle(.borderedProminent).foregroundStyle(Theme.onAccent)
                }
            }
        }
        .refreshable { await model.refresh() }
        .orbitBackdrop()
        .navigationTitle("Hesaplar")
        .onAppear(perform: openDebugAccount)
        .sheet(isPresented: $addingAccount) { AccountFormView(editing: nil) }
        .navigationDestination(isPresented: $cardCalendar) { CardCalendarView() }
        .sheet(isPresented: $addingDebt) { DebtFormView(editing: nil) }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { addingAccount = true } label: { Label("Hesap ekle", systemImage: "building.columns") }
                    Button { addingDebt = true } label: { Label("Borç / alacak ekle", systemImage: "arrow.left.arrow.right") }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("Ekle")
            }
            if model.accounts.contains(where: \.isArchived) {
                ToolbarItem(placement: .topBarTrailing) {
                    Toggle(isOn: $showArchived) { Image(systemName: "archivebox") }
                        .toggleStyle(.button)
                        .accessibilityLabel("Arşivlenmiş hesapları göster")
                }
            }
        }
    }
}

extension AccountsView {
    /// DEBUG (`-page accounts` ile): `-account <id>` hesap detayını açar (simülatör ekran doğrulaması)
    fileprivate func openDebugAccount() {
        #if DEBUG
        guard !debugOpened else { return }
        debugOpened = true
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-newaccount") { addingAccount = true }
        if args.contains("-newdebt") { addingDebt = true }
        if args.contains("-cardcalendar") { cardCalendar = true; return }
        // Menü yığını: [Hesaplar] — bir kez, daha derine inilmemişken
        guard router.depth == 1 else { return }
        if args.contains("-forecast") { router.push(ForecastRoute()); return }
        if let i = args.firstIndex(of: "-debt"), i + 1 < args.count,
           let d = model.debts.first(where: { $0.id == args[i + 1] }) {
            router.push(d)
            return
        }
        guard let i = args.firstIndex(of: "-account"), i + 1 < args.count,
              let a = model.account(args[i + 1]) else { return }
        router.push(a)
        if args.contains("-statements") { router.push(CardStatementsRoute(accountId: a.id)) }
        // `-processdeposit`: vade sonu faizini işle (yenile) — yazma yolunu doğrula
        if args.contains("-processdeposit") { Task { try? await model.processDeposit(a, renew: true) } }
        #endif
    }
}

private func sectionHeader(_ title: String, _ value: String) -> some View {
    HStack {
        Text(title)
        Spacer()
        Text(value).monospacedDigit()
    }
}

/// Net değer — web panosuyla aynı: hesaplar + yatırımlar − kalan borç.
/// "Hesaplar" satırı kredi kartının vadesi gelmemiş taksitlerini de içerir
/// (kullanıcı talebi, 15 Ara 2026; web #269); Toplam Varlık ham bakiyededir.
struct NetWorthBreakdown: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Net değer").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            RollingText(value: model.netWorth, format: { Fmt.currency($0) }, alignment: .leading)
                .font(.largeTitle.weight(.bold).monospacedDigit())
                .minimumScaleFactor(0.6).lineLimit(1)
            VStack(spacing: 4) {
                line("Hesaplar", Fmt.currency(model.accountsTotal))
                if !model.holdings.isEmpty { line("Yatırımlar", Fmt.currency(model.investValue)) }
                if model.debtBurden > 0 { line("Kalan borç", "−" + Fmt.currency(model.debtBurden)) }
            }
            .font(.footnote.monospacedDigit())
            .foregroundStyle(.secondary)
            Text("Toplam varlık \(Fmt.currency(model.totalAssets))")
                .font(.footnote).foregroundStyle(.secondary)
            // Fiyatı/kuru hiç bilinmeyen kalem toplama katılmadı (web hesaplar sayfası)
            if let note = model.valuationGapNote {
                Text("\(note); bunlar toplama katılmadı.")
                    .font(.footnote).foregroundStyle(Theme.warning)
            }
        }
        .padding(.vertical, 4)
    }

    private func line(_ label: String, _ value: String) -> some View {
        HStack { Text(label); Spacer(); Text(value) }
    }
}

struct AccountRow: View {
    @Environment(AppModel.self) private var model
    let account: Account

    /// Ödenmemiş ekstrenin son ödemesi 7 gün içindeyse (ya da geçtiyse) kısa not.
    private var dueNote: String? {
        guard let st = model.cardStatements(account, count: 1).statements.first, let due = st.dueDate,
              st.status == .open || st.status == .partial || st.status == .overdue,
              let a = DateUtil.parseDay(DateUtil.today()), let b = DateUtil.parseDay(due),
              let days = DateUtil.calendar.dateComponents([.day], from: a, to: b).day, days <= 7 else { return nil }
        let left = Fmt.currency(max(0, Money.sub(st.total, st.paid)), account.currency)
        if days < 0 { return "Son ödeme geçti · \(left)" }
        if days == 0 { return "Son ödeme bugün · \(left)" }
        return "Son ödeme \(DateUtil.display(due, "d MMM")) · \(left)"
    }

    /// Son mutabakat: kalkan + "3 Ara · 16 gün"; hiç yoksa not yazılmaz
    private var reconcileNote: (text: String, stale: Bool)? {
        guard let stamp = AccountReconcile.lastStamp(account.reconciliations) else { return nil }
        guard let a = DateUtil.parseDay(String(stamp.through.prefix(10))), let b = DateUtil.parseDay(DateUtil.today()),
              let d = DateUtil.calendar.dateComponents([.day], from: a, to: b).day else { return nil }
        let days = max(0, d)
        let ago = days == 0 ? "bugün" : "\(days) gün"
        return ("\(DateUtil.display(stamp.through, "d MMM")) · \(ago)", days > AccountReconcile.staleDays)
    }

    var body: some View {
        let balance = model.balances[account.id] ?? account.initialBalance
        // Kredi kartında TOPLAM borç yazar: bakiye + vadesi gelmemiş taksitler
        // (kullanıcı talebi, 15 Ara 2026; web #269). Vadesi gelen kısım altta.
        let pending = model.pendingInstallments(account)
        let shown = Money.sub(balance, pending)
        HStack(spacing: 12) {
            AccountAvatar(account: account)
            VStack(alignment: .leading, spacing: 2) {
                Text(account.name).lineLimit(1)
                if account.type == .credit_card, let due = dueNote {
                    Text(due).font(.caption.weight(.semibold)).foregroundStyle(Theme.warning)
                } else if account.type == .credit_card, account.creditLimit != nil {
                    let avail = Calc.availableCredit(account, balance: balance, model.transactions)
                    Text("Kullanılabilir \(Fmt.currency(avail, account.currency))")
                        .font(.caption).foregroundStyle(.secondary)
                } else if account.isArchived {
                    Text("Arşivde").font(.caption).foregroundStyle(.secondary)
                } else if let t = Deposit.terms(account) {
                    Text(DateUtil.today() >= t.end ? "Vade doldu · faizi işle"
                                                   : "Vade \(DateUtil.display(t.end, "d MMM")) · %\(Deposit.rateText(t.rate))")
                        .font(.caption.weight(DateUtil.today() >= t.end ? .semibold : .regular))
                        .foregroundStyle(DateUtil.today() >= t.end ? Theme.warning : .secondary)
                } else if let r = reconcileNote {
                    // Mutabakat (web ReconcileLine): son doğrulama günü ve üstünden geçen gün
                    Label(r.text, systemImage: r.stale ? "exclamationmark.triangle" : "checkmark.shield")
                        .font(.caption.weight(r.stale ? .semibold : .regular))
                        .foregroundStyle(r.stale ? Theme.warning : .secondary)
                        .labelStyle(.titleAndIcon)
                        .lineLimit(1)
                        .accessibilityLabel("Mutabakat \(r.text)")
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 1) {
                RollingText(value: shown, format: { Fmt.currency($0, account.currency) })
                    .font(.body.monospacedDigit().weight(.semibold))
                    .foregroundStyle(shown < 0 ? Theme.expense : .primary)
                    .lineLimit(1).minimumScaleFactor(0.7)
                if pending > 0 {
                    Text("vadesi gelen \(Fmt.currency(abs(balance), account.currency))")
                        .font(.caption).foregroundStyle(.secondary)
                        .lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            .layoutPriority(1)
        }
    }
}

struct AccountDetailView: View {
    @Environment(AppModel.self) private var model
    let account: Account
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?

    @AppStorage("fintrack.showPlanned") private var showPlanned = true
    @State private var reconciling = false
    @State private var editingAccount = false
    /// Web hesap detayı: dönem sekmeleri, varsayılan tüm zamanlar
    @State private var period = DatePeriod(.all)
    @Environment(\.dismiss) private var dismiss

    /// Güncel hali (düzenleme sonrası)
    private var current: Account { model.account(account.id) ?? account }

    /// Hesabın işlemleri + tekrarlayanların önümüzdeki 60 gündeki dönemleri (web ile aynı)
    private var txs: [Transaction] {
        let own = model.transactions.filter { Calc.touchesAccount($0, account.id) }
        let planned = showPlanned ? model.plannedRecurringRows(accountId: account.id) : []
        guard !planned.isEmpty else { return own }
        return (planned + own).sorted {
            let a = $0.date.prefix(10), b = $1.date.prefix(10)
            return a != b ? a > b : $0.createdAt > $1.createdAt
        }
    }

    var body: some View {
        let account = current
        let balance = model.balances[account.id] ?? account.initialBalance
        let range = period.range()
        let txs = range.map { r in self.txs.filter { DateUtil.isInRange($0.date, r.from, r.to) } } ?? self.txs
        TransactionList(transactions: txs, perspectiveAccountId: account.id,
                        editing: $editing, pendingDelete: $pendingDelete,
                        header: AnyView(header(account, balance: balance)))
            .overlay {
                if txs.isEmpty {
                    ContentUnavailableView(period.kind == .all ? "Bu hesapta işlem yok" : "Bu dönemde işlem yok",
                                           systemImage: "tray")
                        .padding(.top, 280)
                }
            }
            .navigationTitle(account.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button { editingAccount = true } label: { Label("Hesabı düzenle", systemImage: "pencil") }
                        Button { reconciling = true } label: { Label("Mutabakat yap", systemImage: "equal.circle") }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel("Hesap işlemleri")
                }
            }
            .sheet(isPresented: $reconciling) { ReconcileSheet(account: account) }
            .sheet(isPresented: $editingAccount) { AccountFormView(editing: account, onDeleted: { dismiss() }) }
            .onAppear {
                #if DEBUG
                if ProcessInfo.processInfo.arguments.contains("-reconcile") { reconciling = true }
                #endif
            }
            .refreshable { await model.refresh() }
            .transactionEditor($editing)
            .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
    }

    /// Seçili dönemde bu hesabın gerçekleşmiş işlemleri (özet kutuları için)
    private var periodTxs: [Transaction] {
        // web AccountDetailClient: taksitli alım satın alma ayına toplu yazılır (collapseInstallments)
        let own = Installments.collapse(model.transactions.filter { Calc.touchesAccount($0, account.id) }, fx: model.fx)
        guard let r = period.range() else { return own }
        return own.filter { DateUtil.isInRange($0.date, r.from, r.to) }
    }

    /// Başlık: Ana Sayfa'daki hesap kartının aynısı (hesabın renginde); altında
    /// hesaba özgü ayrıntılar (bakiye grafiği, mevduat, kart limiti ve ekstre).
    private func header(_ account: Account, balance: Double) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            AccountCardView(account: account)
            VStack(alignment: .leading, spacing: 8) {
                if account.type != .credit_card { BalanceSparkline(account: account) }
                if account.type == .savings {
                    DepositSummary(accountId: account.id)
                }
                if account.type == .credit_card, let limit = account.creditLimit {
                    let avail = Calc.availableCredit(account, balance: balance, model.transactions)
                    ProgressView(value: min(max(limit - avail, 0), limit), total: max(limit, 1))
                        .tint(Theme.accent)
                    Text("Limit \(Fmt.currency(limit, account.currency)) · Kullanılabilir \(Fmt.currency(avail, account.currency))")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if account.type == .credit_card {
                    Divider().padding(.vertical, 4)
                    CardStatementSummary(account: account)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .panel()
            // Mutabakat kutusu (web #248/#251/#256): hesap kartının altında,
            // dönem sekmelerinin üstünde
            ReconcilePanel(account: account) { reconciling = true }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .panel()
            PeriodBar(period: $period).padding(.top, 4)
            FlowSummary(transactions: periodTxs)
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
        .listRowBackground(Color.clear)
    }
}
