import SwiftUI
import FinTrackCore
import FinTrackData

/// İade işle (web RefundModal): tam ya da kısmi; orijinal gider değişmez,
/// negatif tutarlı yeni gider yazılır.
struct RefundSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let original: Transaction

    @State private var partial = false
    @State private var amountText = ""
    @State private var date = Date()
    @State private var id = UUID().uuidString.lowercased()
    @State private var busy = false
    @State private var errorMessage: String?

    var body: some View {
        let remaining = model.refundRemaining(original)
        // Taksitli alımda tutar grubun toplamıdır; iade 1. taksite bağlanır (web refundTarget)
        let target = Refund.target(original, in: model.transactions)
        let anchor = target.anchor
        NavigationStack {
            Form {
                Section {
                    LabeledContent("İşlem", value: anchor.description.isEmpty ? "—" : anchor.description)
                    LabeledContent("Tutar", value: Fmt.currency(target.total, anchor.currency))
                    LabeledContent("İade edilebilir", value: Fmt.currency(remaining, anchor.currency))
                } footer: {
                    if target.installments > 1 {
                        Text("\(target.installments) taksitli alımın toplamı. Banka iadeyi tek seferde yapar; iade 1. taksite bağlanır.")
                    }
                }
                Section {
                    Picker("İade", selection: $partial) {
                        Text("Tam iade").tag(false)
                        Text("Kısmi iade").tag(true)
                    }
                    .pickerStyle(.segmented)
                    if partial {
                        HStack {
                            Text("İade tutarı")
                            Spacer()
                            TextField("0", text: $amountText).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                                .onChange(of: amountText) { _, v in
                                    let fixed = Fmt.normalizeTypedAmount(v)
                                    if fixed != v { amountText = fixed }
                                }
                            Text(anchor.currency.symbol).foregroundStyle(.secondary)
                        }
                    }
                    DatePicker("İade tarihi", selection: $date, displayedComponents: .date)
                        .environment(\.locale, Locale(identifier: "tr_TR"))
                } footer: {
                    Text("İade, harcamayı ait olduğu kategoriden düşer; gelir sayılmaz. Tarih iadenin hangi aya yazılacağını belirler.")
                }
            }
            .disabled(busy || remaining <= 0)
            .navigationTitle("İade işle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Onayla", action: save).bold()
                            .disabled(remaining <= 0 || (partial && Fmt.parseAmount(amountText) <= 0))
                    }
                }
            }
            .alert("Kaydedilemedi", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("Tamam", role: .cancel) {}
            } message: { Text(errorMessage ?? "") }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() {
        busy = true
        Task {
            do {
                try await model.refund(original, amount: partial ? Fmt.parseAmount(amountText) : nil, date: date, id: id)
                Haptics.success()
                dismiss()
            } catch { errorMessage = error.localizedDescription }
            busy = false
        }
    }
}
