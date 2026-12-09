import SwiftUI
import Darwin

// Çökme kaydı: uygulama çökerse (Swift hatası, bellek hatası) o anki çağrı yığını
// telefona yazılır; sonraki açılışta Ayarlar → Destek → "Son çökme kaydı"ndan
// kopyalanır. TestFlight çökme raporu ancak kullanıcı geri bildirim gönderirse
// geliyordu; bu kayıt her zaman var. Adresler "__mh_execute_header + N" biçiminde:
// N, TestFlight iş akışının sakladığı sembol dosyasıyla (`dsym-build-<n>`)
// 0x100000000 + N olarak çözülür. Kayıtta işlem bilgisi yok.

nonisolated(unsafe) private var crashPath: UnsafeMutablePointer<CChar>?
nonisolated(unsafe) private var crashHeader: UnsafeMutablePointer<CChar>?
nonisolated(unsafe) private let crashFrames = UnsafeMutablePointer<UnsafeMutableRawPointer?>.allocate(capacity: 128)

private func crashHandler(_ sig: Int32) {
    if let path = crashPath {
        let fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
        if fd >= 0 {
            if let h = crashHeader { _ = write(fd, h, strlen(h)) }
            // "sinyal N" — çökme anında bellek ayırmadan
            var buf: (UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8)
                = (115, 105, 110, 121, 97, 108, 32, 48, 48, 10, 0, 0)   // "sinyal 00\n"
            buf.7 = UInt8(48 + (sig / 10) % 10)
            buf.8 = UInt8(48 + sig % 10)
            withUnsafeBytes(of: &buf) { _ = write(fd, $0.baseAddress, 10) }
            let n = backtrace(crashFrames, 128)
            backtrace_symbols_fd(crashFrames, n, fd)
            close(fd)
        }
    }
    // Sistemin kendi çökme raporu da oluşsun
    signal(sig, SIG_DFL)
    raise(sig)
}

enum CrashCatcher {
    static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("son-cokme.txt")
    }

    /// Açılışta bir kez: işleyicileri kurar (yol ve başlık önceden hazırlanır;
    /// çökme anında bellek ayrılmaz)
    @MainActor static func install() {
        crashPath = strdup(fileURL.path)
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        let date = ISO8601DateFormatter().string(from: Date())
        crashHeader = strdup("FinTrack \(version) (\(build)) · açılış \(date) · iOS \(UIDevice.current.systemVersion)\n")
        for sig in [SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE] {
            signal(sig, crashHandler)
        }
        HangWatch.shared.start(header: "FinTrack \(version) (\(build)) · açılış \(date) · iOS \(UIDevice.current.systemVersion)\n")
        #if DEBUG
        // `-crashtest`: CI'da kaydın yazıldığını doğrulamak için kasıtlı çökme
        // `-hangtest`: ana akışı sonsuza dek kilitle (donma kaydı denemesi)
        if ProcessInfo.processInfo.arguments.contains("-hangtest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                var x = 0
                while ProcessInfo.processInfo.arguments.count > 0 { x &+= 1 }
                print(x)
            }
        }
        if ProcessInfo.processInfo.arguments.contains("-crashtest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                let empty: [Int] = []
                _ = empty[Int(ProcessInfo.processInfo.processIdentifier) % 7 + 1]
            }
        }
        #endif
    }

    static func lastReport() -> String? {
        try? String(contentsOf: fileURL, encoding: .utf8)
    }

    static func clear() { try? FileManager.default.removeItem(at: fileURL) }
}

/// Ayarlar → Destek: son çökmenin kaydı (varsa)
struct CrashLogSection: View {
    @State private var report = CrashCatcher.lastReport()
    @State private var hang = HangWatch.lastReport()
    @State private var copied: String?

    var body: some View {
        Section {
            if let report {
                copyButton("Son çökme kaydını kopyala", "exclamationmark.triangle", report)
            }
            if let hang {
                copyButton("Son donma kaydını kopyala", "hourglass", hang)
            }
            if report != nil || hang != nil {
                Button("Kayıtları sil", role: .destructive) {
                    CrashCatcher.clear()
                    HangWatch.clear()
                    report = nil
                    hang = nil
                }
            } else {
                Label("Çökme kaydı yok", systemImage: "checkmark.shield")
                    .foregroundStyle(.secondary)
            }
        } footer: {
            Text("Uygulama çökerse ya da donup kapanırsa nerede olduğu buraya yazılır. Kopyalayıp sohbete yapıştırırsan sebebini bulabilirim. İşlem bilgisi içermez.")
        }
    }

    private func copyButton(_ title: String, _ icon: String, _ text: String) -> some View {
        Button {
            UIPasteboard.general.string = text
            copied = title
        } label: {
            Label(copied == title ? "Kopyalandı" : title, systemImage: copied == title ? "checkmark" : icon)
        }
    }
}
