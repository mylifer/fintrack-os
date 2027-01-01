#if os(iOS)
import SwiftUI

/// Paylaşım ekranında (Paylaş → FinTrack) görünen durum. Burada, çünkü hem eklenti hem
/// uygulamanın ekran görüntüsü denetimi (`-sharepreview`) aynı görünümü kullanır.
public struct ShareStatusView: View {
    public enum Phase: Equatable, Sendable {
        case working
        /// Dosyalar uygulamaya aktarıldı. `notified`: açmak için bildirim çıktı
        case ready([String], notified: Bool)
        case failed(String)
    }

    let phase: Phase
    let close: () -> Void

    public init(phase: Phase, close: @escaping () -> Void) {
        self.phase = phase; self.close = close
    }

    public var body: some View {
        VStack(spacing: 16) {
            Spacer()
            icon.frame(height: 52)
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            Spacer()
            Button(action: close) { Text("Tamam").frame(maxWidth: .infinity, minHeight: 34) }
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
        case .ready: Image(systemName: "checkmark.circle.fill").font(.system(size: 48)).foregroundStyle(.green)
        case .failed: Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 44)).foregroundStyle(.orange)
        }
    }

    private var title: String {
        switch phase {
        case .working: "Dosya hazırlanıyor…"
        case .ready(let names, _): names.count > 1 ? "\(names.count) dosya FinTrack'e aktarıldı" : "Dosya FinTrack'e aktarıldı"
        case .failed: "Aktarılamadı"
        }
    }

    private var detail: String? {
        switch phase {
        case .working: nil
        case .ready(_, notified: true): "Çıkan bildirime dokun ya da FinTrack'i aç. Ekstre Yükle sayfası kendiliğinden açılır."
        case .ready(_, notified: false): "Şimdi FinTrack'i aç. Ekstre Yükle sayfası kendiliğinden açılır."
        case .failed(let why): why
        }
    }
}
#endif
