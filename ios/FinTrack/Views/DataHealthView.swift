import SwiftUI
import FinTrackCore
import FinTrackData

struct DataHealthRoute: Hashable {}

/// "Gizle" kararları (web src/lib/data-health/dismiss.ts): o anki bulguların
/// kimlikleri saklanır; YENİ bir bulgu çıkınca uyarı geri gelir.
enum HealthDismiss {
    static let key = "fintrack.healthDismissed"

    static func ids(_ raw: String) -> Set<String> {
        Set(raw.split(separator: "\n").map(String.init))
    }

    static func raw(_ ids: some Sequence<String>) -> String { ids.sorted().joined(separator: "\n") }

    /// Gizlenmemiş bulgular
    static func visible(_ findings: [DataHealth.Finding], _ raw: String) -> [DataHealth.Finding] {
        let hidden = ids(raw)
        return findings.filter { !hidden.contains($0.id) }
    }

    @MainActor static func findings(_ model: AppModel) -> [DataHealth.Finding] {
        DataHealth.visible(model.derived?.dataHealth ?? DataHealth.scan(model.transactions), ignored: model.healthIgnored)
    }
}

/// Ayarlar → Veri sağlığı (web'deki arka plan taramasının iPhone alt kümesi).
/// Onarım iPhone'da yok: satır açılıp elle düzeltilir, toplu onarım web'de.
struct DataHealthView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(HealthDismiss.key) private var dismissedRaw = ""
    @State private var editing: Transaction?

    var body: some View {
        let findings = HealthDismiss.findings(model)
        let hidden = HealthDismiss.ids(dismissedRaw)
        List {
            if findings.isEmpty {
                Section {
                    Label("Sorun bulunmadı", systemImage: "checkmark.shield")
                        .foregroundStyle(Theme.income)
                } footer: {
                    Text("Taksit kuruşları, taksitli iadelerin işareti ve taksit tutarları denetlendi.")
                }
            }
            ForEach(DataHealth.Check.allCases, id: \.self) { check in
                let items = findings.filter { $0.check == check }
                if !items.isEmpty {
                    Section {
                        ForEach(items) { f in
                            Button { editing = model.transactions.first { $0.id == f.transactionId } } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(f.description).font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                                    Text(f.detail).font(.footnote).foregroundStyle(.secondary)
                                }
                                .opacity(hidden.contains(f.id) ? 0.5 : 1)
                            }
                            .accessibilityHint("İşlemi açar")
                        }
                    } header: {
                        Text("\(check.title) · \(items.count)")
                    }
                }
            }
            if !findings.isEmpty {
                Section {
                    if findings.allSatisfy({ hidden.contains($0.id) }) {
                        Button("Ana sayfada yeniden göster") { dismissedRaw = "" }
                    } else {
                        Button("Ana sayfada gösterme") { dismissedRaw = HealthDismiss.raw(findings.map(\.id)) }
                    }
                } footer: {
                    Text("Satıra dokununca işlemi açarsın. Toplu onarım (önizleyip geri alınabilir) web'de: Ayarlar → Veri sağlığı. Orada “Sorun değil” dediğin burada da çıkmaz. Gizlediğin uyarı, yeni bir sorun çıkınca geri gelir.")
                }
            }
        }
        .navigationTitle("Veri sağlığı")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { TransactionFormView(editing: $0) }
    }
}
