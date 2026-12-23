#if os(iOS)
import SwiftUI

/// Paylaşım ekranında (Paylaş → Orbit) görünen durum. Burada, çünkü hem eklenti hem
/// uygulamanın ekran görüntüsü denetimi (`-sharepreview`) aynı görünümü kullanır.
public struct ShareStatusView: View {
    public enum Phase: Equatable, Sendable {
        case working
        /// Dosyalar uygulamaya aktarıldı
        case ready([String])
        /// Uygulama kendiliğinden açılamadı
        case openManually
        case failed(String)
    }

    let phase: Phase
    let open: () -> Void
    let close: () -> Void

    public init(phase: Phase, open: @escaping () -> Void, close: @escaping () -> Void) {
        self.phase = phase; self.open = open; self.close = close
    }

    public var body: some View {
        VStack(spacing: 16) {
            Spacer()
            icon.frame(height: 52)
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            Spacer()
            if case .ready = phase {
                Button(action: open) { Text("Orbit'te aç").frame(maxWidth: .infinity, minHeight: 34) }
                    .buttonStyle(.borderedProminent)
            }
            Button(action: close) { Text("Kapat").frame(maxWidth: .infinity, minHeight: 34) }
                .buttonStyle(.bordered)
        }
        .tint(.primary)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    @ViewBuilder private var icon: some View {
        switch phase {
        case .working: ProgressView().controlSize(.large)
        case .ready, .openManually: Image(systemName: "checkmark.circle.fill").font(.system(size: 48)).foregroundStyle(.green)
        case .failed: Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 44)).foregroundStyle(.orange)
        }
    }

    private var title: String {
        switch phase {
        case .working: "Dosya hazırlanıyor…"
        case .ready(let names): names.count > 1 ? "\(names.count) dosya Orbit'e aktarıldı" : "Dosya Orbit'e aktarıldı"
        case .openManually: "Şimdi Orbit'i aç"
        case .failed: "Aktarılamadı"
        }
    }

    private var detail: String? {
        switch phase {
        case .working: nil
        case .ready(let names): names.count == 1 ? names[0] : "Hepsi birlikte okunacak."
        case .openManually: "Dosyan orada seni bekliyor; Ekstre Yükle sayfası kendiliğinden açılır."
        case .failed(let why): why
        }
    }
}
#endif
