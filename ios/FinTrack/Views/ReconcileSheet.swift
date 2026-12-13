import SwiftUI
import FinTrackCore
import FinTrackData

/// Mutabakat (web ReconcileBalanceModal): bankadaki / cüzdandaki gerçek bakiyeyi
/// gir. İki iş birlikte olur:
///   1. "Şu tarih itibarıyla tuttu" damgası — fark sıfır olsa bile yazılır,
///      sonraki fark analizinin başlangıç noktasıdır.
///   2. Fark varsa mutabakat gününe tek düzeltme satırı (gelir/gidere ve
///      bütçelere girmez).
/// Limiti girilmiş kredi kartında soru KALAN LİMİT üzerinden sorulur: banka
/// uygulaması ve SMS'i borcu değil kalan limiti gösteriyor.
struct ReconcileSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let account: Account

    @State private var text = ""
    @State private var negative = false
    @State private var through = DateUtil.today()
    @State private var rowId = UUID().uuidString.lowercased()
    @State private var busy = false
    @State private var errorMessage: String?
    @FocusState private var focused: Bool

    private var isCard: Bool { account.type == .credit_card }
    /// Limiti girilmiş kart: kalan limit üzerinden mutabakat
    private var byLimit: Bool { isCard && (account.creditLimit ?? 0) != 0 }
    private var balance: Double { model.balances[account.id] ?? account.initialBalance }
    private var reference: Double { byLimit ? model.availableCredit(account) : balance }
    private var input: Double {
        let v = abs(Fmt.parseAmount(text))
        return negative && !isCard ? -v : v
    }
    private var delta: Double? {
        text.isEmpty ? nil : AccountReconcile.delta(actual: byLimit ? input
                                                        : Reconcile.actualSigned(input, account: account),
                                                    balance: reference)
    }
    private var previous: ReconcileStamp? { AccountReconcile.lastStamp(account.reconciliations) }

    private var referenceLabel: String {
        byLimit ? "Uygulamadaki kalan limit" : isCard ? "Uygulamadaki borç" : "Uygulamadaki bakiye"
    }
    private var inputLabel: String {
        byLimit ? "Bankadaki kalan limit" : isCard ? "Kartın gerçek borcu" : "Gerçek bakiye"
    }
    private var inputHelp: String {
        byLimit ? "Banka uygulamasında ya da SMS'te yazan kullanılabilir limiti gir."
            : isCard ? "Ekstre/bankadaki güncel borcu artı olarak gir."
            : "Bankada ya da cüzdanda şu an görünen tutar."
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent(referenceLabel,
                                   value: (reference < 0 ? "−" : "") + Fmt.currency(abs(reference), account.currency))
                    if let p = previous {
                        LabeledContent("Son mutabakat") {
                            VStack(alignment: .trailing, spacing: 1) {
                                Text(DateUtil.display(p.through))
                                Text(p.diff == 0 ? "fark yoktu"
                                     : "o gün \(Fmt.signed(p.diff, account.currency)) fark bulundu")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                } footer: {
                    Text("Tarihi gelmiş ve onaylanmış işlemlere göre.")
                }

                Section {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(account.currency.symbol).font(.system(size: 26, weight: .semibold)).foregroundStyle(.secondary)
                        TextField("0", text: $text)
                            .keyboardType(.decimalPad)
                            .font(.system(size: 34, weight: .bold).monospacedDigit())
                            .focused($focused)
                            .onChange(of: text) { _, v in
                                let fixed = Fmt.normalizeTypedAmount(v)
                                if fixed != v { text = fixed }
                            }
                    }
                    if !isCard {
                        Toggle("Eksi bakiye", isOn: $negative)
                    }
                } header: {
                    Text(inputLabel)
                } footer: {
                    Text(inputHelp)
                }

                // Mutabakat tarihi — geçmişe de yazılabilir: ekstre 21 Kasım'a
                // kadarsa mutabakat o gündür.
                Section {
                    DatePicker("Mutabakat tarihi", selection: throughDate,
                               in: ...Date(), displayedComponents: .date)
                } footer: {
                    Text(byLimit
                         ? "Bu tarih itibarıyla kalan limitin bankayla tuttuğu kaydedilir."
                         : "Bu tarih itibarıyla bakiyenin bankayla tuttuğu kaydedilir.")
                }

                if let d = delta {
                    Section {
                        if d == 0 {
                            Label("Fark yok. Düzeltme satırı yazılmaz, yalnız mutabakat tarihi kaydedilir.",
                                  systemImage: "checkmark.circle")
                                .foregroundStyle(Theme.income)
                                .font(.subheadline)
                        } else {
                            Label("\(Fmt.signed(d, account.currency)) \(d > 0 ? "gelir" : "gider") olarak \"Sistem: Bakiye Eşitleme\" satırı \(DateUtil.display(through)) tarihine eklenecek.",
                                  systemImage: "arrow.left.arrow.right")
                                .font(.subheadline)
                        }
                    } footer: {
                        Text("Düzeltme satırı gelir/gider toplamlarına, bütçelere ve raporlara girmez; yalnız bakiyeyi düzeltir.")
                    }
                }
            }
            .disabled(busy)
            // Başlık her iki durumda da kısa: "Kalan limit mutabakatı" çubuğa
            // sığmayıp kırpılıyordu; neyin sorulduğunu alandaki başlık söylüyor.
            .navigationTitle("Mutabakat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button(delta == 0 ? "Kaydet" : "Eşitle", action: save).bold().disabled(delta == nil)
                    }
                }
            }
            .alert("Mutabakat kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
        }
        .presentationDetents([.medium, .large])
        .onAppear { focused = true }
    }

    /// Gün metni ↔ DatePicker tarihi
    private var throughDate: Binding<Date> {
        Binding(get: { DateUtil.parseDay(through) ?? Date() },
                set: { through = DateUtil.day($0) })
    }

    private func save() {
        busy = true
        Task {
            do {
                try await model.reconcile(account, actual: input, through: through,
                                          byAvailableCredit: byLimit, id: rowId)
                Haptics.success()
                dismiss()
            } catch {
                errorMessage = error.localizedDescription
            }
            busy = false
        }
    }
}

/// Hesap detayındaki mutabakat kutusu: son mutabakat, son işlem, tazelik
/// uyarısı ve silinebilir mutabakat defteri (web ReconcilePanel).
struct ReconcilePanel: View {
    @Environment(AppModel.self) private var model
    let account: Account
    var onReconcile: () -> Void

    @State private var expanded = false
    @State private var deleting: ReconcileStamp?

    private var state: AccountReconcile.State {
        AccountReconcile.state(account, model.transactions)
    }

    var body: some View {
        let s = state
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Mutabakat").font(.headline)
                Spacer()
                ReconcileLine(state: s)
            }

            switch s.status {
            case .stale:
                Text("\(s.staleDays ?? 0) gündür mutabakat yok (eşik \(AccountReconcile.staleDays) gün). Bankadaki bakiyeyi karşılaştırmanın zamanı.")
                    .font(.caption).foregroundStyle(Theme.warning)
            case .none:
                Text("Hiç mutabakat yok. Bir kez yaparsan sonraki farkların nereden çıktığı bulunabilir hale gelir.")
                    .font(.caption).foregroundStyle(.secondary)
            case .ok:
                EmptyView()
            }

            row("Son mutabakat") {
                if let st = s.stamp {
                    Text(DateUtil.display(st.through) + " · "
                         + (st.balance < 0 ? "−" : "") + Fmt.currency(abs(st.balance), account.currency)
                         + (st.diff == 0 ? "" : " · fark \(Fmt.signed(st.diff, account.currency))"))
                } else {
                    Text("henüz yapılmadı").foregroundStyle(.secondary)
                }
            }
            Divider()
            row("Son işlem") {
                if let d = s.lastEntry { Text(DateUtil.display(d)) }
                else { Text("kayıt yok").foregroundStyle(.secondary) }
            }

            if let v = s.verifiedThrough {
                Text("\(DateUtil.display(v)) tarihine kadar doğrulandı. Bir uyuşmazlık çıkarsa kaynağı bu tarihten sonraki kayıtlardadır.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            if !account.reconciliations.isEmpty { log }

            Button("Mutabakat yap", action: onReconcile)
                .buttonStyle(.bordered)
                .frame(maxWidth: .infinity)
                .padding(.top, 2)
        }
        .confirmationDialog(deleting.map { "\(DateUtil.display($0.through)) mutabakatı" } ?? "",
                            isPresented: Binding(get: { deleting != nil },
                                                 set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            if let st = deleting {
                // Fark varken Bakiye Eşitle bir düzeltme ("hayalet") satırı
                // yazmıştı; o satır bakiyeyi oynatır. İkisi ayrı ayrı sorulur.
                if hasCorrection(st) {
                    Button("Kaydı ve \(Fmt.signed(st.diff, account.currency)) düzeltmeyi sil", role: .destructive) {
                        remove(st, alsoCorrection: true)
                    }
                    Button("Yalnız kaydı sil (bakiye aynı kalır)") { remove(st, alsoCorrection: false) }
                } else {
                    Button("Kaydı sil", role: .destructive) { remove(st, alsoCorrection: false) }
                }
                Button("Vazgeç", role: .cancel) {}
            }
        } message: {
            if let st = deleting {
                Text("\"Buraya kadar doğrulanmış\" noktası bir önceki mutabakata geri döner."
                     + (st.diff == 0 ? " Bu mutabakatta fark yoktu; silmek bakiyeyi değiştirmez." : ""))
            }
        }
    }

    private var log: some View {
        let stamps = account.reconciliations
        let shown = expanded ? stamps : Array(stamps.prefix(3))
        return VStack(alignment: .leading, spacing: 4) {
            Divider()
            Text("Mutabakat geçmişi").font(.caption).foregroundStyle(.secondary)
            ForEach(shown, id: \.self) { st in
                HStack(spacing: 8) {
                    Text(DateUtil.display(st.through)).font(.subheadline)
                    Spacer()
                    Text((st.balance < 0 ? "−" : "") + Fmt.currency(abs(st.balance), account.currency))
                        .font(.subheadline).monospacedDigit()
                    Text(st.diff == 0 ? "fark yok" : Fmt.signed(st.diff, account.currency))
                        .font(.caption)
                        .foregroundStyle(st.diff == 0 ? Color.secondary : Theme.warning)
                    Button {
                        deleting = st
                    } label: {
                        Image(systemName: "trash").font(.caption)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("\(DateUtil.display(st.through)) mutabakat kaydını sil")
                }
            }
            if stamps.count > 3 {
                Button(expanded ? "daha az göster" : "tümünü göster (\(stamps.count))") { expanded.toggle() }
                    .font(.caption)
                    .buttonStyle(.borderless)
            }
        }
    }

    private func row<V: View>(_ label: String, @ViewBuilder _ value: () -> V) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Spacer()
            value().font(.subheadline).multilineTextAlignment(.trailing)
        }
    }

    /// Bu damganın yazdığı düzeltme satırı hâlâ duruyor mu
    private func hasCorrection(_ stamp: ReconcileStamp) -> Bool {
        AccountReconcile.stampCorrection(model.transactions, accountId: account.id, stamp: stamp) != nil
    }

    private func remove(_ stamp: ReconcileStamp, alsoCorrection: Bool) {
        Task {
            try? await model.deleteReconcileStamp(account, stamp, alsoCorrection: alsoCorrection)
            deleting = nil
        }
    }
}

/// Tek satırlık mutabakat göstergesi (web ReconcileLine) — hesap kartlarında da.
struct ReconcileLine: View {
    let state: AccountReconcile.State

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: icon).font(.caption2)
            Text(text).font(.caption).fontWeight(.medium)
        }
        .foregroundStyle(tone)
    }

    private var icon: String {
        switch state.status {
        case .stale: "exclamationmark.triangle"
        case .none: "questionmark.shield"
        case .ok: "checkmark.shield"
        }
    }
    private var tone: Color {
        switch state.status {
        case .stale: Theme.warning
        case .none: .secondary
        case .ok: .secondary
        }
    }
    private var text: String {
        guard let v = state.verifiedThrough else { return "Mutabakat yok" }
        let d = state.staleDays ?? 0
        return "Mutabakat \(DateUtil.display(v, "d MMM")) · \(d <= 0 ? "bugün" : "\(d) gün")"
    }
}
