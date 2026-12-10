import SwiftUI
import FinTrackCore
import FinTrackData

/// Borç satırı: kalan tutar ve ilerleme.
struct DebtRow: View {
    let debt: Debt

    private var overdue: Bool {
        guard !debt.isSettled, let due = debt.dueDate else { return false }
        return String(due.prefix(10)) < DateUtil.today()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                IconBadge(symbol: debt.owe ? "arrow.up.right" : "arrow.down.left",
                          color: debt.owe ? Theme.expense : Theme.income, size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(debt.name).lineLimit(1)
                    Text(subtitle).font(.caption).foregroundStyle(overdue ? Theme.expense : .secondary).lineLimit(1)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    // web: kapanan borçta ödenen tutar + "tamamı ödendi"
                    RollingText(value: debt.isSettled ? debt.paidAmount : debt.remaining, format: { Fmt.currency($0) })
                        .font(.body.monospacedDigit().weight(.semibold))
                    Text(debt.isSettled ? "tamamı ödendi" : "kalan").font(.caption).foregroundStyle(.secondary)
                }
            }
            ProgressView(value: debt.progress, total: 100)
                .tint(debt.owe ? Theme.accent : Theme.income)
        }
        .padding(.vertical, 2)
    }

    private var subtitle: String {
        var parts: [String] = []
        if let c = debt.counterparty, !c.isEmpty { parts.append(c) }
        if let m = debt.monthlyPayment, m > 0 { parts.append("aylık \(Fmt.currency(m))") }
        if let due = debt.dueDate {
            parts.append(overdue ? "gecikti · \(DateUtil.display(due, "d MMM"))" : "vade \(DateUtil.display(due, "d MMM"))")
        }
        return parts.isEmpty ? debt.typeLabel : parts.joined(separator: " · ")
    }
}

struct DebtDetailView: View {
    @Environment(AppModel.self) private var model
    let debt: Debt
    @State private var paying = false
    @State private var editing: Transaction?
    @State private var pendingDelete: Transaction?
    @State private var errorMessage: String?
    @State private var showPlan = false
    @State private var editingDebt = false
    @Environment(\.dismiss) private var dismiss

    /// Güncel hali (ödeme sonrası)
    private var d: Debt { model.debts.first { $0.id == debt.id } ?? debt }

    /// Bu borca bağlı ödemeler (debtId), yeni → eski
    private var payments: [Transaction] {
        model.transactions.filter { $0.debtId == debt.id }
    }

    var body: some View {
        let d = self.d
        let plan = d.paymentPlan()
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text(d.owe ? "Kalan borç" : "Kalan alacak").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    RollingText(value: d.remaining, format: { Fmt.currency($0) }, alignment: .leading).font(.largeTitle.weight(.bold).monospacedDigit())
                        .minimumScaleFactor(0.6).lineLimit(1)
                        .contentTransition(.numericText())
                    ProgressView(value: d.progress, total: 100).tint(d.owe ? Theme.accent : Theme.income)
                    Text("\(Fmt.currency(d.paidAmount)) / \(Fmt.currency(d.totalAmount)) ödendi · %\(d.progress.rounded().safeInt)")
                        .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                }
                .padding(.vertical, 4)
            }
            if !d.isSettled {
                Section {
                    Button { paying = true } label: {
                        Label(d.owe ? "Ödeme yap" : "Tahsilat al",
                              systemImage: d.owe ? "arrow.up.right.circle.fill" : "arrow.down.left.circle.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Theme.accent)
                    .foregroundStyle(Theme.onAccent)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
            }
            Section {
                LabeledContent("Tür", value: d.typeLabel)
                if let c = d.counterparty, !c.isEmpty { LabeledContent("Karşı taraf", value: c) }
                if let m = d.monthlyPayment, m > 0 { LabeledContent("Aylık ödeme", value: Fmt.currency(m)) }
                if !plan.isEmpty {
                    LabeledContent("Taksit", value: "\(plan.filter { $0.status == .paid }.count) / \(plan.count) ödendi")
                }
                if let r = d.interestRate, r > 0 {
                    LabeledContent("Yıllık faiz", value: "%\(String(format: "%.2f", r).replacingOccurrences(of: ".", with: ","))")
                }
                if !d.startDate.isEmpty { LabeledContent("Başlangıç", value: DateUtil.display(d.startDate)) }
                if let due = d.dueDate { LabeledContent("Vade", value: DateUtil.display(due)) }
                if let a = model.account(d.accountId) { LabeledContent("Ödeme hesabı", value: a.name) }
                if d.isSettled { LabeledContent("Durum", value: "Kapandı") }
            }
            if !plan.isEmpty {
                Section {
                    DisclosureGroup("Taksit planı", isExpanded: $showPlan) {
                        ForEach(plan, id: \.index) { row in
                            HStack {
                                Text("\(row.index).").monospacedDigit().foregroundStyle(.secondary).frame(width: 28, alignment: .leading)
                                Text(DateUtil.display(row.date))
                                Spacer()
                                RollingText(value: row.amount, format: { Fmt.currency($0) }).monospacedDigit()
                                planBadge(row.status)
                            }
                            .font(.subheadline)
                        }
                    }
                }
            }
            if let n = d.notes, !n.isEmpty {
                Section("Not") { Text(n) }
            }
            if !payments.isEmpty {
                Section {
                    ForEach(payments) { t in
                        Button { editing = t } label: { TransactionRow(t: t) }
                            .buttonStyle(.plain)
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                if t.canDeleteOnIOS {
                                    Button(role: .destructive) { pendingDelete = t } label: { Label("Sil", systemImage: "trash") }
                                }
                            }
                    }
                } header: {
                    Text(d.owe ? "Ödemeler" : "Tahsilatlar")
                } footer: {
                    Text(d.owe ? "Silinen ödeme borcun ödenen tutarından da düşülür."
                               : "Silinen tahsilat alacağa geri eklenir.")
                }
            }
        }
        .homeList()
        .navigationTitle(d.name)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $paying) { DebtPaySheet(debt: d) }
        .sheet(isPresented: $editingDebt) { DebtFormView(editing: d, onDeleted: { dismiss() }) }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Düzenle") { editingDebt = true } }
        }
        .sheet(item: $editing) { TransactionFormView(editing: $0) }
        .deleteConfirmation($pendingDelete, errorMessage: $errorMessage)
    }

    private func planBadge(_ s: Debt.PlanStatus) -> some View {
        let (text, color): (String, Color) = switch s {
        case .paid: ("Ödendi", Theme.income)
        case .partial: ("Kısmi", Theme.warning)
        case .overdue: ("Gecikti", Theme.expense)
        case .pending: ("Bekliyor", .secondary)
        }
        return Text(text).font(.caption.bold())
            .padding(.horizontal, 6).padding(.vertical, 2)
            .foregroundStyle(color)
            .background(color.opacity(0.14), in: Capsule())
    }
}

/// Borç ödemesi (web "Ödeme Yap") ya da alacak tahsilatı ("Tahsilat Al"):
/// tutar sıradaki taksit (alacakta kalan), hesap borcun hesabı.
struct DebtPaySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let debt: Debt

    @State private var amountText = ""
    @State private var accountId: String?
    @State private var date = Date()
    @State private var paymentId = UUID().uuidString.lowercased()
    @State private var busy = false
    @State private var errorMessage: String?
    /// Son otomatik doldurulan tutar metni (kullanıcı değiştirmediyse hesap değişince yeniden doldurulur)
    @State private var prefilled: String?
    @FocusState private var focused: Bool

    private var account: Account? { model.account(accountId) }

    /// Önerilen tutar HESABIN para biriminde: borç TL bazlı, döviz hesapta kurla çevrilir
    /// (TL taksiti döviz hesabına aynen yazmak ödemeyi kur katı büyütürdü)
    private func suggestedAmount() -> String {
        let next = debt.nextInstallmentAmount()
        guard next > 0 else { return "" }
        guard let a = account, a.currency != .TRY else { return Fmt.amountInput(next) }
        guard model.fx.rate(a.currency) != nil else { return "" }
        return Fmt.amountInput(Money.round(model.fx.fromBaseTry(next, a.currency)))
    }

    /// Tahsilat kalan alacağı aşamaz (alacak TL bazlı; döviz hesapta çevrilir — web)
    private var overflow: Bool {
        guard !debt.owe, let a = account else { return false }
        let amount = Fmt.parseAmount(amountText)
        return amount > 0 && model.fx.toBaseTry(amount, a.currency) > debt.remaining + 0.005
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(account?.currency.symbol ?? "₺").font(.system(size: 26, weight: .semibold)).foregroundStyle(.secondary)
                        TextField("0", text: $amountText)
                            .keyboardType(.decimalPad)
                            .font(.system(size: 36, weight: .bold).monospacedDigit())
                            .focused($focused)
                            .onChange(of: amountText) { _, v in
                                let fixed = Fmt.normalizeTypedAmount(v)
                                if fixed != v { amountText = fixed }
                            }
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        if overflow {
                            Text("Tutar kalan alacaktan fazla (kalan \(Fmt.currency(debt.remaining))).")
                                .foregroundStyle(Theme.expense)
                        }
                        if let a = account, a.currency != .TRY {
                            Text("Tutar \(a.currency.rawValue) cinsinden; \(debt.owe ? "borca" : "alacağa") güncel kurla TL olarak yazılır.")
                        } else {
                            Text("Kalan \(Fmt.currency(debt.remaining)).")
                        }
                        if !debt.owe { Text("Para hesaba girer; gelir olarak sayılmaz.") }
                    }
                }
                Section {
                    Picker("Hesap", selection: $accountId) {
                        Text("Seçin").tag(String?.none)
                        ForEach(model.activeAccounts) { Text("\($0.name) · \($0.currency.rawValue)").tag(Optional($0.id)) }
                    }
                    DatePicker("Tarih", selection: $date, displayedComponents: .date)
                        .environment(\.locale, Locale(identifier: "tr_TR"))
                } footer: {
                    Text(debt.owe
                         ? "Hesaptan \"\(debt.name) ödemesi\" olarak düşülür\(DateUtil.day(date) > DateUtil.today() ? "; gelecek tarihli ödeme onay bekler" : "")."
                         : "Hesaba \"\(debt.name) tahsilatı\" olarak eklenir\(DateUtil.day(date) > DateUtil.today() ? "; gelecek tarihli tahsilat onay bekler" : "").")
                }
            }
            .disabled(busy)
            .navigationTitle(debt.owe ? "Ödeme yap" : "Tahsilat al")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button(debt.owe ? "Öde" : "Kaydet", action: pay).bold()
                            .disabled(Fmt.parseAmount(amountText) <= 0 || accountId == nil || overflow)
                    }
                }
            }
            .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            let accounts = model.activeAccounts
            accountId = accounts.first { $0.id == debt.accountId }?.id ?? accounts.first?.id
            amountText = suggestedAmount()
            prefilled = amountText
            focused = true
        }
        .onChange(of: accountId) { _, _ in
            guard amountText == prefilled else { return }
            amountText = suggestedAmount()
            prefilled = amountText
        }
    }

    private func pay() {
        busy = true
        Task {
            do {
                try await model.payDebt(debt, accountId: accountId, amount: Fmt.parseAmount(amountText), date: date, id: paymentId)
                Haptics.success()
                dismiss()
            } catch {
                errorMessage = error.localizedDescription
            }
            busy = false
        }
    }
}

/// Borçlar sayfası (web /debts): açık borçlar, alacaklar, kapananlar.
struct DebtsPage: View {
    @Environment(AppModel.self) private var model
    @State private var adding = false
    @State private var showSettled = false

    private var openOwe: [Debt] { model.debts.filter { $0.owe && !$0.isSettled }.sorted { $0.remaining > $1.remaining } }
    private var openOwed: [Debt] { model.debts.filter { !$0.owe && !$0.isSettled }.sorted { $0.remaining > $1.remaining } }
    /// web: en yeni başlangıç tarihi önce, eşitse en yeni kayıt önce
    private var settled: [Debt] {
        model.debts.filter(\.isSettled).sorted { ($0.startDate, $0.createdAt) > ($1.startDate, $1.createdAt) }
    }

    var body: some View {
        List {
            if !openOwe.isEmpty || !openOwed.isEmpty {
                Section {
                    HStack(spacing: 8) {
                        StatBox(label: "Borcum", value: Fmt.currency(Calc.debtBurden(model.debts)), color: Theme.expense, raw: Calc.debtBurden(model.debts))
                        StatBox(label: "Alacağım", value: Fmt.currency(Money.sum(openOwed) { $0.remaining }), color: Theme.income,
                                raw: Money.sum(openOwed) { $0.remaining })
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if !openOwe.isEmpty {
                Section("Borçlarım") {
                    ForEach(openOwe) { d in NavigationLink(value: d) { DebtRow(debt: d) } }
                }
            }
            if !openOwed.isEmpty {
                Section("Alacaklarım") {
                    ForEach(openOwed) { d in NavigationLink(value: d) { DebtRow(debt: d) } }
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
            if model.debts.isEmpty {
                ContentUnavailableView {
                    Label("Borç yok", systemImage: "arrow.left.arrow.right")
                } description: {
                    Text("Kredi, kişisel borç ya da alacaklarını buradan takip et.")
                } actions: {
                    Button("Borç / alacak ekle") { adding = true }.buttonStyle(.borderedProminent).foregroundStyle(Theme.onAccent)
                }
            }
        }
        .refreshable { await model.refresh() }
        .orbitBackdrop()
        .navigationTitle("Borçlar")
        .sheet(isPresented: $adding) { DebtFormView(editing: nil) }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel("Borç / alacak ekle")
            }
        }
    }
}
